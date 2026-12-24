import { untilAborted } from "./abort.ts";
import type { IFilesystemBackend } from "./backend.ts";
import { decode, streamAs, toBytes } from "./content.ts";
import { toOperationError } from "./errors.ts";
import type {
  FileFormat,
  FileStreamFormat,
  FilesystemOperation,
  IDirectoryItem,
  IDirectoryOperations,
  IEntryOperations,
  IFileOperations,
  IFileReadOptions,
  IFileStreamOptions,
  IFilesystemProvider,
} from "./types.ts";
import { assertPath, readChoice, readFlag, readSignal } from "./validation.ts";

/** Called before every operation: throws to make it fail. */
export type OperationGuard = (operation: FilesystemOperation, path: string) => void;

/** A loop over what `open` gives, which starts with the loop, and stops once `signal` is aborted. */
const loopOver = <T>(
  open: () => AsyncIterable<T>,
  signal: AbortSignal | undefined,
): AsyncIterable<T> => ({
  [Symbol.asyncIterator]: () =>
    (signal === undefined ? open() : untilAborted(open(), signal))[Symbol.asyncIterator](),
});

const byName = ({ name: a }: { name: string }, { name: b }: { name: string }): number =>
  a < b ? -1 : 1;

/** Offers `backend`'s operations as a provider: checks their arguments and names their errors. */
export function createProvider(
  backend: IFilesystemBackend,
  guard: OperationGuard = () => {},
): IFilesystemProvider {
  const run = async <T>(
    operation: FilesystemOperation,
    action: () => Promise<T>,
    path: string,
    to?: string,
  ): Promise<T> => {
    try {
      guard(operation, path);
      return await action();
    } catch (error) {
      throw toOperationError(error, operation, path, to);
    }
  };

  async function* iterate<T>(
    operation: FilesystemOperation,
    path: string,
    open: (path: string) => AsyncIterable<T>,
  ): AsyncGenerator<T> {
    try {
      guard(operation, path);
      for await (const piece of open(path)) yield piece;
    } catch (error) {
      throw toOperationError(error, operation, path);
    }
  }

  const file = {
    read: async (
      path: string,
      options?: Partial<IFileReadOptions<FileFormat>>,
    ): Promise<string | Uint8Array> => {
      assertPath("The file.read path", path);
      const format = readChoice<FileFormat>("file.read", options, "as", ["text", "bytes"]);
      const signal = readSignal("file.read", options);
      signal?.throwIfAborted();
      const bytes = await run("file.read", () => backend.read(path, signal), path);
      return format === "text" ? decode(bytes) : bytes;
    },
    stream: (
      path: string,
      options?: Partial<IFileStreamOptions<FileStreamFormat>>,
    ): AsyncIterable<string | Uint8Array> => {
      assertPath("The file.stream path", path);
      const format = readChoice<FileStreamFormat>("file.stream", options, "as", [
        "text",
        "bytes",
        "lines",
      ]);
      const open = (): AsyncIterable<string | Uint8Array> =>
        streamAs[format](iterate("file.stream", path, (from) => backend.streamBytes(from)));
      return loopOver(open, readSignal("file.stream", options));
    },
    write: async (path, content, options) => {
      assertPath("The file.write path", path);
      const whenExists = readChoice("file.write", options, "whenExists", [
        "append",
        "replace",
        "throw",
      ]);
      const signal = readSignal("file.write", options);
      const bytes = toBytes(content, signal);
      signal?.throwIfAborted();
      await run("file.write", () => backend.write(path, bytes, whenExists), path);
    },
  } satisfies Record<"read" | "stream", unknown> & Pick<IFileOperations, "write">;

  const directory: IDirectoryOperations = {
    create: async (path, options) => {
      assertPath("The directory.create path", path);
      const withAncestors = readFlag("directory.create", options, "withAncestors");
      const whenExists = readChoice("directory.create", options, "whenExists", ["throw", "keep"]);
      await run(
        "directory.create",
        () => backend.createDirectory(path, withAncestors, whenExists),
        path,
      );
    },
    list: async (path) => {
      assertPath("The directory.list path", path);
      const items = await run("directory.list", () => backend.list(path), path);
      return items.sort(byName);
    },
    stream: (path, options) => {
      assertPath("The directory.stream path", path);
      const open = (): AsyncIterable<IDirectoryItem> =>
        iterate("directory.stream", path, (from) => backend.streamItems(from));
      return loopOver(open, readSignal("directory.stream", options));
    },
  };

  const entry: IEntryOperations = {
    getInfo: async (path) => {
      assertPath("The entry.getInfo path", path);
      return run("entry.getInfo", () => backend.getInfo(path), path);
    },
    move: async (from, to, options) => {
      assertPath("The entry.move source", from);
      assertPath("The entry.move destination", to);
      const whenExists = readChoice("entry.move", options, "whenExists", ["throw", "replace"]);
      const signal = readSignal("entry.move", options);
      signal?.throwIfAborted();
      await run("entry.move", () => backend.move(from, to, whenExists, signal), from, to);
    },
    copy: async (from, to, options) => {
      assertPath("The entry.copy source", from);
      assertPath("The entry.copy destination", to);
      const withDescendants = readFlag("entry.copy", options, "withDescendants");
      const whenExists = readChoice("entry.copy", options, "whenExists", ["throw", "replace"]);
      const signal = readSignal("entry.copy", options);
      signal?.throwIfAborted();
      await run(
        "entry.copy",
        () => backend.copy(from, to, withDescendants, whenExists, signal),
        from,
        to,
      );
    },
    remove: async (path, options) => {
      assertPath("The entry.remove path", path);
      const withDescendants = readFlag("entry.remove", options, "withDescendants");
      const whenMissing = readChoice("entry.remove", options, "whenMissing", ["throw", "ignore"]);
      await run("entry.remove", () => backend.remove(path, withDescendants, whenMissing), path);
    },
  };

  return Object.freeze({
    file: Object.freeze(file) as IFileOperations,
    directory: Object.freeze(directory),
    entry: Object.freeze(entry),
  });
}
