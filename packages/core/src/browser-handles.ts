/*
 * The part of the browsers' File System API this package uses, declared here so that nobody needs
 * the "dom" library to compile it.
 */

/** A file's content as it was when `getFile` was called: unreadable once the file changes. */
export interface IBrowserFile {
  readonly size: number;
  readonly lastModified: number;
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/** What is written shows in the file when it is closed. */
export interface IBrowserWritable {
  write(data: Uint8Array | IBrowserFile): Promise<void>;
  seek(position: number): Promise<void>;
  close(): Promise<void>;
}

interface IBrowserHandle {
  readonly name: string;
  /** Replaces a file at the destination. Not standard: browsers may miss it, some for directories. */
  move?(directory: IBrowserDirectoryHandle, name: string): Promise<void>;
}

export interface IBrowserFileHandle extends IBrowserHandle {
  readonly kind: "file";
  getFile(): Promise<IBrowserFile>;
  createWritable(options: { keepExistingData: boolean }): Promise<IBrowserWritable>;
}

export interface IBrowserDirectoryHandle extends IBrowserHandle {
  readonly kind: "directory";
  getFileHandle(name: string, options?: { create: boolean }): Promise<IBrowserFileHandle>;
  getDirectoryHandle(name: string, options?: { create: boolean }): Promise<IBrowserDirectoryHandle>;
  removeEntry(name: string, options?: { recursive: boolean }): Promise<void>;
  values(): AsyncIterable<BrowserHandle>;
}

export type BrowserHandle = IBrowserFileHandle | IBrowserDirectoryHandle;

/** What the filesystem needs from `navigator`. */
export interface IBrowserNavigator {
  readonly storage: { getDirectory(): Promise<IBrowserDirectoryHandle> };
  /** Locks shared by all the pages and workers of the origin. */
  readonly locks: { request<T>(name: string, action: () => Promise<T>): Promise<T> };
}

interface IBrowserGlobals {
  readonly navigator?: Partial<IBrowserNavigator>;
  readonly FileSystemFileHandle?: { readonly prototype: Partial<IBrowserFileHandle> };
}

const canOpen = ({ navigator }: IBrowserGlobals): boolean =>
  typeof navigator?.storage?.getDirectory === "function";

/** Safari had the storage long before this way to write to it. */
const canWrite = ({ FileSystemFileHandle }: IBrowserGlobals): boolean =>
  typeof FileSystemFileHandle?.prototype.createWritable === "function";

/**
 * The runtime's `navigator`.
 * @throws {TypeError} If it has no private storage to write to.
 */
export function browserNavigator(): IBrowserNavigator {
  const globals = globalThis as unknown as IBrowserGlobals;
  if (canOpen(globals) && canWrite(globals)) return globals.navigator as IBrowserNavigator;
  throw new TypeError(
    "browserStorage() needs the private file system of a recent browser, in a page served over HTTPS or from localhost",
  );
}
