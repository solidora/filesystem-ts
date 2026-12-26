declare const readFormats: unique symbol;
declare const streamFormats: unique symbol;

/** What the options of every operation that can be stopped before its end have in common. */
export interface IAbortableOptions {
  /**
   * Stops the operation once aborted: it then throws the signal's reason as is. A call the system
   * has already started, such as the copy of one file, ends first.
   */
  readonly signal?: AbortSignal;
}

/** Something that may keep a file or directory open, until it is disposed of. */
export interface IAsyncDisposable {
  /**
   * Closes what it keeps open, once what was asked before is done. Disposing of it again changes
   * nothing, and using it afterwards throws a `FilesystemError`.
   */
  readonly dispose: () => Promise<void>;
  /** The same as `dispose`, for `await using`. */
  readonly [Symbol.asyncDispose]: () => Promise<void>;
}

/**
 * Pieces to loop over, each loop starting from the beginning. A `for await` loop closes what it
 * opened by itself, even when left early: only pieces taken by hand, with the stream's iterator,
 * need `dispose` or `await using`.
 */
export interface IDisposableStream<T> extends AsyncIterable<T>, IAsyncDisposable {}

/** Each format `read` returns a file as. */
export interface FileFormats {
  /** Text decoded as UTF-8. As in Node, invalid bytes become U+FFFD. */
  text: string;
  /** The raw content. */
  bytes: Uint8Array;
}

/** The name of a format `read` returns a file as. */
export type FileFormat = keyof FileFormats;

/** Options of `read`. */
export interface IFileReadOptions<TFormat extends FileFormat> extends IAbortableOptions {
  /** The format to return the file as. */
  readonly as: TFormat;
}

/**
 * Reads whole files as the formats `TFormat`: the narrow role code depends on, e.g.
 * `IFileReader<"text">`.
 */
export interface IFileReader<TFormat extends FileFormat = FileFormat> {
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
        ? [options?: Partial<IFileReadOptions<F>>]
        : [options: IFileReadOptions<F>]
  ) => Promise<FileFormats[F]>;
}

/** Each format `streamRead` reads a file as, and what one piece then is. */
export interface FileStreamFormats {
  /** Pieces of text, decoded as `read` does. A character is never cut in two. */
  text: string;
  /** Pieces of the raw content. */
  bytes: Uint8Array;
  /** One line of text at a time, without its `\n` or `\r\n`. */
  lines: string;
}

/** The name of a format `streamRead` reads a file as. */
export type FileStreamFormat = keyof FileStreamFormats;

/** Options of `streamRead`. */
export interface IFileStreamReadOptions<
  TFormat extends FileStreamFormat,
> extends IAbortableOptions {
  /** The format of the pieces. */
  readonly as: TFormat;
}

/**
 * Reads files piece by piece as the formats `TFormat`, for files too large for memory: the narrow
 * role code depends on, e.g. `IFileStreamReader<"lines">`.
 */
export interface IFileStreamReader<TFormat extends FileStreamFormat = FileStreamFormat> {
  /** Type-only mark: never set at runtime. Keeps a streamer of other formats from passing for this one. */
  readonly [streamFormats]?: (format: TFormat) => void;
  /**
   * Reads a file piece by piece: `for await (const text of file.streamRead(path))`. The file is
   * opened when the loop starts and closed when it ends, even early; the loop throws a
   * `FilesystemError` if the file can't be read. `streamRead(path)` is short for
   * `streamRead(path, { as: "text" })`.
   */
  readonly streamRead: <F extends TFormat = TFormat & "text">(
    path: string,
    ...options: [F] extends [never]
      ? [options: IFileStreamReadOptions<TFormat>]
      : [F] extends ["text"]
        ? [options?: Partial<IFileStreamReadOptions<F>>]
        : [options: IFileStreamReadOptions<F>]
  ) => IDisposableStream<FileStreamFormats[F]>;
}

/** What `write` takes: a whole content, or its pieces, such as what `streamRead` returns. */
export type FileContent = string | Uint8Array | AsyncIterable<string | Uint8Array>;

/** Options of `write`. What is written when its signal is aborted stays. */
export interface IFileWriteOptions extends IAbortableOptions {
  /**
   * What to do when the file exists: `"append"` to its end (default), `"replace"` its content, or
   * `"throw"` a `FilesystemError` whose reason is `"alreadyExists"`.
   */
  readonly whenExists?: "append" | "replace" | "throw";
}

/** Writes files. */
export interface IFileWriter {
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

/** Options of `streamWrite`. What is written when its signal is aborted stays. */
export interface IFileStreamWriteOptions extends IAbortableOptions {
  /**
   * What to do when the file exists, looked up once, when it is opened: `"append"` to its end
   * (default), `"replace"` its content, or `"throw"` a `FilesystemError` whose reason is
   * `"alreadyExists"`.
   */
  readonly whenExists?: "append" | "replace" | "throw";
}

/** A file kept open to be written to, as many times as needed. */
export interface IOpenWritableFile extends IAsyncDisposable {
  /**
   * Writes after what is already written. Calls not awaited are written in the order they were
   * made. If `content` stops with an error, that error is thrown as is, and the pieces already
   * written stay.
   * @throws {FilesystemError} If the file can't be opened or written, or is disposed of.
   */
  readonly write: (content: FileContent) => Promise<void>;
}

/** Writes files piece by piece. */
export interface IFileStreamWriter {
  /**
   * Keeps a file open to write to it: `await using log = file.streamWrite(path)`. The file is
   * opened, and created if needed, by the first `write`, or by `dispose` if nothing was written.
   */
  readonly streamWrite: (path: string, options?: IFileStreamWriteOptions) => IOpenWritableFile;
}

/** Every operation that only makes sense on a file. */
export interface IFileOperations
  extends IFileReader, IFileStreamReader, IFileWriter, IFileStreamWriter {}

/** What an entry is: `"other"` stands for a socket, a device, a broken link, … */
export type EntryKind = "file" | "directory" | "other";

/** One entry of a directory. */
export interface IDirectoryItem {
  /** The name alone, without its directory. */
  readonly name: string;
  /** What the entry is; for a symbolic link, what it leads to. */
  readonly kind: EntryKind;
}

/** Options of a directory's `create`. */
export interface IDirectoryCreateOptions {
  /** Also creates the missing directories above it. Default `false`. */
  readonly withAncestors?: boolean;
  /**
   * What to do when something exists at `path`: `"throw"` a `FilesystemError` whose reason is
   * `"alreadyExists"` (default), or `"keep"` an existing directory as it is. A file always throws.
   */
  readonly whenExists?: "throw" | "keep";
}

/** Creates directories. */
export interface IDirectoryCreator {
  /**
   * Creates a directory.
   * @throws {FilesystemError} If it can't be created.
   */
  readonly create: (path: string, options?: IDirectoryCreateOptions) => Promise<void>;
}

/** Lists directories. */
export interface IDirectoryLister {
  /**
   * Lists the direct content of a directory, sorted by name.
   * @throws {FilesystemError} If the directory can't be listed.
   */
  readonly list: (path: string) => Promise<readonly IDirectoryItem[]>;
}

/** Options of `streamList`. */
export interface IDirectoryStreamListOptions extends IAbortableOptions {}

/** Lists directories piece by piece. */
export interface IDirectoryStreamLister {
  /**
   * The same items as `list`, one at a time, for directories too large for memory:
   * `for await (const item of directory.streamList(path))`. In no promised order, as sorting needs
   * them all. The directory is opened when the loop starts and closed when it ends, even early; the
   * loop throws a `FilesystemError` if the directory can't be listed.
   */
  readonly streamList: (
    path: string,
    options?: IDirectoryStreamListOptions,
  ) => IDisposableStream<IDirectoryItem>;
}

/** Every operation that only makes sense on a directory. */
export interface IDirectoryOperations
  extends IDirectoryCreator, IDirectoryLister, IDirectoryStreamLister {}

/** What one class of users may do with an entry. */
export interface IAccessRights {
  /** Read the file, or list the directory. */
  readonly read: boolean;
  /** Write the file, or add and remove the directory's entries. */
  readonly write: boolean;
  /** Run the file, or go through the directory. */
  readonly execute: boolean;
}

/** Who may do what with an entry. Windows only knows whether a file is read-only. */
export interface IEntryPermissions {
  /** The user owning the entry. */
  readonly owner: IAccessRights;
  /** The group owning the entry. */
  readonly group: IAccessRights;
  /** Everyone else. */
  readonly others: IAccessRights;
}

/** What `getInfo` tells about every kind of entry. */
export interface IEntryInfoBase {
  /** Last content change, in whole milliseconds since the Unix epoch. */
  readonly modifiedTimestamp: number;
  /** Who may do what with the entry. */
  readonly permissions: IEntryPermissions;
}

/** What `getInfo` tells about a file. */
export interface IFileInfo extends IEntryInfoBase {
  /** The entry is a file. */
  readonly kind: "file";
  /** The size of its content, in bytes. */
  readonly size: number;
}

/** What `getInfo` tells about a directory. */
export interface IDirectoryInfo extends IEntryInfoBase {
  /** The entry is a directory. */
  readonly kind: "directory";
}

/** What `getInfo` tells about an entry that is neither a file nor a directory. */
export interface IOtherInfo extends IEntryInfoBase {
  /** The entry is something else: a socket, a device, … */
  readonly kind: "other";
}

/** What `getInfo` returns: `size` is there once `kind` is known to be `"file"`. */
export type EntryInfo = IFileInfo | IDirectoryInfo | IOtherInfo;

/** What `getInfo` tells about a file kept with `browserStorage()`. */
export interface IBrowserFileInfo {
  /** The entry is a file. */
  readonly kind: "file";
  /** The size of its content, in bytes. */
  readonly size: number;
  /** Last content change, in whole milliseconds since the Unix epoch. */
  readonly modifiedTimestamp: number;
  /** Browsers have no permissions. */
  readonly permissions: undefined;
}

/** What `getInfo` tells about a directory kept with `browserStorage()`. */
export interface IBrowserDirectoryInfo {
  /** The entry is a directory. */
  readonly kind: "directory";
  /** Browsers don't date directories. */
  readonly modifiedTimestamp: undefined;
  /** Browsers have no permissions. */
  readonly permissions: undefined;
}

/** What `getInfo` returns with `browserStorage()`. */
export type BrowserEntryInfo = IBrowserFileInfo | IBrowserDirectoryInfo;

/** Describes entries, as `TInfo`: it depends on where they are kept. */
export interface IEntryInspector<TInfo = EntryInfo> {
  /**
   * Describes a file or directory without reading its content.
   * @throws {FilesystemError} If there is nothing at `path`, or it can't be described.
   */
  readonly getInfo: (path: string) => Promise<TInfo>;
}

/** Options of `move`. The original stays when its signal is aborted. */
export interface IEntryMoveOptions extends IAbortableOptions {
  /**
   * What to do when something exists at the destination: `"throw"` a `FilesystemError` whose reason
   * is `"alreadyExists"` (default), looked up just before the move, or `"replace"` a file by a
   * file, or an empty directory by a directory.
   */
  readonly whenExists?: "throw" | "replace";
}

/** Moves entries. */
export interface IEntryMover {
  /**
   * Moves or renames a file or directory, in one step with the system's own rename. Where the
   * system can't, such as to another disk, copies it, then removes the original once the copy is
   * complete.
   * @throws {FilesystemError} If it can't be moved.
   */
  readonly move: (from: string, to: string, options?: IEntryMoveOptions) => Promise<void>;
}

/** Options of `copy`. The files already copied when its signal is aborted stay. */
export interface IEntryCopyOptions extends IAbortableOptions {
  /**
   * Copies a directory with everything inside it, at any depth: required for a directory. Default
   * `false`.
   */
  readonly withDescendants?: boolean;
  /**
   * What to do when something exists at the destination: `"throw"` a `FilesystemError` whose reason
   * is `"alreadyExists"` (default), or `"replace"` existing files, a directory keeping its other
   * entries.
   */
  readonly whenExists?: "throw" | "replace";
}

/** Copies entries. */
export interface IEntryCopier {
  /**
   * Copies a file, or a directory with `withDescendants`: content and permissions, with the
   * system's own copy, or piece by piece where the system doesn't support it.
   * @throws {FilesystemError} If it can't be copied.
   */
  readonly copy: (from: string, to: string, options?: IEntryCopyOptions) => Promise<void>;
}

/** Options of `remove`. */
export interface IEntryRemoveOptions {
  /**
   * Removes a directory with everything inside it, at any depth: required for one that is not
   * empty. Default `false`.
   */
  readonly withDescendants?: boolean;
  /**
   * What to do when there is nothing at `path`: `"throw"` a `FilesystemError` whose reason is
   * `"notFound"` (default), or `"ignore"` it.
   */
  readonly whenMissing?: "throw" | "ignore";
}

/** Removes entries. */
export interface IEntryRemover {
  /**
   * Removes a file or an empty directory; a whole directory with `withDescendants`. A symbolic
   * link is removed itself, not what it leads to.
   * @throws {FilesystemError} If it can't be removed.
   */
  readonly remove: (path: string, options?: IEntryRemoveOptions) => Promise<void>;
}

/** Every operation that works the same on a file and on a directory. */
export interface IEntryOperations<TInfo = EntryInfo>
  extends IEntryInspector<TInfo>, IEntryMover, IEntryCopier, IEntryRemover {}

/**
 * A filesystem provider. Paths are absolute, or relative to the current directory; symbolic links
 * are followed. `TInfo` is what `entry.getInfo` returns.
 */
export interface IFilesystemProvider<TInfo = EntryInfo> {
  /** Reads and writes files. */
  readonly file: IFileOperations;
  /** Creates and lists directories. */
  readonly directory: IDirectoryOperations;
  /** Describes, moves, copies and removes files and directories alike. */
  readonly entry: IEntryOperations<TInfo>;
}

/** An operation by its full name, e.g. `"file.write"` or `"entry.remove"`. */
export type FilesystemOperation = {
  [F in keyof IFilesystemProvider]: `${F}.${keyof IFilesystemProvider[F] & string}`;
}[keyof IFilesystemProvider];
