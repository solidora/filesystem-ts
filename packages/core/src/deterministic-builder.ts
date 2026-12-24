import { toOperationError } from "./errors.ts";
import {
  createFailureGuard,
  readDirectoryFailures,
  readFileFailures,
  readPathFailure,
  type EntryFailure,
  type FilesystemFailure,
  type IDeclaredFailure,
  type IDirectoryFailure,
  type IFileFailure,
} from "./failures.ts";
import { createProvider } from "./filesystem-provider.ts";
import {
  assertMayCreate,
  planInitialEntries,
  readInitialGroup,
  type IInitialDirectory,
  type IInitialEntries,
  type IInitialFile,
  type IInitialGroup,
  type InitialStep,
  type IPathRules,
  type IStartingDirectory,
} from "./initial-entries.ts";
import { MemoryFilesystem } from "./memory-filesystem.ts";
import { posixRules } from "./posix-path.ts";
import type { IAccessRights, IEntryPermissions, IFilesystemProvider } from "./types.ts";
import { assertObject, assertPath, configureWith } from "./validation.ts";

/** The clock that dates the changes, such as the `clock` of a `@solidora/time` provider. */
export interface ITimestampClock {
  /** Milliseconds since the Unix epoch. */
  timestampNow(): number;
}

/** A file the filesystem holds at first. */
export interface IArrangedInitialFile extends IInitialFile {
  /** Last content change, in milliseconds since the Unix epoch. Default: read from the clock. */
  readonly modifiedTimestamp?: number;
  /** Only what `getInfo` tells: use `failures` to refuse an operation. Default `0o644`'s. */
  readonly permissions?: IEntryPermissions;
  /** The operations that fail on this file. */
  readonly failures?: readonly IFileFailure[];
}

/** A directory the filesystem holds at first. */
export interface IArrangedInitialDirectory extends IInitialDirectory {
  /** Only what `getInfo` tells: use `failures` to refuse an operation. Default `0o755`'s. */
  readonly permissions?: IEntryPermissions;
  /** The operations that fail on this directory. */
  readonly failures?: readonly IDirectoryFailure[];
}

/** `asArranged()`'s options: what the filesystem holds at first, and how it behaves. */
export interface IArrangedFilesystemOptions {
  /**
   * Declares what `directory` holds at first, e.g. `withInitialEntriesFor("/home/ana",
   * (entries) => entries.withFile({ path: "hello.txt", content: "hello" }))`. A string is short for
   * `{ path }`. Calls add up. Without any, only the current directory and its ancestors exist.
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
   * directory. It exists at first, with its ancestors. The last call wins.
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
export interface IArrangedFilesystemProviderBuilder {
  /**
   * Builds a filesystem provider that starts from the declared entries: providers share nothing.
   * @throws {FilesystemError} If a starting directory is missing, and may not be created.
   * @throws {TypeError} If initial entries contradict each other, e.g. a path is declared twice.
   */
  create(): IFilesystemProvider;
}

/** Starts building a deterministic filesystem provider: pick the mode first. */
export interface IDeterministicFilesystemProviderBuilder {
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

interface IDirectorySettings {
  readonly permissions: IEntryPermissions | undefined;
  readonly failures: readonly EntryFailure[];
}

interface IFileSettings extends IDirectorySettings {
  readonly modifiedTimestamp: number | undefined;
}

type Group = IInitialGroup<IFileSettings, IDirectorySettings>;
type Step = InitialStep<IFileSettings, IDirectorySettings>;

function readRights(who: string, rights: unknown): IAccessRights {
  assertObject(`The permissions' ${who}`, rights);
  const { read, write, execute } = rights as Partial<IAccessRights>;
  return Object.freeze({
    read: read === true,
    write: write === true,
    execute: execute === true,
  });
}

function readPermissions(permissions: unknown): IEntryPermissions | undefined {
  if (permissions === undefined) return undefined;
  assertObject("An initial entry's permissions", permissions);
  const { owner, group, others } = permissions as Partial<IEntryPermissions>;
  return Object.freeze({
    owner: readRights("owner", owner),
    group: readRights("group", group),
    others: readRights("others", others),
  });
}

const readers = {
  file(file: Partial<IArrangedInitialFile>): IFileSettings {
    const { modifiedTimestamp } = file;
    if (modifiedTimestamp !== undefined && !Number.isInteger(modifiedTimestamp)) {
      throw new TypeError("An initial file's modifiedTimestamp must be whole milliseconds");
    }
    return {
      modifiedTimestamp,
      permissions: readPermissions(file.permissions),
      failures: readFileFailures(file.failures),
    };
  },
  directory: (directory: Partial<IArrangedInitialDirectory>): IDirectorySettings => ({
    permissions: readPermissions(directory.permissions),
    failures: readDirectoryFailures(directory.failures),
  }),
};

class ArrangedFilesystemOptions {
  readonly groups: Group[] = [];
  readonly failures: IDeclaredFailure[] = [];
  currentDirectory = "/";
  clock: ITimestampClock = { timestampNow: () => 0 };

  withInitialEntriesFor(directory: unknown, configure: unknown): this {
    this.groups.push(readInitialGroup(directory, configure, readers));
    return this;
  }

  withFailure(failure: unknown): this {
    this.failures.push(readPathFailure(failure));
    return this;
  }

  withCurrentDirectory(path: unknown): this {
    assertPath("withCurrentDirectory()'s path", path);
    if (!path.startsWith("/")) {
      throw new TypeError(`withCurrentDirectory()'s path must start with "/", not "${path}"`);
    }
    this.currentDirectory = path;
    return this;
  }

  withClock(clock: unknown): this {
    if (typeof (clock as Partial<ITimestampClock> | null)?.timestampNow !== "function") {
      throw new TypeError("withClock() takes a clock with timestampNow(), e.g. time.clock");
    }
    this.clock = clock as ITimestampClock;
    return this;
  }
}

/** Does what `step` says on `filesystem`. */
function applyStep(filesystem: MemoryFilesystem, step: Step, { dirname }: IPathRules): void {
  if (step.kind === "file") {
    filesystem.ensureDirectory(dirname(step.path));
    filesystem.addFile(step.path, step.content, step.settings);
  } else if (step.kind === "directory") {
    filesystem.ensureDirectory(step.path, step.settings);
  } else {
    if (!filesystem.has(step.path)) {
      assertMayCreate(step.whenMissing, filesystem.has(dirname(step.path)));
    }
    filesystem.ensureDirectory(step.path);
  }
}

class ArrangedFilesystemProviderBuilder implements IArrangedFilesystemProviderBuilder {
  readonly #groups: readonly Group[];
  readonly #failures: readonly IDeclaredFailure[];
  readonly #currentDirectory: string;
  readonly #clock: ITimestampClock;

  constructor({ groups, failures, currentDirectory, clock }: ArrangedFilesystemOptions) {
    this.#groups = [...groups];
    this.#failures = [...failures];
    this.#currentDirectory = currentDirectory;
    this.#clock = clock;
  }

  create(): IFilesystemProvider {
    const rules = posixRules(this.#currentDirectory);
    const steps = planInitialEntries(this.#groups, rules);
    // The initial entries are all from the same moment.
    const started = this.#clock.timestampNow();
    let now = (): number => started;
    const filesystem = new MemoryFilesystem(rules, () => now());
    filesystem.ensureDirectory(this.#currentDirectory);
    for (const step of steps) {
      try {
        applyStep(filesystem, step, rules);
      } catch (error) {
        throw toOperationError(error, "directory.create", step.path);
      }
    }
    now = () => this.#clock.timestampNow();

    const declared = steps.flatMap((step) =>
      step.kind === "start"
        ? []
        : step.settings.failures.map((failure) => ({ ...failure, path: step.path })),
    );
    return createProvider(
      filesystem,
      createFailureGuard([...declared, ...this.#failures], rules.resolve),
    );
  }
}

const ARRANGED_EXAMPLE = '(arrange) => arrange.withInitialEntriesFor("/data", entries)';

/** Starts building a deterministic filesystem provider: `asArranged()` keeps files in memory. */
export function createDeterministicFilesystemProvider(): IDeterministicFilesystemProviderBuilder {
  return {
    asArranged(configure) {
      const options = new ArrangedFilesystemOptions();
      if (configure !== undefined) {
        configureWith("asArranged", configure, options, ARRANGED_EXAMPLE);
      }
      return new ArrangedFilesystemProviderBuilder(options);
    },
  };
}
