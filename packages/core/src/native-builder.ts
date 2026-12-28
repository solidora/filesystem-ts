import { createProvider } from "./filesystem-provider.ts";
import {
  planInitialEntries,
  readInitialGroup,
  type IInitialDirectory,
  type IInitialEntries,
  type IInitialFile,
  type IInitialGroup,
  type IStartingDirectory,
} from "./initial-entries.ts";
import { NativeFilesystem } from "./native-filesystem.ts";
import {
  InitialEntriesWriter,
  type ExistingDirectoryBehavior,
  type ExistingFileBehavior,
  type IExistingDefaults,
  type INativeSettings,
} from "./native-initial-entries.ts";
import { assertNodeModules, type INodeModules } from "./node-modules.ts";
import {
  assertStorage,
  type IBrowserStorage,
  type IMemoryStorage,
  type INativeStart,
  type IOpenableStorage,
} from "./storage.ts";
import type { BrowserEntryInfo, EntryInfo, IFilesystemProvider } from "./types.ts";
import { assertObject, assertOneOf, configureWith } from "./validation.ts";

/** What to do with each kind of initial entry that already exists. */
export interface IExistingEntriesBehavior {
  /** For files. Default `"throw"`. */
  readonly file?: ExistingFileBehavior;
  /** For directories. Default `"throw"`. */
  readonly directory?: ExistingDirectoryBehavior;
}

/** A file to start with. */
export interface INativeInitialFile extends IInitialFile {
  /** What to do when this file exists. Default: what `withExistingEntries()` says. */
  readonly whenExists?: ExistingFileBehavior;
}

/** A directory to start with. */
export interface INativeInitialDirectory extends IInitialDirectory {
  /** What to do when this directory exists. Default: what `withExistingEntries()` says. */
  readonly whenExists?: ExistingDirectoryBehavior;
}

/** `asNative()`'s options. */
export interface INativeFilesystemOptions {
  /**
   * Declares entries of `directory` for `create()` to write, e.g.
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
   * What to do with initial entries that already exist and have no `whenExists` of their own: one behavior for files and directories, or one for each. Default `"throw"`, before
   * anything is written. A file in place of a directory, or the reverse, always throws. The last
   * call wins.
   * @throws {TypeError} If `behavior` is invalid.
   */
  withExistingEntries(
    behavior: ExistingDirectoryBehavior | IExistingEntriesBehavior,
  ): INativeFilesystemOptions;
}

declare const browserOptions: unique symbol;

/** `asNative()`'s options with `browserStorage()`: there are none yet. */
export interface IBrowserFilesystemOptions {
  /** Type-only mark: never set at runtime. Keeps other options from passing for these. */
  readonly [browserOptions]: true;
}

/** What `asNative()`'s function receives: its options, with the storage to choose first. */
export interface INativeFilesystemStorageOptions extends INativeFilesystemOptions {
  /**
   * Where to keep the files: `inMemory()`, or `browserStorage()`. Default: the disk, through `node:fs`.
   * @throws {TypeError} If `storage` is not one of this package's storages.
   */
  withStorage(storage: IMemoryStorage): INativeFilesystemOptions;
  /**
   * Keeps the files in the browser, which takes no initial entries: `create()` doesn't wait, as
   * writing them there would need.
   * @throws {TypeError} If `storage` is not one of this package's storages.
   */
  withStorage(storage: IBrowserStorage): IBrowserFilesystemOptions;
}

/** Builds a native filesystem provider, whose `entry.getInfo` returns `TInfo`. */
export interface INativeFilesystemProviderBuilder<TInfo = EntryInfo> {
  /**
   * Builds the filesystem provider, after writing the initial entries to its storage, if any. If
   * writing one fails, those already written stay.
   * @throws {FilesystemError} If the initial entries can't be written.
   * @throws {TypeError} If initial entries contradict each other, e.g. a path is declared twice,
   * or the runtime doesn't have the storage: browsers have no `node:fs` for the disk, and only they
   * have a `browserStorage()`.
   */
  create(): IFilesystemProvider<TInfo>;
}

/** Starts building a native filesystem provider: pick the mode first. */
export interface IFilesystemProviderBuilder {
  /**
   * Uses the system's filesystem, through `node:fs`, or the storage `configure` chooses, e.g.
   * `(native) => native.withStorage(inMemory())`. `configure` can also declare files and
   * directories to start with, e.g. `(native) => native.withInitialEntriesFor("data", entries)`.
   * @throws {TypeError} If `configure` is not a function, or returns something other than the
   * options it was given.
   */
  asNative(
    configure?: (native: INativeFilesystemStorageOptions) => INativeFilesystemOptions,
  ): INativeFilesystemProviderBuilder;
  /**
   * Keeps the files in the browser: `(native) => native.withStorage(browserStorage())`.
   * @throws {TypeError} If `configure` is not a function, or returns something other than the
   * options it was given.
   */
  asNative(
    configure: (native: INativeFilesystemStorageOptions) => IBrowserFilesystemOptions,
  ): INativeFilesystemProviderBuilder<BrowserEntryInfo>;
}

const FILE_BEHAVIORS = ["throw", "keep", "replace"] as const;
const DIRECTORY_BEHAVIORS = ["throw", "keep"] as const;

type FileSettings = INativeSettings<ExistingFileBehavior>;
type DirectorySettings = INativeSettings<ExistingDirectoryBehavior>;

const readWhenExists =
  <T extends string>(what: string, allowed: readonly T[]) =>
  (declared: { whenExists?: unknown }): INativeSettings<T> => {
    const { whenExists } = declared;
    if (whenExists === undefined) return { whenExists };
    assertOneOf(what, whenExists, allowed);
    return { whenExists };
  };

const readers = {
  file: readWhenExists("An initial file's whenExists", FILE_BEHAVIORS),
  directory: readWhenExists("An initial directory's whenExists", DIRECTORY_BEHAVIORS),
};

type AnyInfo = EntryInfo | BrowserEntryInfo;

class NativeFilesystemOptions {
  readonly groups: IInitialGroup<FileSettings, DirectorySettings>[] = [];
  existing: IExistingDefaults = { file: "throw", directory: "throw" };
  storage: IOpenableStorage<AnyInfo>;

  constructor(storage: IOpenableStorage<AnyInfo>) {
    this.storage = storage;
  }

  withStorage(storage: unknown): this {
    assertStorage(storage);
    this.storage = storage;
    return this;
  }

  withInitialEntriesFor(directory: unknown, configure: unknown): this {
    this.groups.push(readInitialGroup(directory, configure, readers));
    return this;
  }

  withExistingEntries(behavior: unknown): this {
    if (typeof behavior === "string") {
      assertOneOf("withExistingEntries()'s behavior", behavior, DIRECTORY_BEHAVIORS);
      this.existing = { file: behavior, directory: behavior };
      return this;
    }
    assertObject("withExistingEntries()'s behavior", behavior);
    const { file = "throw", directory = "throw" } = behavior as IExistingEntriesBehavior;
    assertOneOf("withExistingEntries()'s file", file, FILE_BEHAVIORS);
    assertOneOf("withExistingEntries()'s directory", directory, DIRECTORY_BEHAVIORS);
    this.existing = { file, directory };
    return this;
  }
}

const NATIVE_EXAMPLE = '(native) => native.withInitialEntriesFor("data", entries)';

/** The disk, through the Node modules `node`. */
const onDisk = (node: INodeModules): IOpenableStorage => ({
  open({ groups, existing }) {
    assertNodeModules(node);
    new InitialEntriesWriter(node, existing).write(planInitialEntries(groups, node.path));
    return new NativeFilesystem(node);
  },
});

class NativeFilesystemProviderBuilder implements INativeFilesystemProviderBuilder<AnyInfo> {
  readonly #storage: IOpenableStorage<AnyInfo>;
  readonly #start: INativeStart;

  constructor({ storage, groups, existing }: NativeFilesystemOptions) {
    this.#storage = storage;
    this.#start = { groups: [...groups], existing };
  }

  create(): IFilesystemProvider<AnyInfo> {
    return createProvider(this.#storage.open(this.#start));
  }
}

/** Starts building a native filesystem provider, on the Node modules `node` by default. */
export function createNativeFilesystemProvider(node: INodeModules): IFilesystemProviderBuilder {
  function asNative(
    configure?: (native: INativeFilesystemStorageOptions) => INativeFilesystemOptions,
  ): INativeFilesystemProviderBuilder;
  function asNative(
    configure: (native: INativeFilesystemStorageOptions) => IBrowserFilesystemOptions,
  ): INativeFilesystemProviderBuilder<BrowserEntryInfo>;
  function asNative(configure?: unknown): INativeFilesystemProviderBuilder<AnyInfo> {
    const options = new NativeFilesystemOptions(onDisk(node));
    if (configure !== undefined) configureWith("asNative", configure, options, NATIVE_EXAMPLE);
    return new NativeFilesystemProviderBuilder(options);
  }
  return { asNative };
}
