import type { Dirent } from "node:fs";
import type { IFilesystemBackend } from "./backend.ts";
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

/** The system's filesystem, through `node:fs`. */
export class NativeFilesystem implements IFilesystemBackend {
  readonly #node: INodeModules;
  readonly #fs: INodeModules["fs"]["promises"];

  constructor(node: INodeModules) {
    this.#node = node;
    this.#fs = node.fs.promises;
  }

  async read(path: string): Promise<Uint8Array> {
    const { buffer, byteOffset, byteLength } = await this.#fs.readFile(path);
    return new Uint8Array(buffer, byteOffset, byteLength);
  }

  streamBytes(path: string): AsyncIterable<Uint8Array> {
    return readPieces(this.#node, path);
  }

  async write(
    path: string,
    content: Uint8Array | AsyncIterable<Uint8Array>,
    whenExists: "append" | "replace" | "throw",
  ): Promise<void> {
    const handle = await this.#fs.open(path, FLAGS[whenExists]);
    try {
      if (content instanceof Uint8Array) await writeAll(handle, content);
      else for await (const piece of content) await writeAll(handle, piece);
    } finally {
      await handle.close();
    }
  }

  async createDirectory(path: string, recursive: boolean): Promise<void> {
    // Not left to mkdir: Workers accept any existing directory, and Bun 1.1 an existing file.
    const existing = await this.#fs.stat(path).catch(undefinedIfMissing);
    if (existing !== undefined && !(recursive && existing.isDirectory())) {
      throw new EntryError("alreadyExists");
    }
    await this.#fs.mkdir(path, { recursive });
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

  async move(from: string, to: string, whenExists: "throw" | "replace"): Promise<void> {
    if (whenExists === "throw" && (await lookUp(this.#node, to)) !== undefined) {
      await this.#fs.lstat(from); // A missing source comes first.
      throw new EntryError("alreadyExists");
    }
    try {
      await this.#fs.rename(from, to);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      await moveByCopy(this.#node, from, to, whenExists === "replace");
    }
  }

  async copy(
    from: string,
    to: string,
    recursive: boolean,
    whenExists: "throw" | "replace",
  ): Promise<void> {
    const stats = await this.#fs.stat(from);
    if (stats.isDirectory()) {
      if (!recursive) throw new EntryError("notAFile", "a directory needs { recursive: true }");
      await assertOutside(this.#node, from, to);
    }
    const options = { replace: whenExists === "replace", keepDates: false };
    await copyEntry(this.#node, from, to, stats, options);
  }

  async remove(path: string, recursive: boolean, whenMissing: "throw" | "ignore"): Promise<void> {
    try {
      const stats = await this.#fs.lstat(path);
      if (stats.isDirectory()) await this.#removeDirectory(path, recursive);
      else await this.#fs.unlink(path);
    } catch (error) {
      if (whenMissing === "throw" || !isMissing(error)) throw error;
    }
  }

  async #removeDirectory(path: string, recursive: boolean): Promise<void> {
    await (recursive ? this.#fs.rm(path, { recursive }) : this.#fs.rmdir(path));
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
