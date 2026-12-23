/**
 * Deterministic filesystem providers: arranged, an in-memory filesystem holding the files and
 * directories you declare, whose operations can be made to fail.
 * @module
 */
export { createDeterministicFilesystemProvider as createFilesystemProvider } from "./deterministic-builder.ts";
export * from "./common.ts";
export type {
  IArrangedFilesystemOptions,
  IArrangedFilesystemProviderBuilder,
  IArrangedInitialDirectory,
  IArrangedInitialFile,
  IDeterministicFilesystemProviderBuilder,
  ITimestampClock,
} from "./deterministic-builder.ts";
export type {
  FilesystemFailure,
  IDirectoryFailure,
  IFailureBase,
  IFileFailure,
  IPathFailure,
  ITwoPathFailure,
} from "./failures.ts";
