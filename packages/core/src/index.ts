/**
 * Native filesystem providers: files and directories of the system, through `node:fs`, with
 * `createFilesystemProvider().asNative()`.
 * @module
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  createNativeFilesystemProvider,
  type IFilesystemProviderBuilder,
} from "./system-builder.ts";

/** Starts building a native filesystem provider: `asNative()` uses the system's filesystem. */
export function createFilesystemProvider(): IFilesystemProviderBuilder {
  return createNativeFilesystemProvider(() => ({ fs, path }));
}

export * from "./common.ts";
export type * from "./native.ts";
