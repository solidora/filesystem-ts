/** What both entry points export. */
export { FilesystemError } from "./errors.ts";
export type { FilesystemErrorReason, IFilesystemErrorDetails } from "./errors.ts";
export type {
  IInitialDirectory,
  IInitialEntries,
  IInitialFile,
  IStartingDirectory,
  MissingDirectoryBehavior,
} from "./initial-entries.ts";
export type * from "./types.ts";
