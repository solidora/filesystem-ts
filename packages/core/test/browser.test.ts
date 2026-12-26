import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  browserStorage,
  createFilesystemProvider,
  type BrowserEntryInfo,
  type FilesystemErrorReason,
  type IFilesystemProvider,
} from "../src/index.ts";
import { startBrowser, type IFakeBrowser } from "./fake-browser.ts";
import { collect, errorOf, expectFailure, piecesOf } from "./helpers.ts";

const inBrowser = (): IFilesystemProvider<BrowserEntryInfo> =>
  createFilesystemProvider()
    .asNative((native) => native.withStorage(browserStorage()))
    .create();

describe("in the browser", () => {
  let browser: IFakeBrowser;
  let filesystem: IFilesystemProvider<BrowserEntryInfo>;

  beforeEach(() => {
    browser = startBrowser();
    filesystem = inBrowser();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("keeps files from one provider to the next, from / as the current directory", async () => {
    await filesystem.file.write("draft.txt", "here");
    expect(await inBrowser().file.read("/draft.txt")).toBe("here");
  });

  test("tells what the browser knows about an entry, and nothing more", async () => {
    const { directory, entry, file } = filesystem;
    const before = Date.now();
    await file.write("/a", "héllo");
    const { modifiedTimestamp, ...info } = await entry.getInfo("/a");
    expect(info).toEqual({ kind: "file", size: 6, permissions: undefined });
    expect(modifiedTimestamp).toBeGreaterThanOrEqual(before);
    expect(modifiedTimestamp).toBeLessThanOrEqual(Date.now());

    await directory.create("/b");
    for (const path of ["/b", "/"]) {
      const found = await entry.getInfo(path);
      expect(found).toEqual({
        kind: "directory",
        modifiedTimestamp: undefined,
        permissions: undefined,
      });
      expect(Object.isFrozen(found)).toBe(true);
    }
  });

  test("loses nothing when several providers write to a file at once", async () => {
    const other = inBrowser();
    await Promise.all([
      filesystem.file.write("/log", piecesOf("a", "b")),
      other.file.write("log", "c"),
      filesystem.file.write("/log", "d"),
    ]);
    expect(await filesystem.file.read("/log")).toBe("abcd");
  });

  test("lets only one of several calls create an entry", async () => {
    const creations = [
      () => filesystem.directory.create("/a"),
      () => filesystem.file.write("/b", "", { whenExists: "throw" }),
      () => filesystem.file.streamWrite("/c", { whenExists: "throw" }).dispose(),
    ];
    for (const create of creations) {
      const outcomes = await Promise.allSettled([create(), create(), create()]);
      expect(outcomes.map(({ status }) => status).toSorted()).toEqual([
        "fulfilled",
        "rejected",
        "rejected",
      ]);
    }
  });

  test("can write to a file already kept open", async () => {
    const { file } = filesystem;
    const opened = file.streamWrite("/a");
    await opened.write("opened");
    await file.write("/a", "meanwhile");
    expect(await file.read("/a")).toBe("meanwhile");
    await opened.dispose();
    expect(await file.read("/a")).toBe("opened");
  });

  test("hides the copies Chrome writes to", async () => {
    const { directory, entry, file } = filesystem;
    await directory.create("/a");
    const opened = file.streamWrite("/a/file");
    await opened.write("x");
    expect(await directory.list("/a")).toEqual([{ name: "file", kind: "file" }]);
    await entry.copy("/a", "/b", { withDescendants: true });
    await opened.dispose();
    await entry.remove("/b/file");
    await entry.remove("/b");
  });

  describe("reading a file that changes", () => {
    test("starts again", async () => {
      const { file } = filesystem;
      await file.write("/a", "old");
      let changing: Promise<void> | undefined;
      const read = file.read("/a");
      browser.onRead = () => {
        changing ??= file.write("/a", " and new");
      };
      await read;
      await changing;
      expect(await file.read("/a")).toBe("old and new");
    });

    test("goes on from where it was", async () => {
      const { file } = filesystem;
      const large = "0123456789".repeat(10_000);
      await file.write("/a", large);
      const seen: string[] = [];
      for await (const text of file.streamRead("/a")) {
        if (seen.length === 0) await file.write("/a", "end");
        seen.push(text);
      }
      expect(seen.join("")).toBe(`${large}end`);
    });

    test("gives up when it never stops changing", async () => {
      const { file } = filesystem;
      await file.write("/a", "x");
      const onRead = vi.fn<() => void>(() => {
        throw new DOMException("changed", "AbortError");
      });
      browser.onRead = onRead;
      const { cause } = await expectFailure(() => file.read("/a"), "other", "file.read");
      expect(cause).toMatchObject({ name: "AbortError" });
      expect(onRead).toHaveBeenCalledTimes(5);
    });

    test("stops once its signal is aborted", async () => {
      const controller = new AbortController();
      await filesystem.file.write("/a", "x");
      browser.onRead = () => controller.abort("stop");
      const { signal } = controller;
      expect(await errorOf(() => filesystem.file.read("/a", { signal }))).toBe("stop");
    });
  });

  describe("a full storage", () => {
    test("fails a write, whose file can still be closed", async () => {
      const { file } = filesystem;
      await file.write("/a", "old");
      browser.quota = 3;
      const { cause } = await expectFailure(
        () => file.write("/a", "too long"),
        "noSpace",
        "file.write",
      );
      expect(cause).toMatchObject({ name: "QuotaExceededError" });
      const opened = file.streamWrite("/a");
      await expectFailure(() => opened.write("too long"), "noSpace", "file.streamWrite");
      await opened.dispose();
      expect(await file.read("/a")).toBe("old");
    });

    test("fails a copy, leaving no empty file", async () => {
      const { directory, entry, file } = filesystem;
      await file.write("/a", "content");
      await file.write("/b", "old");
      browser.quota = 3;
      await expectFailure(() => entry.copy("/a", "/c"), "noSpace", "entry.copy");
      await expectFailure(
        () => entry.copy("/a", "/b", { whenExists: "replace" }),
        "noSpace",
        "entry.copy",
      );
      expect(await directory.list("/")).toHaveLength(2);
      expect(await file.read("/b")).toBe("old");
    });
  });

  test.each(["none", "files", "all"] as const)(
    "moves entries when it can move %s",
    async (movable) => {
      browser.movable = movable;
      const { directory, entry, file } = filesystem;
      await directory.create("/a/b", { withAncestors: true });
      await file.write("/a/b/c", "x");
      await entry.move("/a", "/moved");
      await entry.move("/moved/b/c", "/file");
      expect(await directory.list("/")).toEqual([
        { name: "file", kind: "file" },
        { name: "moved", kind: "directory" },
      ]);
      expect(await directory.list("/moved/b")).toEqual([]);
      expect(await file.read("/file")).toBe("x");
    },
  );

  test("stops a move by copy once its signal is aborted, keeping the original", async () => {
    const { directory, entry, file } = filesystem;
    await directory.create("/a");
    await file.write("/a/one", "1");
    await file.write("/a/two", "2");
    let looks = 0;
    const signal = {
      reason: "stop",
      throwIfAborted: () => {},
      get aborted() {
        return ++looks > 2;
      },
    };
    Object.setPrototypeOf(signal, AbortSignal.prototype);
    const move = (): Promise<void> =>
      entry.move("/a", "/b", { signal: signal as unknown as AbortSignal });
    expect(await errorOf(move)).toBe("stop");
    expect(await directory.list("/a")).toHaveLength(2);
    expect(await directory.list("/b")).toHaveLength(1);
  });

  test("never moves, copies over, or removes the root", async () => {
    const { directory, entry } = filesystem;
    await directory.create("/a");
    const options = { withDescendants: true, whenExists: "replace" } as const;
    const calls = [
      [() => entry.move("/", "/b"), "entry.move"],
      [() => entry.move("/a", "/", options), "entry.move"],
      [() => entry.copy("/", "/b", options), "entry.copy"],
      [() => entry.copy("/a", "/", options), "entry.copy"],
      [() => entry.remove("/", options), "entry.remove"],
    ] as const;
    for (const [call, operation] of calls) await expectFailure(call, "other", operation);
    await directory.create("/", { whenExists: "keep" });
    expect(await directory.list("/")).toHaveLength(1);
  });

  test.each([
    ["NotAllowedError", "permissionDenied"],
    ["SecurityError", "permissionDenied"],
    ["UnknownError", "other"],
  ] as [string, FilesystemErrorReason][])("%s is %s", async (name, reason) => {
    const cause = new DOMException("no", name);
    browser.getDirectory = () => Promise.reject(cause);
    const error = await expectFailure(() => filesystem.file.read("/a"), reason, "file.read");
    expect(error.cause).toBe(cause);
  });

  test("takes no initial entries, even without types", async () => {
    const withEntries = createFilesystemProvider().asNative((native) =>
      (native.withStorage(browserStorage()) as unknown as typeof native).withInitialEntriesFor(
        "/",
        (entries) => entries,
      ),
    );
    const error = await errorOf(() => withEntries.create());
    expect(error).toEqual(new TypeError("browserStorage() takes no initial entries"));
  });

  test.each([
    ["no navigator", { navigator: undefined }],
    ["an insecure page", { navigator: {} }],
    ["an old storage", { navigator: { storage: {} } }],
    ["no file handles", { FileSystemFileHandle: undefined }],
    ["an old Safari", { FileSystemFileHandle: { prototype: {} } }],
  ])("create() throws a TypeError with %s", async (_case, globals) => {
    for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
    const error = await errorOf(inBrowser);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toContain("browserStorage() needs the private file system");
  });

  test("streams the items of a directory", async () => {
    await filesystem.file.write("/a", "");
    const items = filesystem.directory.streamList("/");
    expect(await collect(items)).toEqual([{ name: "a", kind: "file" }]);
  });
});
