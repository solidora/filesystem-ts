/** The Node modules the native filesystem runs on. */
export interface INodeModules {
  readonly fs: typeof import("node:fs");
  readonly path: typeof import("node:path");
}

/**
 * Checks `modules` are the real ones: the `browser` field of the package makes bundlers replace
 * them by empty ones for browsers.
 * @throws {TypeError} If they are empty.
 */
export function assertNodeModules({ fs }: INodeModules): void {
  if (fs.promises === undefined) {
    throw new TypeError(
      "The disk needs node:fs, which this runtime doesn't have. withStorage(inMemory()) works everywhere",
    );
  }
}
