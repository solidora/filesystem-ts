import { EntryError, errorReasons, type FilesystemErrorReason } from "./errors.ts";
import type { OperationGuard } from "./filesystem-provider.ts";
import type { FilesystemOperation } from "./types.ts";
import { assertObject, assertOneOf, assertPath } from "./validation.ts";

type EntryOperation = Extract<FilesystemOperation, `entry.${string}`>;
type TwoPathOperation = "entry.move" | "entry.copy";

/** What every declared failure says. */
export interface IFailureBase {
  /** The reason of the `FilesystemError` the operation throws. */
  readonly reason: FilesystemErrorReason;
  /** How many matching calls fail before the operation works again. Default: every call. */
  readonly times?: number;
  /**
   * How many matching calls work before the first one that fails, e.g. for a disk that becomes full
   * after a few writes. Default: none.
   */
  readonly after?: number;
}

/** Fails an operation on the file it is declared with, even once the file is removed. */
export interface IFileFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: Extract<FilesystemOperation, `file.${string}`> | EntryOperation;
}

/** Fails an operation on the directory it is declared with, not on what the directory holds. */
export interface IDirectoryFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: Extract<FilesystemOperation, `directory.${string}`> | EntryOperation;
}

/** Fails an operation that takes one path. */
export interface IPathFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: Exclude<FilesystemOperation, TwoPathOperation>;
  /** Where it fails. Default: everywhere. */
  readonly path?: string;
}

/** Fails an operation that goes from one path to another. */
export interface ITwoPathFailure extends IFailureBase {
  /** The operation that fails. */
  readonly operation: TwoPathOperation;
  /** The source it fails from. Default: everywhere. */
  readonly from?: string;
}

/** A failure `withFailure()` declares. */
export type FilesystemFailure = IPathFailure | ITwoPathFailure;

/** A declared failure; `path` is `undefined` when it applies everywhere. */
export interface IDeclaredFailure {
  readonly operation: FilesystemOperation;
  readonly path: string | undefined;
  readonly reason: FilesystemErrorReason;
  readonly times: number;
  readonly after: number;
}

/** A failure declared with an entry, whose path is not known yet. */
export type EntryFailure = Omit<IDeclaredFailure, "path">;

type FailuresReader = (failures?: unknown) => readonly EntryFailure[];

const FILE_OPERATIONS = ["file.read", "file.streamRead", "file.write", "file.streamWrite"] as const;
const DIRECTORY_OPERATIONS = [
  "directory.create",
  "directory.list",
  "directory.streamList",
] as const;
const ENTRY_OPERATIONS = ["entry.getInfo", "entry.move", "entry.copy", "entry.remove"] as const;

/** @throws {TypeError} If `value` is not an integer of at least `lowest`. */
function assertCount(what: string, value: number, lowest: 0 | 1): void {
  if (!Number.isInteger(value) || value < lowest) {
    const expected = lowest === 1 ? "a positive integer" : "0 or a positive integer";
    throw new TypeError(`${what} must be ${expected}, not ${String(value)}`);
  }
}

function readFailure<T extends FilesystemOperation>(
  what: string,
  failure: unknown,
  operations: readonly T[],
): EntryFailure {
  assertObject(what, failure);
  const { operation, reason, times = Infinity, after = 0 } = failure as Partial<FilesystemFailure>;
  assertOneOf(`${what}'s operation`, operation, operations);
  assertOneOf(`${what}'s reason`, reason, errorReasons);
  if (times !== Infinity) assertCount(`${what}'s times`, times, 1);
  assertCount(`${what}'s after`, after, 0);
  return { operation, reason, times, after };
}

const readFailures =
  (what: string, operations: readonly FilesystemOperation[]): FailuresReader =>
  (failures = []) => {
    if (!Array.isArray(failures)) throw new TypeError(`${what}'s failures must be an array`);
    return failures.map((failure) => readFailure(`${what}'s failure`, failure, operations));
  };

/** Reads the `failures` of an initial file. */
export const readFileFailures: FailuresReader = readFailures("An initial file", [
  ...FILE_OPERATIONS,
  ...ENTRY_OPERATIONS,
]);

/** Reads the `failures` of an initial directory. */
export const readDirectoryFailures: FailuresReader = readFailures("An initial directory", [
  ...DIRECTORY_OPERATIONS,
  ...ENTRY_OPERATIONS,
]);

/** Reads the argument of `withFailure()`. */
export function readPathFailure(failure: unknown): IDeclaredFailure {
  const what = "withFailure()'s failure";
  const read = readFailure(what, failure, [
    ...FILE_OPERATIONS,
    ...DIRECTORY_OPERATIONS,
    ...ENTRY_OPERATIONS,
  ]);
  const given = failure as { path?: unknown; from?: unknown };
  const takesTwo = read.operation === "entry.move" || read.operation === "entry.copy";
  const [name, other] = takesTwo ? (["from", "path"] as const) : (["path", "from"] as const);
  if (given[other] !== undefined) {
    throw new TypeError(`A failure of ${read.operation} takes "${name}", not "${other}"`);
  }
  const path = given[name];
  if (path !== undefined) assertPath(`${what}'s ${name}`, path);
  return { ...read, path };
}

/** Tells whether a failure left applies to a call at `at`, which counts among those to let work. */
function isDue(failure: { times: number; after: number }, path: string, at: string): boolean {
  if (path !== at || failure.times === 0) return false;
  if (failure.after === 0) return true;
  failure.after -= 1;
  return false;
}

/** Throws the declared failures, one for a path before one for everywhere. */
export function createFailureGuard(
  failures: readonly IDeclaredFailure[],
  resolve: (path: string) => string,
): OperationGuard {
  const left = failures.map(({ path, ...failure }) => ({
    ...failure,
    path: path === undefined ? undefined : resolve(path),
  }));
  return (operation, path) => {
    const at = resolve(path);
    const due = left.filter(
      (failure) => failure.operation === operation && isDue(failure, failure.path ?? at, at),
    );
    const failure = due.find((candidate) => candidate.path === at) ?? due[0];
    if (failure === undefined) return;
    failure.times -= 1;
    throw new EntryError(failure.reason, "a declared failure");
  };
}
