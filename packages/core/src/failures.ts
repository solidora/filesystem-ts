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
}

/** A failure declared with an entry, whose path is not known yet. */
export type EntryFailure = Omit<IDeclaredFailure, "path">;

type FailuresReader = (failures?: unknown) => readonly EntryFailure[];

const FILE_OPERATIONS = ["file.read", "file.stream", "file.write"] as const;
const DIRECTORY_OPERATIONS = ["directory.create", "directory.list", "directory.stream"] as const;
const ENTRY_OPERATIONS = ["entry.getInfo", "entry.move", "entry.copy", "entry.remove"] as const;

function readFailure<T extends FilesystemOperation>(
  what: string,
  failure: unknown,
  operations: readonly T[],
): EntryFailure {
  assertObject(what, failure);
  const { operation, reason, times = Infinity } = failure as Partial<FilesystemFailure>;
  assertOneOf(`${what}'s operation`, operation, operations);
  assertOneOf(`${what}'s reason`, reason, errorReasons);
  if (times !== Infinity && !(Number.isInteger(times) && times > 0)) {
    throw new TypeError(`${what}'s times must be a positive integer, not ${String(times)}`);
  }
  return { operation, reason, times };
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
    const matching = left.filter((failure) => failure.operation === operation && failure.times > 0);
    const failure =
      matching.find((candidate) => candidate.path === at) ??
      matching.find((candidate) => candidate.path === undefined);
    if (failure === undefined) return;
    failure.times -= 1;
    throw new EntryError(failure.reason, "a declared failure");
  };
}
