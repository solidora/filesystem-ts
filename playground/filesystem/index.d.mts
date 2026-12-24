import {
  A as IEntryMover,
  B as IFileStreamer,
  C as IDirectoryOperations,
  D as IEntryInfoBase,
  E as IEntryCopyOptions,
  F as IFileInfo,
  H as IFileWriter,
  I as IFileOperations,
  L as IFileReadOptions,
  M as IEntryPermissions,
  N as IEntryRemoveOptions,
  O as IEntryInspector,
  P as IEntryRemover,
  R as IFileReader,
  S as IDirectoryLister,
  T as IEntryCopier,
  U as IFilesystemProvider,
  V as IFileWriteOptions,
  W as IOtherInfo,
  _ as IAccessRights,
  a as MissingDirectoryBehavior,
  b as IDirectoryInfo,
  c as IFilesystemErrorDetails,
  d as FileContent,
  f as FileFormat,
  g as FilesystemOperation,
  h as FileStreamFormats,
  i as IStartingDirectory,
  j as IEntryOperations,
  k as IEntryMoveOptions,
  l as EntryInfo,
  m as FileStreamFormat,
  n as IInitialEntries,
  o as FilesystemError,
  p as FileFormats,
  r as IInitialFile,
  s as FilesystemErrorReason,
  t as IInitialDirectory,
  u as EntryKind,
  v as IDirectoryCreateOptions,
  w as IDirectoryStreamer,
  x as IDirectoryItem,
  y as IDirectoryCreator,
  z as IFileStreamOptions,
} from "./initial-entries-5303d36c.mjs";
/**
 * What to do when an initial file is already on the disk: `"throw"`, `"keep"` it as it is, or
 * `"replace"` its content.
 */
type ExistingFileBehavior = "throw" | "keep" | "replace";
/**
 * What to do when an initial directory is already on the disk: `"throw"`, or `"keep"` it with its
 * content and add its missing entries.
 */
type ExistingDirectoryBehavior = "throw" | "keep";
/** What to do with each kind of initial entry that is already on the disk. */
interface IExistingEntriesBehavior {
  /** For files. Default `"throw"`. */
  readonly file?: ExistingFileBehavior;
  /** For directories. Default `"throw"`. */
  readonly directory?: ExistingDirectoryBehavior;
}
/** A file to write to the disk. */
interface INativeInitialFile extends IInitialFile {
  /** What to do when this file exists. Default: what `withExistingEntries()` says. */
  readonly whenExists?: ExistingFileBehavior;
}
/** A directory to create on the disk. */
interface INativeInitialDirectory extends IInitialDirectory {
  /** What to do when this directory exists. Default: what `withExistingEntries()` says. */
  readonly whenExists?: ExistingDirectoryBehavior;
}
/** `asNative()`'s options. */
interface INativeFilesystemOptions {
  /**
   * Declares entries of `directory` for `create()` to write to the disk, e.g.
   * `withInitialEntriesFor("data", (entries) => entries.withDirectory({ path: "logs" }))`. A string
   * is short for `{ path }`; the directory itself may exist already. Calls add up.
   * @throws {TypeError} If `directory` is invalid, or `configure` is not a function returning the
   * entries it was given.
   */
  withInitialEntriesFor(
    directory: string | IStartingDirectory,
    configure: (
      entries: IInitialEntries<INativeInitialFile, INativeInitialDirectory>,
    ) => IInitialEntries<INativeInitialFile, INativeInitialDirectory>,
  ): INativeFilesystemOptions;
  /**
   * What to do with initial entries that are already on the disk and have no `whenExists` of their
   * own: one behavior for files and directories, or one for each. Default `"throw"`, before
   * anything is written. A file in place of a directory, or the reverse, always throws. The last
   * call wins.
   * @throws {TypeError} If `behavior` is invalid.
   */
  withExistingEntries(
    behavior: ExistingDirectoryBehavior | IExistingEntriesBehavior,
  ): INativeFilesystemOptions;
}
/** Builds a native filesystem provider. */
interface INativeFilesystemProviderBuilder {
  /**
   * Builds the filesystem provider, after writing the initial entries to the disk, if any. If
   * writing one fails, those already written stay.
   * @throws {FilesystemError} If the initial entries can't be written.
   * @throws {TypeError} If initial entries contradict each other, e.g. a path is declared twice,
   * or the runtime has no `node:fs`, as browsers.
   */
  create(): IFilesystemProvider;
}
/** Starts building a native filesystem provider: pick the mode first. */
interface IFilesystemProviderBuilder {
  /**
   * Uses the system's filesystem, through `node:fs`. `configure` can declare files and directories
   * to start with, e.g. `(native) => native.withInitialEntriesFor("data", entries)`.
   * @throws {TypeError} If `configure` is not a function, or returns something other than the
   * options it was given.
   */
  asNative(
    configure?: (native: INativeFilesystemOptions) => INativeFilesystemOptions,
  ): INativeFilesystemProviderBuilder;
}
/** Starts building a native filesystem provider: `asNative()` uses the system's filesystem. */
export declare function createFilesystemProvider(): IFilesystemProviderBuilder;
export {
  type EntryInfo,
  type EntryKind,
  type ExistingDirectoryBehavior,
  type ExistingFileBehavior,
  type FileContent,
  type FileFormat,
  type FileFormats,
  type FileStreamFormat,
  type FileStreamFormats,
  FilesystemError,
  type FilesystemErrorReason,
  type FilesystemOperation,
  type IAccessRights,
  type IDirectoryCreateOptions,
  type IDirectoryCreator,
  type IDirectoryInfo,
  type IDirectoryItem,
  type IDirectoryLister,
  type IDirectoryOperations,
  type IDirectoryStreamer,
  type IEntryCopier,
  type IEntryCopyOptions,
  type IEntryInfoBase,
  type IEntryInspector,
  type IEntryMoveOptions,
  type IEntryMover,
  type IEntryOperations,
  type IEntryPermissions,
  type IEntryRemoveOptions,
  type IEntryRemover,
  type IExistingEntriesBehavior,
  type IFileInfo,
  type IFileOperations,
  type IFileReadOptions,
  type IFileReader,
  type IFileStreamOptions,
  type IFileStreamer,
  type IFileWriteOptions,
  type IFileWriter,
  type IFilesystemErrorDetails,
  type IFilesystemProvider,
  type IFilesystemProviderBuilder,
  type IInitialDirectory,
  type IInitialEntries,
  type IInitialFile,
  type INativeFilesystemOptions,
  type INativeFilesystemProviderBuilder,
  type INativeInitialDirectory,
  type INativeInitialFile,
  type IOtherInfo,
  type IStartingDirectory,
  type MissingDirectoryBehavior,
};
