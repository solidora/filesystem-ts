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

const storageKind: unique symbol = Symbol("storageKind");

/** Memory, as a place to keep files: made by `inMemory()`. */
export interface IMemoryStorage {
  /** Tells the storages apart: not meant to be read. */
  readonly [storageKind]: "memory";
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
export interface IOpenableStorage {
  /**
   * Opens the storage for a new provider, with the initial entries in place.
   * @throws {FilesystemError} If the initial entries can't be written.
   * @throws {TypeError} If they contradict each other, or the runtime doesn't have the storage.
   */
  open(start: INativeStart): IFilesystem;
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

/** @throws {TypeError} If `storage` is not one of this package's storages. */
export function assertStorage(storage: unknown): asserts storage is IOpenableStorage {
  if (typeof (storage as Partial<IOpenableStorage> | null)?.open !== "function") {
    throw new TypeError("withStorage() takes a storage, e.g. inMemory()");
  }
}
