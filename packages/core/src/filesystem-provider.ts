import type { IFilesystem } from "./filesystem.ts";
import { decode, streamAs, toBytes } from "./content.ts";
import { toOperationError } from "./errors.ts";
import { createStream, createWritableFile } from "./open.ts";
import type {
  FileFormat,
  FileStreamFormat,
  FilesystemOperation,
  IDisposableStream,
  IDirectoryOperations,
  IEntryOperations,
  IFileOperations,
  IFileReadOptions,
  IFileStreamReadOptions,
  IFilesystemProvider,
} from "./types.ts";
import { assertPath, readChoice, readFlag, readSignal } from "./validation.ts";

/** Called before every operation: throws to make it fail. */
export type OperationGuard = (operation: FilesystemOperation, path: string) => void;

const byName = ({ name: a }: { name: string }, { name: b }: { name: string }): number =>
  a < b ? -1 : 1;

/** Offers `filesystem`'s operations as a provider: checks their arguments and names their errors. */
export function createProvider<TInfo>(
  filesystem: IFilesystem<TInfo>,
  guard: OperationGuard = () => {},
): IFilesystemProvider<TInfo> {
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
      const bytes = await run("file.read", () => filesystem.read(path, signal), path);
      return format === "text" ? decode(bytes) : bytes;
    },
    streamRead: (
      path: string,
      options?: Partial<IFileStreamReadOptions<FileStreamFormat>>,
    ): IDisposableStream<string | Uint8Array> => {
      assertPath("The file.streamRead path", path);
      const format = readChoice<FileStreamFormat>("file.streamRead", options, "as", [
        "text",
        "bytes",
        "lines",
      ]);
      return createStream(
        () =>
          streamAs[format](
            iterate("file.streamRead", path, (from) => filesystem.streamBytes(from)),
          ),
        readSignal("file.streamRead", options),
        (error) => toOperationError(error, "file.streamRead", path),
      );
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
      await run("file.write", () => filesystem.write(path, bytes, whenExists), path);
    },
    streamWrite: (path, options) => {
      assertPath("The file.streamWrite path", path);
      const whenExists = readChoice("file.streamWrite", options, "whenExists", [
        "append",
        "replace",
        "throw",
      ]);
      return createWritableFile({
        open: () => filesystem.openFile(path, whenExists),
        run: (action) => run("file.streamWrite", action, path),
        signal: readSignal("file.streamWrite", options),
        toError: (error) => toOperationError(error, "file.streamWrite", path),
      });
    },
  } satisfies Record<"read" | "streamRead", unknown> &
    Pick<IFileOperations, "write" | "streamWrite">;

  const directory: IDirectoryOperations = {
    create: async (path, options) => {
      assertPath("The directory.create path", path);
      const withAncestors = readFlag("directory.create", options, "withAncestors");
      const whenExists = readChoice("directory.create", options, "whenExists", ["throw", "keep"]);
      await run(
        "directory.create",
        () => filesystem.createDirectory(path, withAncestors, whenExists),
        path,
      );
    },
    list: async (path) => {
      assertPath("The directory.list path", path);
      const items = await run("directory.list", () => filesystem.list(path), path);
      return items.sort(byName);
    },
    streamList: (path, options) => {
      assertPath("The directory.streamList path", path);
      return createStream(
        () => iterate("directory.streamList", path, (from) => filesystem.streamItems(from)),
        readSignal("directory.streamList", options),
        (error) => toOperationError(error, "directory.streamList", path),
      );
    },
  };

  const entry: IEntryOperations<TInfo> = {
    getInfo: async (path) => {
      assertPath("The entry.getInfo path", path);
      return run("entry.getInfo", () => filesystem.getInfo(path), path);
    },
    move: async (from, to, options) => {
      assertPath("The entry.move source", from);
      assertPath("The entry.move destination", to);
      const whenExists = readChoice("entry.move", options, "whenExists", ["throw", "replace"]);
      const signal = readSignal("entry.move", options);
      signal?.throwIfAborted();
      await run("entry.move", () => filesystem.move(from, to, whenExists, signal), from, to);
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
        () => filesystem.copy(from, to, withDescendants, whenExists, signal),
        from,
        to,
      );
    },
    remove: async (path, options) => {
      assertPath("The entry.remove path", path);
      const withDescendants = readFlag("entry.remove", options, "withDescendants");
      const whenMissing = readChoice("entry.remove", options, "whenMissing", ["throw", "ignore"]);
      await run("entry.remove", () => filesystem.remove(path, withDescendants, whenMissing), path);
    },
  };

  return Object.freeze({
    file: Object.freeze(file) as IFileOperations,
    directory: Object.freeze(directory),
    entry: Object.freeze(entry),
  });
}
