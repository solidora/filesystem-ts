// The native provider, from the package's main entry. Browsers have no node:fs: there the entry
// must load, and only create() throw.
import { createFilesystemProvider } from "@solidora/filesystem";
import { check, checkSteps, checkThrows, scenario } from "./scenario.ts";

const runtime = globalThis as { Deno?: unknown; process?: { versions?: { node?: string } } };
const hasFilesystem = runtime.Deno !== undefined || runtime.process?.versions?.node !== undefined;

async function checkOnDisk(): Promise<void> {
  // The only directory Workers can write to.
  const root = `/tmp/solidora-smoke-${Date.now()}-${Math.random()}`;
  const filesystem = createFilesystemProvider()
    .asNative((native) =>
      native.withInitialEntriesFor(root, (entries) =>
        entries.withFile({ path: "start/hello.txt", content: "héllo" }),
      ),
    )
    .create();
  try {
    check((await filesystem.file.read(`${root}/start/hello.txt`)) === "héllo", "initial file");
    await checkSteps(filesystem, `${root}/work`);
  } finally {
    await filesystem.entry.remove(root, { recursive: true });
  }
}

export const done: Promise<void> = scenario({
  "every operation works, or create() says why not": async () => {
    if (hasFilesystem) await checkOnDisk();
    else checkThrows(() => createFilesystemProvider().asNative().create(), TypeError, "create()");
  },
});
