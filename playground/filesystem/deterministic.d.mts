/**
 * Deterministic filesystem providers: arranged, an in-memory filesystem holding the files and
 * directories you declare, whose operations can be made to fail.
 * @module
 */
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
type EntryOperation = Extract<FilesystemOperation, `entry.${string}`>;
type TwoPathOperation = "entry.move" | "entry.copy";
/** What every declared failure says. */
interface IFailureBase {
  /** The reason of the `FilesystemError` the operation throws. */
  readonly reason: FilesystemErrorReason;
  /** How many matching calls fail before the operation works again. Default: every call. */
  readonly times?: number;
}
/** Fails an operation on the file it is declared with, even once the file is removed. */
interface IFileFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: Extract<FilesystemOperation, `file.${string}`> | EntryOperation;
}
/** Fails an operation on the directory it is declared with, not on what the directory holds. */
interface IDirectoryFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: Extract<FilesystemOperation, `directory.${string}`> | EntryOperation;
}
/** Fails an operation that takes one path. */
interface IPathFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: Exclude<FilesystemOperation, TwoPathOperation>;
  /** Where it fails. Default: everywhere. */
  readonly path?: string;
}
/** Fails an operation that goes from one path to another. */
interface ITwoPathFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: TwoPathOperation;
  /** The source it fails from. Default: everywhere. */
  readonly from?: string;
}
/** A failure `withFailure()` declares. */
type FilesystemFailure = IPathFailure | ITwoPathFailure;
/** The clock that dates the changes, such as the `clock` of a `@solidora/time` provider. */
interface ITimestampClock {
  /** Milliseconds since the Unix epoch. */
  timestampNow(): number;
}
/** A file the filesystem holds at first. */
interface IArrangedInitialFile extends IInitialFile {
  /** Last content change, in milliseconds since the Unix epoch. Default: read from the clock. */
  readonly modifiedTimestamp?: number;
  /** Only what `getInfo` tells: use `failures` to refuse an operation. Default `0o644`'s. */
  readonly permissions?: IEntryPermissions;
  /** The operations that fail on this file. */
  readonly failures?: readonly IFileFailure[];
}
/** A directory the filesystem holds at first. */
interface IArrangedInitialDirectory extends IInitialDirectory {
  /** Only what `getInfo` tells: use `failures` to refuse an operation. Default `0o755`'s. */
  readonly permissions?: IEntryPermissions;
  /** The operations that fail on this directory. */
  readonly failures?: readonly IDirectoryFailure[];
}
/** `asArranged()`'s options: what the filesystem holds at first, and how it behaves. */
interface IArrangedFilesystemOptions {
  /**
   * Declares what `directory` holds at first, e.g. `withInitialEntriesFor("/home/ana",
   * (entries) => entries.withFile({ path: "hello.txt", content: "hello" }))`. A string is short for
   * `{ path }`. Calls add up. Without any, only the current directory and its parents exist.
   * @throws {TypeError} If `directory` is invalid, or `configure` is not a function returning the
   * entries it was given.
   */
  withInitialEntriesFor(
    directory: string | IStartingDirectory,
    configure: (
      entries: IInitialEntries<IArrangedInitialFile, IArrangedInitialDirectory>,
    ) => IInitialEntries<IArrangedInitialFile, IArrangedInitialDirectory>,
  ): IArrangedFilesystemOptions;
  /**
   * Makes an operation fail, on one path, which may not exist yet, or everywhere. A failure
   * declared for the path itself comes before one for everywhere.
   * @throws {TypeError} If `failure` is invalid.
   */
  withFailure(failure: FilesystemFailure): IArrangedFilesystemOptions;
  /**
   * Where relative paths start: an absolute path, `"/"` by default, never the process's own
   * directory. It exists at first, with its parents. The last call wins.
   * @throws {TypeError} If `path` doesn't start with "/".
   */
  withCurrentDirectory(path: string): IArrangedFilesystemOptions;
  /**
   * Dates the changes, read once for each. Without a clock, every date is 0. The last call wins.
   * @throws {TypeError} If `clock` has no `timestampNow()`.
   */
  withClock(clock: ITimestampClock): IArrangedFilesystemOptions;
}
/** Builds an arranged filesystem provider. */
interface IArrangedFilesystemProviderBuilder {
  /**
   * Builds a filesystem provider that starts from the declared entries: providers share nothing.
   * @throws {FilesystemError} If a starting directory is missing, and may not be created.
   * @throws {TypeError} If initial entries contradict each other, e.g. a path is declared twice.
   */
  create(): IFilesystemProvider;
}
/** Starts building a deterministic filesystem provider: pick the mode first. */
interface IDeterministicFilesystemProviderBuilder {
  /**
   * Keeps every file in memory, with "/" paths on every system. `configure` declares what it holds
   * at first and what fails, e.g. `(arrange) => arrange.withInitialEntriesFor("/data", entries)`.
   * @throws {TypeError} If `configure` is not a function, or returns something other than the
   * options it was given.
   */
  asArranged(
    configure?: (arrange: IArrangedFilesystemOptions) => IArrangedFilesystemOptions,
  ): IArrangedFilesystemProviderBuilder;
}
/** Starts building a deterministic filesystem provider: `asArranged()` keeps files in memory. */
declare function createDeterministicFilesystemProvider(): IDeterministicFilesystemProviderBuilder;
export {
  type EntryInfo,
  type EntryKind,
  type FileContent,
  type FileFormat,
  type FileFormats,
  type FileStreamFormat,
  type FileStreamFormats,
  FilesystemError,
  type FilesystemErrorReason,
  type FilesystemFailure,
  type FilesystemOperation,
  type IAccessRights,
  type IArrangedFilesystemOptions,
  type IArrangedFilesystemProviderBuilder,
  type IArrangedInitialDirectory,
  type IArrangedInitialFile,
  type IDeterministicFilesystemProviderBuilder,
  type IDirectoryCreateOptions,
  type IDirectoryCreator,
  type IDirectoryFailure,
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
  type IFailureBase,
  type IFileFailure,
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
  type IInitialDirectory,
  type IInitialEntries,
  type IInitialFile,
  type IOtherInfo,
  type IPathFailure,
  type IStartingDirectory,
  type ITimestampClock,
  type ITwoPathFailure,
  type MissingDirectoryBehavior,
  createDeterministicFilesystemProvider as createFilesystemProvider,
};
