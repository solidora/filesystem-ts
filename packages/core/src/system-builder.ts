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
import type { IFilesystemProvider } from "./types.ts";
import { assertObject, assertOneOf, configureWith } from "./validation.ts";

/** What to do with each kind of initial entry that is already on the disk. */
export interface IExistingEntriesBehavior {
  /** For files. Default `"throw"`. */
  readonly file?: ExistingFileBehavior;
  /** For directories. Default `"throw"`. */
  readonly directory?: ExistingDirectoryBehavior;
}

/** A file to write to the disk. */
export interface INativeInitialFile extends IInitialFile {
  /** What to do when this file exists. Default: what `withExistingEntries()` says. */
  readonly whenExists?: ExistingFileBehavior;
}

/** A directory to create on the disk. */
export interface INativeInitialDirectory extends IInitialDirectory {
  /** What to do when this directory exists. Default: what `withExistingEntries()` says. */
  readonly whenExists?: ExistingDirectoryBehavior;
}

/** `asNative()`'s options. */
export interface INativeFilesystemOptions {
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
export interface INativeFilesystemProviderBuilder {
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
export interface IFilesystemProviderBuilder {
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

class NativeFilesystemOptions {
  readonly groups: IInitialGroup<FileSettings, DirectorySettings>[] = [];
  existing: IExistingDefaults = { file: "throw", directory: "throw" };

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

class NativeFilesystemProviderBuilder implements INativeFilesystemProviderBuilder {
  readonly #node: INodeModules;
  readonly #groups: readonly IInitialGroup<FileSettings, DirectorySettings>[];
  readonly #existing: IExistingDefaults;

  constructor(node: INodeModules, { groups, existing }: NativeFilesystemOptions) {
    this.#node = node;
    this.#groups = [...groups];
    this.#existing = existing;
  }

  create(): IFilesystemProvider {
    const node = this.#node;
    assertNodeModules(node);
    new InitialEntriesWriter(node, this.#existing).write(
      planInitialEntries(this.#groups, node.path),
    );
    return createProvider(new NativeFilesystem(node));
  }
}

/** Starts building a native filesystem provider on the Node modules `node`. */
export function createNativeFilesystemProvider(node: INodeModules): IFilesystemProviderBuilder {
  return {
    asNative(configure) {
      const options = new NativeFilesystemOptions();
      if (configure !== undefined) {
        configureWith("asNative", configure, options, NATIVE_EXAMPLE);
      }
      return new NativeFilesystemProviderBuilder(node, options);
    },
  };
}
