import type { FilesystemOperation } from "./types.ts";

/**
 * Why an operation failed. `"notAFile"` and `"notADirectory"` name what was expected, and
 * `"other"` stands for any system error without a reason of its own: see the error's `cause`.
 */
export type FilesystemErrorReason =
  | "notFound"
  | "alreadyExists"
  | "notAFile"
  | "notADirectory"
  | "notEmpty"
  | "permissionDenied"
  | "noSpace"
  | "other";

/** Every reason, in documentation order. */
export const errorReasons: readonly FilesystemErrorReason[] = Object.freeze([
  "notFound",
  "alreadyExists",
  "notAFile",
  "notADirectory",
  "notEmpty",
  "permissionDenied",
  "noSpace",
  "other",
]);

/** What a `FilesystemError` tells about the failed operation. */
export interface IFilesystemErrorDetails {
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
export class FilesystemError extends Error {
  /** Always `"FilesystemError"`. */
  override readonly name = "FilesystemError";
  /** Why the operation failed. */
  readonly reason: FilesystemErrorReason;
  /** The operation that failed, e.g. `"file.read"`. */
  readonly operation: FilesystemOperation;
  /** The path the operation was given; for `entry.move` and `entry.copy`, the source. */
  readonly path: string;

  /** Describes the failed operation; `cause` is the system's own error, if there is one. */
  constructor(details: IFilesystemErrorDetails) {
    const { reason, operation, path, to, detail, cause } = details;
    const call = [path, to].filter((given) => given !== undefined).map((given) => `"${given}"`);
    super(
      `${operation}(${call.join(", ")}) failed: ${reason}${detail === undefined ? "" : ` (${detail})`}`,
      cause === undefined ? undefined : { cause },
    );
    this.reason = reason;
    this.operation = operation;
    this.path = path;
  }
}

/** Why a filesystem refuses an operation, before the operation's name and path are added to it. */
export class EntryError extends Error {
  readonly reason: FilesystemErrorReason;
  readonly detail: string | undefined;

  constructor(reason: FilesystemErrorReason, detail?: string) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
  }
}

/** Carries an error that is not the filesystem's, such as one from a content's source, through it. */
export class ForeignError extends Error {
  readonly error: unknown;

  constructor(error: unknown) {
    super("An error from outside the filesystem");
    this.error = error;
  }
}

const reasonByCode: ReadonlyMap<unknown, FilesystemErrorReason> = new Map([
  ["ENOENT", "notFound"],
  ["EEXIST", "alreadyExists"],
  ["EISDIR", "notAFile"],
  ["ENOTDIR", "notADirectory"],
  ["ENOTEMPTY", "notEmpty"],
  ["EACCES", "permissionDenied"],
  ["EPERM", "permissionDenied"],
  ["EROFS", "permissionDenied"],
  ["ENOSPC", "noSpace"],
  ["EDQUOT", "noSpace"],
]);

/** The reasons of the browsers' errors, which have a name and no code. */
const reasonByName: ReadonlyMap<unknown, FilesystemErrorReason> = new Map([
  ["NotFoundError", "notFound"],
  ["InvalidModificationError", "notEmpty"],
  ["NotAllowedError", "permissionDenied"],
  ["SecurityError", "permissionDenied"],
  ["QuotaExceededError", "noSpace"],
]);

/** The name of `error`, e.g. `"NotFoundError"`. */
export const nameOf = (error: unknown): unknown => (error as { name?: unknown } | undefined)?.name;

/** The system error code of `error`, e.g. `"ENOENT"`: Deno 1 only has some in the message. */
export function codeOf(error: unknown): unknown {
  if (!(error instanceof Error)) return undefined;
  return (error as { code?: unknown }).code ?? /^E[A-Z]+(?=: )/.exec(error.message)?.[0];
}

/** The error to throw for `error`, which the operation met at `path`. */
export function toOperationError(
  error: unknown,
  operation: FilesystemOperation,
  path: string,
  to?: string,
): unknown {
  if (error instanceof ForeignError) return error.error;
  if (error instanceof EntryError) {
    return new FilesystemError({ reason: error.reason, detail: error.detail, operation, path, to });
  }
  const reason = reasonByCode.get(codeOf(error)) ?? reasonByName.get(nameOf(error)) ?? "other";
  return new FilesystemError({ reason, operation, path, to, cause: error });
}
