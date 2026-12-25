import type { Abortable } from "node:events";
import type { Dirent } from "node:fs";
import { assertNotAborted } from "./abort.ts";
import type { IFileHandle, IFilesystem } from "./filesystem.ts";
import { disposable } from "./disposable.ts";
import { EntryError } from "./errors.ts";
import {
  assertOutside,
  copyEntry,
  isMissing,
  isUnsupported,
  lookUp,
  moveByCopy,
  readPieces,
  undefinedIfMissing,
  writeAll,
} from "./native-copy.ts";
import type { INodeModules } from "./node-modules.ts";
import { permissionsOf } from "./permissions.ts";
import type { EntryInfo, EntryKind, IDirectoryItem } from "./types.ts";

const FLAGS = { append: "a", replace: "w", throw: "wx" } as const;

const kindOf = (entry: Pick<Dirent, "isFile" | "isDirectory">): EntryKind => {
  if (entry.isFile()) return "file";
  return entry.isDirectory() ? "directory" : "other";
};

/** Makes the directory `path`. It is never made with `recursive`, which accepts an existing one. */
async function makeDirectory(
  { fs, path: { dirname } }: INodeModules,
  path: string,
  withAncestors: boolean,
): Promise<void> {
  try {
    await fs.promises.mkdir(path);
  } catch (error) {
    if (!withAncestors || !isMissing(error)) throw error;
    await fs.promises.mkdir(dirname(path), { recursive: true });
    await fs.promises.mkdir(path);
  }
}

/** The system's filesystem, through `node:fs`. */
export class NativeFilesystem implements IFilesystem {
  readonly #node: INodeModules;
  readonly #fs: INodeModules["fs"]["promises"];

  constructor(node: INodeModules) {
    this.#node = node;
    this.#fs = node.fs.promises;
  }

  async read(path: string, signal: AbortSignal | undefined): Promise<Uint8Array> {
    // The same signal, although Deno 1 declares it apart from Node's.
    const options = { signal } as Abortable;
    try {
      const { buffer, byteOffset, byteLength } = await this.#fs.readFile(path, options);
      return new Uint8Array(buffer, byteOffset, byteLength);
    } catch (error) {
      assertNotAborted(signal); // The system's own abort error hides the signal's reason.
      throw error;
    }
  }

  streamBytes(path: string): AsyncIterable<Uint8Array> {
    return readPieces(this.#node, path);
  }

  async write(
    path: string,
    content: Uint8Array | AsyncIterable<Uint8Array>,
    whenExists: "append" | "replace" | "throw",
  ): Promise<void> {
    const handle = await this.openFile(path, whenExists);
    try {
      await handle.write(content);
    } finally {
      await handle.dispose();
    }
  }

  async openFile(path: string, whenExists: "append" | "replace" | "throw"): Promise<IFileHandle> {
    const handle = await this.#fs.open(path, FLAGS[whenExists]);
    return {
      write: async (content) => {
        if (content instanceof Uint8Array) await writeAll(handle, content);
        else for await (const piece of content) await writeAll(handle, piece);
      },
      ...disposable(() => handle.close()),
    };
  }

  async createDirectory(
    path: string,
    withAncestors: boolean,
    whenExists: "throw" | "keep",
  ): Promise<void> {
    try {
      await makeDirectory(this.#node, path, withAncestors);
    } catch (error) {
      // Looked up only now, so that a directory created meanwhile counts as existing.
      const existing = await this.#fs.stat(path).catch(undefinedIfMissing);
      if (existing === undefined) throw error;
      if (whenExists === "throw" || !existing.isDirectory()) throw new EntryError("alreadyExists");
    }
  }

  async list(path: string): Promise<IDirectoryItem[]> {
    const items = await this.#fs.readdir(path, { withFileTypes: true });
    return Promise.all(items.map((item) => this.#toItem(path, item)));
  }

  async *streamItems(path: string): AsyncGenerator<IDirectoryItem> {
    // The loop closes the directory, even when left early.
    for await (const item of await this.#fs.opendir(path)) yield this.#toItem(path, item);
  }

  async getInfo(path: string): Promise<EntryInfo> {
    const stats = await this.#fs.stat(path);
    const kind = kindOf(stats);
    const base = {
      modifiedTimestamp: Math.floor(stats.mtimeMs),
      permissions: permissionsOf(stats.mode),
    };
    return Object.freeze(kind === "file" ? { kind, size: stats.size, ...base } : { kind, ...base });
  }

  async move(
    from: string,
    to: string,
    whenExists: "throw" | "replace",
    signal: AbortSignal | undefined,
  ): Promise<void> {
    if (whenExists === "throw" && (await lookUp(this.#node, to)) !== undefined) {
      await this.#fs.lstat(from); // A missing source comes first.
      throw new EntryError("alreadyExists");
    }
    try {
      await this.#fs.rename(from, to);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      await moveByCopy(this.#node, from, to, whenExists === "replace", signal);
    }
  }

  async copy(
    from: string,
    to: string,
    withDescendants: boolean,
    whenExists: "throw" | "replace",
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const stats = await this.#fs.stat(from);
    if (stats.isDirectory()) {
      if (!withDescendants) {
        throw new EntryError("notAFile", "a directory needs { withDescendants: true }");
      }
      await assertOutside(this.#node, from, to);
    }
    const options = { replace: whenExists === "replace", keepDates: false, signal };
    await copyEntry(this.#node, from, to, stats, options);
  }

  async remove(
    path: string,
    withDescendants: boolean,
    whenMissing: "throw" | "ignore",
  ): Promise<void> {
    try {
      const stats = await this.#fs.lstat(path);
      if (stats.isDirectory()) await this.#removeDirectory(path, withDescendants);
      else await this.#fs.unlink(path);
    } catch (error) {
      if (whenMissing === "throw" || !isMissing(error)) throw error;
    }
  }

  async #removeDirectory(path: string, withDescendants: boolean): Promise<void> {
    await (withDescendants ? this.#fs.rm(path, { recursive: true }) : this.#fs.rmdir(path));
  }

  async #toItem(directory: string, item: Dirent): Promise<IDirectoryItem> {
    const { name } = item;
    if (!item.isSymbolicLink()) return { name, kind: kindOf(item) };
    try {
      return { name, kind: kindOf(await this.#fs.stat(this.#node.path.join(directory, name))) };
    } catch {
      return { name, kind: "other" }; // The link leads nowhere.
    }
  }
}
