import type { IFileHandle, IFilesystem } from "./filesystem.ts";
import { PIECE_LENGTH } from "./content.ts";
import { disposable } from "./disposable.ts";
import { EntryError, type FilesystemErrorReason } from "./errors.ts";
import { GrowableBytes } from "./growable-bytes.ts";
import type { IPathRules } from "./initial-entries.ts";
import { permissionsOf } from "./permissions.ts";
import { namesOf } from "./posix-path.ts";
import type { EntryInfo, IDirectoryItem, IEntryPermissions } from "./types.ts";

interface IFileNode {
  readonly kind: "file";
  content: GrowableBytes;
  modifiedTimestamp: number;
  permissions: IEntryPermissions;
}

interface IDirectoryNode {
  readonly kind: "directory";
  readonly entries: Map<string, EntryNode>;
  modifiedTimestamp: number;
  permissions: IEntryPermissions;
}

/** What a declared entry sets instead of the defaults. */
export interface IInitialState {
  readonly modifiedTimestamp?: number | undefined;
  readonly permissions?: IEntryPermissions | undefined;
}

type EntryNode = IFileNode | IDirectoryNode;

/** Where an entry is, or could be: its directory and its name. */
interface IPlace {
  readonly directory: IDirectoryNode;
  readonly name: string;
}

const FILE_PERMISSIONS = permissionsOf(0o644);
const DIRECTORY_PERMISSIONS = permissionsOf(0o755);

const createFile = (modifiedTimestamp: number, content = new GrowableBytes()): IFileNode => ({
  kind: "file",
  content,
  modifiedTimestamp,
  permissions: FILE_PERMISSIONS,
});

const createDirectory = (modifiedTimestamp: number): IDirectoryNode => ({
  kind: "directory",
  entries: new Map(),
  modifiedTimestamp,
  permissions: DIRECTORY_PERMISSIONS,
});

function put({ directory, name }: IPlace, node: EntryNode, now: number): void {
  directory.entries.set(name, node);
  directory.modifiedTimestamp = now;
}

function take({ directory, name }: IPlace, now: number): void {
  directory.entries.delete(name);
  directory.modifiedTimestamp = now;
}

function asFile(node: EntryNode): IFileNode {
  if (node.kind !== "file") throw new EntryError("notAFile");
  return node;
}

function asDirectory(
  node: EntryNode,
  otherwise: FilesystemErrorReason = "notADirectory",
): IDirectoryNode {
  if (node.kind !== "directory") throw new EntryError(otherwise);
  return node;
}

function reopen(file: IFileNode, empty: boolean, now: number): IFileNode {
  if (empty) file.content = new GrowableBytes();
  file.modifiedTimestamp = now;
  return file;
}

function assertEmpty({ entries }: IDirectoryNode): void {
  if (entries.size > 0) throw new EntryError("notEmpty");
}

/** @throws {EntryError} If `node` can't take the place of `existing`, as the system's rename. */
function assertReplaceable(existing: EntryNode, node: EntryNode): void {
  if (node.kind === "file") asFile(existing);
  else assertEmpty(asDirectory(existing));
}

function copyFile(source: IFileNode, place: IPlace, now: number): void {
  const existing = place.directory.entries.get(place.name);
  const copy = existing === undefined ? createFile(now) : asFile(existing);
  copy.content = new GrowableBytes(source.content.slice());
  copy.modifiedTimestamp = now;
  copy.permissions = source.permissions;
  if (existing === undefined) put(place, copy, now);
}

function copyDirectory(source: IDirectoryNode, place: IPlace, replace: boolean, now: number): void {
  const existing = place.directory.entries.get(place.name);
  const directory = existing === undefined ? createDirectory(now) : asDirectory(existing);
  if (existing === undefined) {
    directory.permissions = source.permissions;
    put(place, directory, now);
  }
  // Listed first: the copy may add to the directory it copies.
  for (const [name, node] of Array.from(source.entries)) {
    copyNode(node, { directory, name }, replace, now);
  }
}

function copyNode(node: EntryNode, place: IPlace, replace: boolean, now: number): void {
  const existing = place.directory.entries.get(place.name);
  if (existing !== undefined && !replace) throw new EntryError("alreadyExists");
  if (existing === node) return;
  if (node.kind === "file") copyFile(node, place, now);
  else copyDirectory(node, place, replace, now);
}

/** @throws {EntryError} Unless `existing` is a directory to keep. */
function assertKept(existing: EntryNode, whenExists: "throw" | "keep"): void {
  if (whenExists === "throw" || existing.kind !== "directory") {
    throw new EntryError("alreadyExists");
  }
}

const contains = (directory: string, path: string): boolean =>
  `${path}/`.startsWith(directory === "/" ? "/" : `${directory}/`);

async function append(
  file: IFileNode,
  content: Uint8Array | AsyncIterable<Uint8Array>,
): Promise<void> {
  if (content instanceof Uint8Array) file.content.append(content);
  else for await (const piece of content) file.content.append(piece);
}

/** An in-memory filesystem, failing for the same reasons as the system's. */
export class MemoryFilesystem implements IFilesystem {
  readonly #root: IDirectoryNode;
  readonly #resolve: IPathRules["resolve"];
  readonly #now: () => number;

  /** Starts empty; `now` dates the changes, and is read once for each. */
  constructor({ resolve }: IPathRules, now: () => number) {
    this.#resolve = resolve;
    this.#now = now;
    this.#root = createDirectory(now());
  }

  async read(path: string): Promise<Uint8Array> {
    return asFile(this.#get(path)).content.slice();
  }

  async *streamBytes(path: string): AsyncGenerator<Uint8Array> {
    const content: GrowableBytes = asFile(this.#get(path)).content;
    for (let at = 0; at < content.length;) {
      const piece = content.slice(at, at + PIECE_LENGTH);
      at += piece.length;
      yield piece;
    }
  }

  async write(
    path: string,
    content: Uint8Array | AsyncIterable<Uint8Array>,
    whenExists: "append" | "replace" | "throw",
  ): Promise<void> {
    await append(this.#open(path, whenExists), content);
  }

  async openFile(path: string, whenExists: "append" | "replace" | "throw"): Promise<IFileHandle> {
    const file = this.#open(path, whenExists);
    let dated = true; // Opening it already did, for the first write.
    return {
      write: async (content) => {
        if (!dated) file.modifiedTimestamp = this.#now();
        dated = false;
        await append(file, content);
      },
      ...disposable(async () => {}),
    };
  }

  async createDirectory(
    path: string,
    withAncestors: boolean,
    whenExists: "throw" | "keep",
  ): Promise<void> {
    const existing = this.#find(path);
    if (existing !== undefined) assertKept(existing, whenExists);
    else if (withAncestors) this.ensureDirectory(path);
    else this.#addDirectory(this.#place(path));
  }

  async list(path: string): Promise<IDirectoryItem[]> {
    const { entries } = asDirectory(this.#get(path));
    return Array.from(entries, ([name, { kind }]) => ({ name, kind }));
  }

  async *streamItems(path: string): AsyncGenerator<IDirectoryItem> {
    for (const [name, { kind }] of asDirectory(this.#get(path)).entries) yield { name, kind };
  }

  async getInfo(path: string): Promise<EntryInfo> {
    const node = this.#get(path);
    const { modifiedTimestamp, permissions } = node;
    return Object.freeze(
      node.kind === "file"
        ? { kind: node.kind, size: node.content.length, modifiedTimestamp, permissions }
        : { kind: node.kind, modifiedTimestamp, permissions },
    );
  }

  async move(from: string, to: string, whenExists: "throw" | "replace"): Promise<void> {
    const existing = this.#find(to);
    const node = this.#get(from);
    if (existing !== undefined && whenExists === "throw") throw new EntryError("alreadyExists");
    if (existing === node) return;
    const source = this.#place(from);
    this.#assertOutside(node, from, to);
    const target = this.#place(to);
    if (existing !== undefined) assertReplaceable(existing, node);
    const now = this.#now();
    take(source, now);
    put(target, node, now);
  }

  async copy(
    from: string,
    to: string,
    withDescendants: boolean,
    whenExists: "throw" | "replace",
  ): Promise<void> {
    const node = this.#get(from);
    if (node.kind === "directory" && !withDescendants) {
      throw new EntryError("notAFile", "a directory needs { withDescendants: true }");
    }
    this.#assertOutside(node, from, to);
    copyNode(node, this.#place(to), whenExists === "replace", this.#now());
  }

  async remove(
    path: string,
    withDescendants: boolean,
    whenMissing: "throw" | "ignore",
  ): Promise<void> {
    if (whenMissing === "ignore" && !this.has(path)) return;
    const node = this.#get(path);
    const place = this.#place(path);
    if (node.kind === "directory" && !withDescendants) assertEmpty(node);
    take(place, this.#now());
  }

  /** Tells whether something is at `path`. */
  has(path: string): boolean {
    return this.#find(path) !== undefined;
  }

  /** Creates the directory `path` and its ancestors, where they are missing. */
  ensureDirectory(path: string, { permissions }: IInitialState = {}): void {
    let directory = this.#root;
    const names = namesOf(this.#resolve(path));
    for (const [index, name] of names.entries()) {
      const next = directory.entries.get(name) ?? this.#addDirectory({ directory, name });
      directory = asDirectory(next, index === names.length - 1 ? "alreadyExists" : undefined);
    }
    directory.permissions = permissions ?? directory.permissions;
  }

  /** Puts a new file at `path`, in a directory that exists. */
  addFile(path: string, content: Uint8Array, state: IInitialState): void {
    const now = this.#now();
    const file = createFile(state.modifiedTimestamp ?? now, new GrowableBytes(content));
    if (state.permissions !== undefined) file.permissions = state.permissions;
    put(this.#place(path), file, now);
  }

  #addDirectory(place: IPlace): IDirectoryNode {
    const now = this.#now();
    const directory = createDirectory(now);
    put(place, directory, now);
    return directory;
  }

  /** The entry at `path`; `undefined` if its directory doesn't hold it, or is missing too. */
  #find(path: string): EntryNode | undefined {
    let node: EntryNode | undefined = this.#root;
    for (const name of namesOf(this.#resolve(path))) {
      node = asDirectory(node).entries.get(name);
      if (node === undefined) return undefined;
    }
    return node;
  }

  #get(path: string): EntryNode {
    const node = this.#find(path);
    if (node === undefined) throw new EntryError("notFound");
    return node;
  }

  /** @throws {EntryError} If the directory of `path` is missing, or `path` is the root. */
  #place(path: string): IPlace {
    const names = namesOf(this.#resolve(path));
    const name = names.pop();
    if (name === undefined) throw new EntryError("other", "the root always stays");
    return { directory: asDirectory(this.#get(`/${names.join("/")}`)), name };
  }

  /** The file at `path`, ready to be added to at its end. */
  #open(path: string, whenExists: "append" | "replace" | "throw"): IFileNode {
    const existing = this.#find(path);
    if (existing === undefined) return this.#createFile(this.#place(path));
    if (whenExists === "throw") throw new EntryError("alreadyExists");
    return reopen(asFile(existing), whenExists === "replace", this.#now());
  }

  #createFile(place: IPlace): IFileNode {
    const now = this.#now();
    const file = createFile(now);
    put(place, file, now);
    return file;
  }

  /** @throws {EntryError} If `to` is the directory `from`, or inside it. */
  #assertOutside(node: EntryNode, from: string, to: string): void {
    if (node.kind === "directory" && contains(this.#resolve(from), this.#resolve(to))) {
      throw new EntryError("other", "a directory can't go inside itself");
    }
  }
}
