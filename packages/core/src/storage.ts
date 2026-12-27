import { BrowserFilesystem } from "./browser-filesystem.ts";
import { browserNavigator } from "./browser-handles.ts";
import type { IFilesystem } from "./filesystem.ts";
import { planInitialEntries, type IInitialGroup } from "./initial-entries.ts";
import { startMemoryFilesystem } from "./memory-initial-entries.ts";
import type {
  ExistingDirectoryBehavior,
  ExistingFileBehavior,
  IExistingDefaults,
  INativeSettings,
} from "./native-initial-entries.ts";
import { posixRules } from "./posix-path.ts";
import type { BrowserEntryInfo, EntryInfo } from "./types.ts";

const storageKind: unique symbol = Symbol("storageKind");

/** Memory, as a place to keep files: made by `inMemory()`. */
export interface IMemoryStorage {
  /** Tells the storages apart: not meant to be read. */
  readonly [storageKind]: "memory";
}

/** The browser's private storage, as a place to keep files: made by `browserStorage()`. */
export interface IBrowserStorage {
  /** Tells the storages apart: not meant to be read. */
  readonly [storageKind]: "browser";
}

/** The initial entries a native provider starts from. */
export interface INativeStart {
  readonly groups: readonly IInitialGroup<
    INativeSettings<ExistingFileBehavior>,
    INativeSettings<ExistingDirectoryBehavior>
  >[];
  readonly existing: IExistingDefaults;
}

/** What every storage does, which its public type doesn't tell. */
export interface IOpenableStorage<TInfo = EntryInfo> {
  /**
   * Opens the storage for a new provider, with the initial entries in place.
   * @throws {FilesystemError} If the initial entries can't be written.
   * @throws {TypeError} If they contradict each other, or the runtime doesn't have the storage.
   */
  open(start: INativeStart): IFilesystem<TInfo>;
}

const ROOT = "/";

/**
 * Keeps files in memory, for as long as the provider is used:
 * `(native) => native.withStorage(inMemory())`. Each `create()` starts from the initial entries
 * alone, so `withExistingEntries()` changes nothing. Paths use "/" on every system, and relative
 * ones start from `/`.
 */
export function inMemory(): IMemoryStorage {
  const storage: IMemoryStorage & IOpenableStorage = {
    [storageKind]: "memory",
    open({ groups }) {
      const rules = posixRules(ROOT);
      return startMemoryFilesystem({
        rules,
        currentDirectory: ROOT,
        steps: planInitialEntries(groups, rules),
        timestampNow: () => Date.now(),
      });
    },
  };
  return Object.freeze(storage);
}

/**
 * Keeps files in the browser from one visit to the next:
 * `(native) => native.withStorage(browserStorage())`. They are in the private file system of the
 * page's origin, which all its pages and workers share. Paths use "/", and relative ones start from
 * `/`.
 */
export function browserStorage(): IBrowserStorage {
  const storage: IBrowserStorage & IOpenableStorage<BrowserEntryInfo> = {
    [storageKind]: "browser",
    open({ groups }) {
      // Only reachable without types: writing takes time in a browser, and create() doesn't wait.
      if (groups.length > 0) throw new TypeError("browserStorage() takes no initial entries");
      return new BrowserFilesystem(browserNavigator());
    },
  };
  return Object.freeze(storage);
}

/** @throws {TypeError} If `storage` is not one of this package's storages. */
export function assertStorage(
  storage: unknown,
): asserts storage is IOpenableStorage<EntryInfo | BrowserEntryInfo> {
  if (typeof (storage as Partial<IOpenableStorage> | null)?.open !== "function") {
    throw new TypeError("withStorage() takes a storage, e.g. inMemory()");
  }
}
