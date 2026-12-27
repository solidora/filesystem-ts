import { assertNotAborted } from "./abort.ts";
import type {
  BrowserHandle,
  IBrowserDirectoryHandle,
  IBrowserFileHandle,
  IBrowserNavigator,
} from "./browser-handles.ts";
import { PIECE_LENGTH } from "./content.ts";
import { disposable } from "./disposable.ts";
import { EntryError, nameOf } from "./errors.ts";
import type { IFileHandle, IFilesystem } from "./filesystem.ts";
import { contains, namesOf, posixRules } from "./posix-path.ts";
import type { BrowserEntryInfo, IDirectoryItem } from "./types.ts";

/** Where an entry is, or could be: its directory and its name. */
interface IPlace {
  readonly directory: IBrowserDirectoryHandle;
  readonly name: string;
}

/** What Chrome adds to the name of a file being written to, for the copy it writes next to it. */
const SWAP_SUFFIX = ".crswap";

/** What reading a file fails with when it changed since `getFile`: Chrome's error, then Firefox's. */
const CHANGED: ReadonlySet<unknown> = new Set(["NotReadableError", "AbortError"]);

const READ_ATTEMPTS = 5;

const undefinedIfMissing = (error: unknown): undefined => {
  if (nameOf(error) !== "NotFoundError") throw error;
};

const asFile = (handle: BrowserHandle): IBrowserFileHandle => {
  if (handle.kind !== "file") throw new EntryError("notAFile");
  return handle;
};

const asDirectory = (handle: BrowserHandle): IBrowserDirectoryHandle => {
  if (handle.kind !== "directory") throw new EntryError("notADirectory");
  return handle;
};

/** The entry `name` of `directory`, whatever its kind; `undefined` if there is none. */
async function entryIn(
  directory: IBrowserDirectoryHandle,
  name: string,
): Promise<BrowserHandle | undefined> {
  try {
    return await directory.getFileHandle(name);
  } catch (error) {
    if (nameOf(error) === "TypeMismatchError") return directory.getDirectoryHandle(name);
    return undefinedIfMissing(error);
  }
}

/** Goes down from `directory` through `names`, creating the missing ones or not. */
async function descend(
  directory: IBrowserDirectoryHandle,
  names: readonly string[],
  create: boolean,
): Promise<IBrowserDirectoryHandle> {
  let current = directory;
  for (const name of names) {
    current = await current.getDirectoryHandle(name, { create }).catch((error: unknown) => {
      throw nameOf(error) === "TypeMismatchError" ? new EntryError("notADirectory") : error;
    });
  }
  return current;
}

async function* entriesOf(directory: IBrowserDirectoryHandle): AsyncGenerator<BrowserHandle> {
  for await (const handle of directory.values()) {
    if (!handle.name.endsWith(SWAP_SUFFIX)) yield handle;
  }
}

/** Reads parts of a file, even when it changes from one to the next. */
async function readerOf(
  handle: IBrowserFileHandle,
): Promise<(start?: number, end?: number) => Promise<Uint8Array>> {
  let file = await handle.getFile();
  return async (start, end) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return new Uint8Array(await file.slice(start, end).arrayBuffer());
      } catch (error) {
        if (attempt === READ_ATTEMPTS || !CHANGED.has(nameOf(error))) throw error;
        file = await handle.getFile();
      }
    }
  };
}

/** Opens a file to write to it, after its content or in place of it. */
async function openToWrite(file: IBrowserFileHandle, append: boolean): Promise<IFileHandle> {
  const writable = await file.createWritable({ keepExistingData: append });
  if (append) await writable.seek((await file.getFile()).size);
  let failed = false;
  const write = async (piece: Uint8Array): Promise<void> => {
    try {
      await writable.write(piece);
    } catch (error) {
      failed = true; // The browser has given the file up: closing it would hide this error.
      throw error;
    }
  };
  return {
    write: async (content) => {
      if (content instanceof Uint8Array) await write(content);
      else for await (const piece of content) await write(piece);
    },
    ...disposable(async () => {
      if (!failed) await writable.close();
    }),
  };
}

async function copyContent(
  source: IBrowserFileHandle,
  { directory, name }: IPlace,
  isNew: boolean,
): Promise<void> {
  const target = await directory.getFileHandle(name, { create: true });
  try {
    const writable = await target.createWritable({ keepExistingData: false });
    await writable.write(await source.getFile());
    await writable.close();
  } catch (error) {
    if (isNew) await directory.removeEntry(name);
    throw error;
  }
}

/** @throws {EntryError} If `source`, a file or a directory, would replace the other. */
function assertSameKind(existing: BrowserHandle, source: BrowserHandle): void {
  if (source.kind === "file") asFile(existing);
  else asDirectory(existing);
}

async function copyEntry(
  source: BrowserHandle,
  place: IPlace,
  replace: boolean,
  signal: AbortSignal | undefined,
): Promise<void> {
  assertNotAborted(signal);
  const existing = await entryIn(place.directory, place.name);
  if (existing !== undefined) {
    if (!replace) throw new EntryError("alreadyExists");
    assertSameKind(existing, source);
  }
  if (source.kind === "directory") await copyDirectory(source, place, replace, signal);
  else await copyContent(source, place, existing === undefined);
}

async function copyDirectory(
  source: IBrowserDirectoryHandle,
  place: IPlace,
  replace: boolean,
  signal: AbortSignal | undefined,
): Promise<void> {
  // Listed first: the copy may add to the directory it copies.
  const entries: BrowserHandle[] = [];
  for await (const entry of entriesOf(source)) entries.push(entry);
  const directory = await place.directory.getDirectoryHandle(place.name, { create: true });
  for (const entry of entries) {
    await copyEntry(entry, { directory, name: entry.name }, replace, signal);
  }
}

/** Does what rename does: a file replaces a file, and a directory only an empty directory. */
async function makeRoom(
  existing: BrowserHandle,
  moved: BrowserHandle,
  { directory, name }: IPlace,
): Promise<void> {
  assertSameKind(existing, moved);
  if (moved.kind === "directory") await directory.removeEntry(name);
}

/** Moves `source` in one step where the browser can, else by copying it before removing it. */
async function moveEntry(
  source: BrowserHandle,
  origin: IPlace,
  target: IPlace,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (source.move !== undefined) return source.move(target.directory, target.name);
  await copyEntry(source, target, true, signal);
  await origin.directory.removeEntry(origin.name, { recursive: true });
}

/** The private filesystem of the page's origin, which the browser keeps. */
export class BrowserFilesystem implements IFilesystem<BrowserEntryInfo> {
  readonly #navigator: IBrowserNavigator;
  readonly #resolve: (path: string) => string = posixRules("/").resolve;

  constructor(navigator: IBrowserNavigator) {
    this.#navigator = navigator;
  }

  async read(path: string, signal: AbortSignal | undefined): Promise<Uint8Array> {
    const read = await readerOf(asFile(await this.#get(path)));
    const bytes = await read();
    assertNotAborted(signal);
    return bytes;
  }

  async *streamBytes(path: string): AsyncGenerator<Uint8Array> {
    const read = await readerOf(asFile(await this.#get(path)));
    for (let at = 0; ;) {
      const piece = await read(at, at + PIECE_LENGTH);
      if (piece.length === 0) return;
      at += piece.length;
      yield piece;
    }
  }

  async write(
    path: string,
    content: Uint8Array | AsyncIterable<Uint8Array>,
    whenExists: "append" | "replace" | "throw",
  ): Promise<void> {
    // Two files open at once would each start from the same content: the last closed would win.
    await this.#locked(path, async () => {
      const file = await this.#open(path, whenExists);
      try {
        await file.write(content);
      } finally {
        await file.dispose();
      }
    });
  }

  openFile(path: string, whenExists: "append" | "replace" | "throw"): Promise<IFileHandle> {
    // Not locked until it is closed: a write to the same file meanwhile could never end.
    return this.#locked(path, () => this.#open(path, whenExists));
  }

  async createDirectory(
    path: string,
    withAncestors: boolean,
    whenExists: "throw" | "keep",
  ): Promise<void> {
    await this.#locked(path, async () => {
      const existing = await this.#find(path);
      if (existing === undefined) {
        const { directory, name } = await this.#place(path, withAncestors);
        await directory.getDirectoryHandle(name, { create: true });
      } else if (whenExists === "throw" || existing.kind === "file") {
        throw new EntryError("alreadyExists");
      }
    });
  }

  async list(path: string): Promise<IDirectoryItem[]> {
    const items: IDirectoryItem[] = [];
    for await (const item of this.streamItems(path)) items.push(item);
    return items;
  }

  async *streamItems(path: string): AsyncGenerator<IDirectoryItem> {
    const directory = asDirectory(await this.#get(path));
    for await (const { name, kind } of entriesOf(directory)) yield { name, kind };
  }

  async getInfo(path: string): Promise<BrowserEntryInfo> {
    const handle = await this.#get(path);
    const { kind } = handle;
    if (kind === "directory") {
      return Object.freeze({ kind, modifiedTimestamp: undefined, permissions: undefined });
    }
    const { size, lastModified: modifiedTimestamp } = await handle.getFile();
    return Object.freeze({ kind, size, modifiedTimestamp, permissions: undefined });
  }

  async move(
    from: string,
    to: string,
    whenExists: "throw" | "replace",
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const existing = await this.#find(to);
    const source = await this.#get(from);
    if (existing !== undefined && whenExists === "throw") throw new EntryError("alreadyExists");
    if (this.#resolve(from) === this.#resolve(to)) return;
    const origin = await this.#place(from);
    this.#assertOutside(source, from, to);
    const target = await this.#place(to);
    if (existing !== undefined) await makeRoom(existing, source, target);
    await moveEntry(source, origin, target, signal);
  }

  async copy(
    from: string,
    to: string,
    withDescendants: boolean,
    whenExists: "throw" | "replace",
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const source = await this.#get(from);
    if (source.kind === "directory" && !withDescendants) {
      throw new EntryError("notAFile", "a directory needs { withDescendants: true }");
    }
    this.#assertOutside(source, from, to);
    const replace = whenExists === "replace";
    if (replace && this.#resolve(from) === this.#resolve(to)) return;
    await copyEntry(source, await this.#place(to), replace, signal);
  }

  async remove(
    path: string,
    withDescendants: boolean,
    whenMissing: "throw" | "ignore",
  ): Promise<void> {
    if (whenMissing === "ignore" && (await this.#find(path)) === undefined) return;
    const { directory, name } = await this.#place(path);
    await directory.removeEntry(name, { recursive: withDescendants });
  }

  /** Runs `action` alone among those of `path`, in every page and worker of the origin. */
  #locked<T>(path: string, action: () => Promise<T>): Promise<T> {
    return this.#navigator.locks.request(`@solidora/filesystem:${this.#resolve(path)}`, action);
  }

  /** The directory `names` lead to. The root is asked for each time: the user may clear the storage. */
  async #directory(names: readonly string[], create = false): Promise<IBrowserDirectoryHandle> {
    return descend(await this.#navigator.storage.getDirectory(), names, create);
  }

  /** The entry at `path`; `undefined` if its directory doesn't hold it, or is missing too. */
  async #find(path: string): Promise<BrowserHandle | undefined> {
    const names = namesOf(this.#resolve(path));
    const name = names.pop();
    const directory = await this.#directory(names).catch(undefinedIfMissing);
    if (name === undefined || directory === undefined) return directory;
    return entryIn(directory, name);
  }

  async #get(path: string): Promise<BrowserHandle> {
    const handle = await this.#find(path);
    if (handle === undefined) throw new EntryError("notFound");
    return handle;
  }

  /** @throws {EntryError} If `path` is the root, or goes through a file. */
  async #place(path: string, withAncestors = false): Promise<IPlace> {
    const names = namesOf(this.#resolve(path));
    const name = names.pop();
    if (name === undefined) throw new EntryError("other", "the root always stays");
    return { directory: await this.#directory(names, withAncestors), name };
  }

  async #open(path: string, whenExists: "append" | "replace" | "throw"): Promise<IFileHandle> {
    const existing = await this.#find(path);
    if (existing !== undefined) {
      if (whenExists === "throw") throw new EntryError("alreadyExists");
      return openToWrite(asFile(existing), whenExists === "append");
    }
    const { directory, name } = await this.#place(path);
    return openToWrite(await directory.getFileHandle(name, { create: true }), false);
  }

  /** @throws {EntryError} If `to` is the directory `from`, or inside it. */
  #assertOutside({ kind }: BrowserHandle, from: string, to: string): void {
    if (kind === "directory" && contains(this.#resolve(from), this.#resolve(to))) {
      throw new EntryError("other", "a directory can't go inside itself");
    }
  }
}
