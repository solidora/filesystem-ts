import type { EntryInfo, IAsyncDisposable, IDirectoryItem } from "./types.ts";

/** A file a mode has opened; its operations are called one after the other. */
export interface IFileHandle extends IAsyncDisposable {
  /** Adds to what is already written. */
  write(content: Uint8Array | AsyncIterable<Uint8Array>): Promise<void>;
}

/**
 * The operations a mode implements, on valid arguments. They throw the system's own errors or
 * `EntryError`s, which the provider turns into `FilesystemError`s. A signal is not aborted yet when
 * they start. `TInfo` is what `getInfo` gives.
 */
export interface IFilesystem<TInfo = EntryInfo> {
  read(path: string, signal: AbortSignal | undefined): Promise<Uint8Array>;
  streamBytes(path: string): AsyncIterable<Uint8Array>;
  /** Writes in one call, creating the file if needed: faster than opening it for a single write. */
  write(
    path: string,
    content: Uint8Array | AsyncIterable<Uint8Array>,
    whenExists: "append" | "replace" | "throw",
  ): Promise<void>;
  /** Opens a file to write to several times, creating it if needed. */
  openFile(path: string, whenExists: "append" | "replace" | "throw"): Promise<IFileHandle>;
  createDirectory(
    path: string,
    withAncestors: boolean,
    whenExists: "throw" | "keep",
  ): Promise<void>;
  /** In any order. */
  list(path: string): Promise<IDirectoryItem[]>;
  streamItems(path: string): AsyncIterable<IDirectoryItem>;
  getInfo(path: string): Promise<TInfo>;
  move(
    from: string,
    to: string,
    whenExists: "throw" | "replace",
    signal: AbortSignal | undefined,
  ): Promise<void>;
  copy(
    from: string,
    to: string,
    withDescendants: boolean,
    whenExists: "throw" | "replace",
    signal: AbortSignal | undefined,
  ): Promise<void>;
  remove(path: string, withDescendants: boolean, whenMissing: "throw" | "ignore"): Promise<void>;
}
