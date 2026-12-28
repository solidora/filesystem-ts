// The native provider, from the package's main entry. Bundles for browsers and Workers get an empty
// node:fs: there the entry must load, and only create() throw, unless files are kept in memory or,
// in browsers, in their own storage.
import { browserStorage, createFilesystemProvider, inMemory } from "@solidora/filesystem";
import { check, checkSteps, checkThrows, scenario } from "./scenario.ts";

const { navigator } = globalThis as { navigator?: { userAgent?: string } };
const userAgent = navigator?.userAgent ?? "";
const isBrowser = userAgent.startsWith("Mozilla");
const hasFilesystem = !/^(Mozilla|Cloudflare-Workers)/.test(userAgent);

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

async function checkInBrowser(): Promise<void> {
  const open = () =>
    createFilesystemProvider()
      .asNative((native) => native.withStorage(browserStorage()))
      .create();
  const { directory, entry, file } = open();
  const root = `/solidora-smoke-${Date.now()}-${Math.random()}`;
  await checkSteps(open(), root, false);

  // What only a real browser can tell: the names and errors of its storage.
  await directory.create(root);
  await Promise.all(["a", "b", "c"].map((text) => file.write(`${root}/log`, text)));
  check((await file.read(`${root}/log`)).length === 3, "writes at once lose nothing");
  const opened = file.streamWrite(`${root}/log`);
  await opened.write("d");
  check((await directory.list(root)).length === 1, "no swap file");
  await opened.dispose();
  check((await open().file.read(`${root}/log`)).length === 4, "kept for the next provider");

  await file.write(`${root}/large`, "0123456789".repeat(10_000));
  let length = 0;
  for await (const text of file.streamRead(`${root}/large`)) {
    if (length === 0) await file.write(`${root}/large`, "end");
    length += text.length;
  }
  check(length === 100_003, `read a file that changes: got ${length}`);

  await directory.create(`${root}/empty`);
  await directory.create(`${root}/from/inner`, { withAncestors: true });
  await file.write(`${root}/from/inner/file`, "x");
  await entry.move(`${root}/from`, `${root}/empty`, { whenExists: "replace" });
  await entry.move(`${root}/large`, `${root}/log`, { whenExists: "replace" });
  check((await file.read(`${root}/empty/inner/file`)) === "x", "move a directory");
  check((await directory.list(root)).map(({ name }) => name).join() === "empty,log", "moved");
  await entry.remove(root, { withDescendants: true });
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
  "every operation works in the browser, or create() says why not": async () => {
    if (isBrowser) return checkInBrowser();
    const builder = createFilesystemProvider().asNative((native) =>
      native.withStorage(browserStorage()),
    );
    checkThrows(() => builder.create(), TypeError, "create()");
  },
});
