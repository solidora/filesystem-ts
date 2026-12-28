import { existsSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { createFilesystemProvider, inMemory, type IInitialEntries } from "../src/index.ts";
import type { INodeModules } from "../src/node-modules.ts";
import { createNativeFilesystemProvider } from "../src/native-builder.ts";
import { errorOf, expectFailure } from "./helpers.ts";

const hello = (entries: IInitialEntries): IInitialEntries =>
  entries.withFile({ path: "hello.txt", content: "hello" });

describe("in memory", () => {
  test("starts empty, from / as the current directory", async () => {
    const { directory, file } = createFilesystemProvider()
      .asNative((native) => native.withStorage(inMemory()))
      .create();
    expect(await directory.list("/")).toEqual([]);
    await file.write("solidora-relative.txt", "here");
    expect(await file.read("/solidora-relative.txt")).toBe("here");
    expect(existsSync("solidora-relative.txt")).toBe(false);
  });

  test("starts each provider from the initial entries, even with one storage", async () => {
    const storage = inMemory();
    const builder = createFilesystemProvider().asNative((native) =>
      native.withStorage(storage).withInitialEntriesFor("data", hello),
    );
    const [first, second] = [builder.create(), builder.create()];
    await first.file.write("/data/hello.txt", " you");
    expect(await first.file.read("/data/hello.txt")).toBe("hello you");
    expect(await second.file.read("/data/hello.txt")).toBe("hello");
  });

  test("dates changes with the system's clock", async () => {
    const before = Date.now();
    const { entry, file } = createFilesystemProvider()
      .asNative((native) => native.withStorage(inMemory()).withInitialEntriesFor("/", hello))
      .create();
    const started = (await entry.getInfo("/hello.txt")).modifiedTimestamp;
    await file.write("/later.txt", "");
    const written = (await entry.getInfo("/later.txt")).modifiedTimestamp;
    // Read once: a second reading may already be a millisecond later.
    const dates = [before, started, written, Date.now()];
    expect(dates).toEqual(dates.toSorted((a, b) => a - b));
  });

  test("never finds an initial entry that exists already", async () => {
    const { file } = createFilesystemProvider()
      .asNative((native) =>
        native
          .withStorage(inMemory())
          .withExistingEntries("throw")
          .withInitialEntriesFor("/data", (entries) =>
            entries.withFile({ path: "hello.txt", content: "hello", whenExists: "keep" }),
          ),
      )
      .create();
    expect(await file.read("/data/hello.txt")).toBe("hello");
  });

  test("creates a starting directory as whenMissing says", async () => {
    const builder = createFilesystemProvider().asNative((native) =>
      native
        .withStorage(inMemory())
        .withInitialEntriesFor({ path: "/data", whenMissing: "throw" }, hello),
    );
    await expectFailure(() => builder.create(), "notFound", "directory.create");
  });

  test("works where bundlers left node:fs empty, as in browsers", async () => {
    const node = { fs: {}, path: {} } as unknown as INodeModules;
    const { file } = createNativeFilesystemProvider(node)
      .asNative((native) => native.withStorage(inMemory()).withInitialEntriesFor("/", hello))
      .create();
    expect(await file.read("hello.txt")).toBe("hello");
  });

  test.each([undefined, null, "memory", {}, inMemory])("%s is not a storage", async (storage) => {
    const error = await errorOf(() =>
      createFilesystemProvider().asNative((native) => native.withStorage(storage as never)),
    );
    expect(error).toEqual(new TypeError("withStorage() takes a storage, e.g. inMemory()"));
  });
});
