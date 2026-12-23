/**
 * The main entry for browsers and Workers, which may not have `node:fs`: loading it always works,
 * and `create()` throws where there is no filesystem.
 * @module
 */
import { loadNodeModules } from "./node-modules.ts";
import {
  createNativeFilesystemProvider,
  type IFilesystemProviderBuilder,
} from "./system-builder.ts";

/** Starts building a native filesystem provider: `asNative()` uses the system's filesystem. */
export function createFilesystemProvider(): IFilesystemProviderBuilder {
  return createNativeFilesystemProvider(loadNodeModules);
}

export * from "./common.ts";
export type * from "./native.ts";
