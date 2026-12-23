/** The Node modules the native filesystem runs on. */
export interface INodeModules {
  readonly fs: typeof import("node:fs");
  readonly path: typeof import("node:path");
}

type GetBuiltinModule = (id: string) => unknown;

/**
 * Loads the Node modules where they can't be imported: a static import of `node:fs` would keep
 * browsers from loading the module at all.
 * @throws {TypeError} If the runtime has no `node:fs`, as browsers.
 */
export function loadNodeModules(): INodeModules {
  const { process } = globalThis as { process?: { getBuiltinModule?: GetBuiltinModule } };
  const fs = process?.getBuiltinModule?.("node:fs");
  const path = process?.getBuiltinModule?.("node:path");
  if (!fs || !path) {
    throw new TypeError(
      "The native filesystem needs node:fs, which this runtime doesn't have. @solidora/filesystem/deterministic works everywhere",
    );
  }
  return { fs, path } as INodeModules;
}
