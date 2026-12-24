declare const readFormats: unique symbol;
declare const streamFormats: unique symbol;
/** Each format `read` returns a file as. */
interface FileFormats {
  /** Text decoded as UTF-8. As in Node, invalid bytes become U+FFFD. */
  text: string;
  /** The raw content. */
  bytes: Uint8Array;
}
/** The name of a format `read` returns a file as. */
type FileFormat = keyof FileFormats;
/** Options of `read`. */
interface IFileReadOptions<TFormat extends FileFormat> {
  /** The format to return the file as. */
  readonly as: TFormat;
}
/**
 * Reads whole files as the formats `TFormat`: the narrow role code depends on, e.g.
 * `IFileReader<"text">`.
 */
interface IFileReader<TFormat extends FileFormat = FileFormat> {
  /** Type-only mark: never set at runtime. Keeps a reader of other formats from passing for this one. */
  readonly [readFormats]?: (format: TFormat) => void;
  /**
   * Reads a whole file. `read(path)` is short for `read(path, { as: "text" })`.
   * @throws {FilesystemError} If the file can't be read.
   */
  readonly read: <F extends TFormat = TFormat & "text">(
    path: string,
    ...options: [F] extends [never]
      ? [options: IFileReadOptions<TFormat>]
      : [F] extends ["text"]
        ? [options?: IFileReadOptions<F>]
        : [options: IFileReadOptions<F>]
  ) => Promise<FileFormats[F]>;
}
/** Each format `stream` reads a file as, and what one piece then is. */
interface FileStreamFormats {
  /** Pieces of text, decoded as `read` does. A character is never cut in two. */
  text: string;
  /** Pieces of the raw content. */
  bytes: Uint8Array;
  /** One line of text at a time, without its `\n` or `\r\n`. */
  lines: string;
}
/** The name of a format `stream` reads a file as. */
type FileStreamFormat = keyof FileStreamFormats;
/** Options of a file's `stream`. */
interface IFileStreamOptions<TFormat extends FileStreamFormat> {
  /** The format of the pieces. */
  readonly as: TFormat;
}
/**
 * Reads files piece by piece as the formats `TFormat`, for files too large for memory: the narrow
 * role code depends on, e.g. `IFileStreamer<"lines">`.
 */
interface IFileStreamer<TFormat extends FileStreamFormat = FileStreamFormat> {
  /** Type-only mark: never set at runtime. Keeps a streamer of other formats from passing for this one. */
  readonly [streamFormats]?: (format: TFormat) => void;
  /**
   * Reads a file piece by piece: `for await (const text of file.stream(path))`. The file is opened
   * when the loop starts and closed when it ends, even early; the loop throws a `FilesystemError`
   * if the file can't be read. `stream(path)` is short for `stream(path, { as: "text" })`.
   */
  readonly stream: <F extends TFormat = TFormat & "text">(
    path: string,
    ...options: [F] extends [never]
      ? [options: IFileStreamOptions<TFormat>]
      : [F] extends ["text"]
        ? [options?: IFileStreamOptions<F>]
        : [options: IFileStreamOptions<F>]
  ) => AsyncIterable<FileStreamFormats[F]>;
}
/** What `write` takes: a whole content, or its pieces, such as what `stream` returns. */
type FileContent = string | Uint8Array | AsyncIterable<string | Uint8Array>;
/** Options of `write`. */
interface IFileWriteOptions {
  /**
   * What to do when the file exists: `"append"` to its end (default), `"replace"` its content, or
   * `"throw"` a `FilesystemError` whose reason is `"alreadyExists"`.
   */
  readonly whenExists?: "append" | "replace" | "throw";
}
/** Writes files. */
interface IFileWriter {
  /**
   * Writes text as UTF-8, or bytes as they are, creating the file if needed. An existing file is
   * appended to unless `whenExists` says otherwise. If `content` stops with an error, that error
   * is thrown as is, and the pieces already written stay.
   * @throws {FilesystemError} If the file can't be written, e.g. its directory doesn't exist.
   */
  readonly write: (
    path: string,
    content: FileContent,
    options?: IFileWriteOptions,
  ) => Promise<void>;
}
/** Every operation that only makes sense on a file. */
interface IFileOperations extends IFileReader, IFileStreamer, IFileWriter {}
/** What an entry is: `"other"` stands for a socket, a device, a broken link, … */
type EntryKind = "file" | "directory" | "other";
/** One entry of a directory. */
interface IDirectoryItem {
  /** The name alone, without its directory. */
  readonly name: string;
  /** What the entry is; for a symbolic link, what it leads to. */
  readonly kind: EntryKind;
}
/** Options of a directory's `create`. */
interface IDirectoryCreateOptions {
  /** Also creates missing parents, and accepts a directory that already exists. Default `false`. */
  readonly recursive?: boolean;
}
/** Creates directories. */
interface IDirectoryCreator {
  /**
   * Creates a directory.
   * @throws {FilesystemError} If it can't be created, or exists without `recursive`.
   */
  readonly create: (path: string, options?: IDirectoryCreateOptions) => Promise<void>;
}
/** Lists directories. */
interface IDirectoryLister {
  /**
   * Lists the direct content of a directory, sorted by name.
   * @throws {FilesystemError} If the directory can't be listed.
   */
  readonly list: (path: string) => Promise<readonly IDirectoryItem[]>;
}
/** Lists directories piece by piece. */
interface IDirectoryStreamer {
  /**
   * The same items as `list`, one at a time, for directories too large for memory:
   * `for await (const item of directory.stream(path))`. In no promised order, as sorting needs
   * them all. The loop throws a `FilesystemError` if the directory can't be listed.
   */
  readonly stream: (path: string) => AsyncIterable<IDirectoryItem>;
}
/** Every operation that only makes sense on a directory. */
interface IDirectoryOperations extends IDirectoryCreator, IDirectoryLister, IDirectoryStreamer {}
/** What one class of users may do with an entry. */
interface IAccessRights {
  /** Read the file, or list the directory. */
  readonly read: boolean;
  /** Write the file, or add and remove the directory's entries. */
  readonly write: boolean;
  /** Run the file, or go through the directory. */
  readonly execute: boolean;
}
/** Who may do what with an entry. Windows only knows whether a file is read-only. */
interface IEntryPermissions {
  /** The user owning the entry. */
  readonly owner: IAccessRights;
  /** The group owning the entry. */
  readonly group: IAccessRights;
  /** Everyone else. */
  readonly others: IAccessRights;
}
/** What `getInfo` tells about every kind of entry. */
interface IEntryInfoBase {
  /** Last content change, in whole milliseconds since the Unix epoch. */
  readonly modifiedTimestamp: number;
  /** Who may do what with the entry. */
  readonly permissions: IEntryPermissions;
}
/** What `getInfo` tells about a file. */
interface IFileInfo extends IEntryInfoBase {
  /** The entry is a file. */
  readonly kind: "file";
  /** The size of its content, in bytes. */
  readonly size: number;
}
/** What `getInfo` tells about a directory. */
interface IDirectoryInfo extends IEntryInfoBase {
  /** The entry is a directory. */
  readonly kind: "directory";
}
/** What `getInfo` tells about an entry that is neither a file nor a directory. */
interface IOtherInfo extends IEntryInfoBase {
  /** The entry is something else: a socket, a device, … */
  readonly kind: "other";
}
/** What `getInfo` returns: `size` is there once `kind` is known to be `"file"`. */
type EntryInfo = IFileInfo | IDirectoryInfo | IOtherInfo;
/** Describes entries. */
interface IEntryInspector {
  /**
   * Describes a file or directory without reading its content.
   * @throws {FilesystemError} If there is nothing at `path`, or it can't be described.
   */
  readonly getInfo: (path: string) => Promise<EntryInfo>;
}
/** Options of `move`. */
interface IEntryMoveOptions {
  /**
   * What to do when something exists at the destination: `"throw"` a `FilesystemError` whose reason
   * is `"alreadyExists"` (default), looked up just before the move, or `"replace"` a file by a
   * file, or an empty directory by a directory.
   */
  readonly whenExists?: "throw" | "replace";
}
/** Moves entries. */
interface IEntryMover {
  /**
   * Moves or renames a file or directory, in one step with the system's own rename. Where the
   * system can't, such as to another disk, copies it, then removes the original once the copy is
   * complete.
   * @throws {FilesystemError} If it can't be moved.
   */
  readonly move: (from: string, to: string, options?: IEntryMoveOptions) => Promise<void>;
}
/** Options of `copy`. */
interface IEntryCopyOptions {
  /** Required to copy a directory. Default `false`. */
  readonly recursive?: boolean;
  /**
   * What to do when something exists at the destination: `"throw"` a `FilesystemError` whose reason
   * is `"alreadyExists"` (default), or `"replace"` existing files, a directory keeping its other
   * entries.
   */
  readonly whenExists?: "throw" | "replace";
}
/** Copies entries. */
interface IEntryCopier {
  /**
   * Copies a file, or a directory with `recursive`: content and permissions, with the system's own
   * copy, or piece by piece where the system doesn't support it.
   * @throws {FilesystemError} If it can't be copied.
   */
  readonly copy: (from: string, to: string, options?: IEntryCopyOptions) => Promise<void>;
}
/** Options of `remove`. */
interface IEntryRemoveOptions {
  /** Required to remove a directory that is not empty. Default `false`. */
  readonly recursive?: boolean;
  /**
   * What to do when there is nothing at `path`: `"throw"` a `FilesystemError` whose reason is
   * `"notFound"` (default), or `"ignore"` it.
   */
  readonly whenMissing?: "throw" | "ignore";
}
/** Removes entries. */
interface IEntryRemover {
  /**
   * Removes a file or an empty directory; a whole directory with `recursive`. A symbolic link is
   * removed itself, not what it leads to.
   * @throws {FilesystemError} If it can't be removed.
   */
  readonly remove: (path: string, options?: IEntryRemoveOptions) => Promise<void>;
}
/** Every operation that works the same on a file and on a directory. */
interface IEntryOperations extends IEntryInspector, IEntryMover, IEntryCopier, IEntryRemover {}
/**
 * A filesystem provider. Paths are absolute, or relative to the current directory; symbolic links
 * are followed.
 */
interface IFilesystemProvider {
  /** Reads and writes files. */
  readonly file: IFileOperations;
  /** Creates and lists directories. */
  readonly directory: IDirectoryOperations;
  /** Describes, moves, copies and removes files and directories alike. */
  readonly entry: IEntryOperations;
}
/** An operation by its full name, e.g. `"file.write"` or `"entry.remove"`. */
type FilesystemOperation = {
  [F in keyof IFilesystemProvider]: `${F}.${keyof IFilesystemProvider[F] & string}`;
}[keyof IFilesystemProvider];
/**
 * Why an operation failed. `"notAFile"` and `"notADirectory"` name what was expected, and
 * `"other"` stands for any system error without a reason of its own: see the error's `cause`.
 */
type FilesystemErrorReason =
  | "notFound"
  | "alreadyExists"
  | "notAFile"
  | "notADirectory"
  | "notEmpty"
  | "permissionDenied"
  | "noSpace"
  | "other";
/** What a `FilesystemError` tells about the failed operation. */
interface IFilesystemErrorDetails {
  /** Why the operation failed. */
  readonly reason: FilesystemErrorReason;
  /** The operation that failed. */
  readonly operation: FilesystemOperation;
  /** The path it was given; for `move` and `copy`, the source. */
  readonly path: string;
  /** The destination of `move` and `copy`. */
  readonly to?: string;
  /** What the reason alone doesn't tell. */
  readonly detail?: string;
  /** The system's own error. */
  readonly cause?: unknown;
}
/** The error every failed filesystem operation throws, whatever the mode. */
declare class FilesystemError extends Error {
  /** Always `"FilesystemError"`. */
  override readonly name = "FilesystemError";
  /** Why the operation failed. */
  readonly reason: FilesystemErrorReason;
  /** The operation that failed, e.g. `"file.read"`. */
  readonly operation: FilesystemOperation;
  /** The path the operation was given; for `entry.move` and `entry.copy`, the source. */
  readonly path: string;
  /** Describes the failed operation; `cause` is the system's own error, if there is one. */
  constructor(details: IFilesystemErrorDetails);
}
/** A file `withInitialEntriesFor()` declares. */
interface IInitialFile {
  /** Relative to the directory it is declared in, e.g. `"hello.txt"`. */
  readonly path: string;
  /** The content: text, written as UTF-8, or bytes. */
  readonly content: string | Uint8Array;
}
/** A directory `withInitialEntriesFor()` declares. */
interface IInitialDirectory {
  /** Relative to the directory it is declared in, e.g. `"pictures"`. */
  readonly path: string;
}
/**
 * Declares the files and directories of one directory. Missing parents are created, and declaring
 * a path twice throws. Each mode sets what a file and a directory accept; a function typed
 * `(entries: IInitialEntries) => IInitialEntries` declares entries for both modes.
 */
interface IInitialEntries<
  TFile extends IInitialFile = IInitialFile,
  TDirectory extends IInitialDirectory = IInitialDirectory,
> {
  /**
   * Declares a file.
   * @throws {TypeError} If `file` is invalid, e.g. its path is absolute or leaves the directory.
   */
  withFile(file: TFile): IInitialEntries<TFile, TDirectory>;
  /**
   * Declares a directory, and with `configure` its own entries, e.g.
   * `(entries) => entries.withFile({ path: "a.txt", content: "a" })`.
   * @throws {TypeError} If `directory` is invalid, or `configure` is not a function returning the
   * entries it was given.
   */
  withDirectory(
    directory: TDirectory,
    configure?: (entries: IInitialEntries<TFile, TDirectory>) => IInitialEntries<TFile, TDirectory>,
  ): IInitialEntries<TFile, TDirectory>;
}
/**
 * What to do when the starting directory doesn't exist yet: `"createWithParents"` also creates its
 * missing parents, `"create"` creates it alone and throws if its parent is missing, `"throw"`
 * creates nothing and throws. What earlier `withInitialEntriesFor()` calls declare exists.
 */
type MissingDirectoryBehavior = "createWithParents" | "create" | "throw";
/** The directory `withInitialEntriesFor()` declares the entries of. */
interface IStartingDirectory {
  /** Absolute, or relative to the current directory. */
  readonly path: string;
  /** What to do when the directory doesn't exist. Default `"createWithParents"`. */
  readonly whenMissing?: MissingDirectoryBehavior;
}
export {
  IEntryMover as A,
  IFileStreamer as B,
  IDirectoryOperations as C,
  IEntryInfoBase as D,
  IEntryCopyOptions as E,
  IFileInfo as F,
  IFileWriter as H,
  IFileOperations as I,
  IFileReadOptions as L,
  IEntryPermissions as M,
  IEntryRemoveOptions as N,
  IEntryInspector as O,
  IEntryRemover as P,
  IFileReader as R,
  IDirectoryLister as S,
  IEntryCopier as T,
  IFilesystemProvider as U,
  IFileWriteOptions as V,
  IOtherInfo as W,
  IAccessRights as _,
  MissingDirectoryBehavior as a,
  IDirectoryInfo as b,
  IFilesystemErrorDetails as c,
  FileContent as d,
  FileFormat as f,
  FilesystemOperation as g,
  FileStreamFormats as h,
  IStartingDirectory as i,
  IEntryOperations as j,
  IEntryMoveOptions as k,
  EntryInfo as l,
  FileStreamFormat as m,
  IInitialEntries as n,
  FilesystemError as o,
  FileFormats as p,
  IInitialFile as r,
  FilesystemErrorReason as s,
  IInitialDirectory as t,
  EntryKind as u,
  IDirectoryCreateOptions as v,
  IDirectoryStreamer as w,
  IDirectoryItem as x,
  IDirectoryCreator as y,
  IFileStreamOptions as z,
};
