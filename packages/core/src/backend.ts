import type { EntryInfo, IDirectoryItem } from "./types.ts";

/**
 * The operations a mode implements, on valid arguments. They throw the system's own errors or
 * `EntryError`s, which the provider turns into `FilesystemError`s. A signal is not aborted yet when
 * they start.
 */
export interface IFilesystemBackend {
  read(path: string, signal: AbortSignal | undefined): Promise<Uint8Array>;
  streamBytes(path: string): AsyncIterable<Uint8Array>;
  write(
    path: string,
    content: Uint8Array | AsyncIterable<Uint8Array>,
    whenExists: "append" | "replace" | "throw",
  ): Promise<void>;
  createDirectory(
    path: string,
    withAncestors: boolean,
    whenExists: "throw" | "keep",
  ): Promise<void>;
  /** In any order. */
  list(path: string): Promise<IDirectoryItem[]>;
  streamItems(path: string): AsyncIterable<IDirectoryItem>;
  getInfo(path: string): Promise<EntryInfo>;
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
