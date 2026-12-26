// The native provider, from the package's main entry. Bundles for browsers and Workers get an empty
// node:fs: there the entry must load, and only create() throw, unless files are kept in memory.
import { createFilesystemProvider, inMemory } from "@solidora/filesystem";
import { check, checkSteps, checkThrows, scenario } from "./scenario.ts";

const { navigator } = globalThis as { navigator?: { userAgent?: string } };
const hasFilesystem = !/^(Mozilla|Cloudflare-Workers)/.test(navigator?.userAgent ?? "");

async function checkOnDisk(): Promise<void> {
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
    await filesystem.entry.remove(root, { withDescendants: true });
  }
}

export const done: Promise<void> = scenario({
  "every operation works, or create() says why not": async () => {
    if (hasFilesystem) await checkOnDisk();
    else checkThrows(() => createFilesystemProvider().asNative().create(), TypeError, "create()");
  },
  "every operation works in memory": async () => {
    const filesystem = createFilesystemProvider()
      .asNative((native) =>
        native
          .withStorage(inMemory())
          .withInitialEntriesFor("start", (entries) =>
            entries.withFile({ path: "hello.txt", content: "héllo" }),
          ),
      )
      .create();
    check((await filesystem.file.read("/start/hello.txt")) === "héllo", "initial file");
    await checkSteps(filesystem, "/work");
  },
});
