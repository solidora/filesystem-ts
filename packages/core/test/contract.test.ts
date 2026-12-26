import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { createFilesystemProvider as createDeterministicProvider } from "../src/deterministic.ts";
import {
  browserStorage,
  createFilesystemProvider,
  inMemory,
  type BrowserEntryInfo,
  type EntryInfo,
  type FilesystemErrorReason,
  type IFilesystemProvider,
  type IInitialEntries,
} from "../src/index.ts";
import { startBrowser } from "./fake-browser.ts";
import { collect, errorOf, expectFailure, piecesOf } from "./helpers.ts";

type Declare = (entries: IInitialEntries) => IInitialEntries;

type AnyProvider = IFilesystemProvider<EntryInfo | BrowserEntryInfo>;

interface IMode {
  readonly root: () => string;
  readonly start: (root: string, entries: Declare) => AnyProvider | Promise<AnyProvider>;
  readonly end: (root: string) => void;
  /** Whether what is written to an open file only shows once it is closed. */
  readonly showsAtClose?: boolean;
  /** Whether the mode has no initial entries of its own, nor permissions. */
  readonly bare?: boolean;
}

/** Copies the directory `path` of `source`, with all it holds, to `target`. */
async function copyTree(source: AnyProvider, target: AnyProvider, path: string): Promise<void> {
  await target.directory.create(path, { withAncestors: true, whenExists: "keep" });
  for (const { name, kind } of await source.directory.list(path)) {
    const inner = `${path}/${name}`;
    if (kind === "directory") await copyTree(source, target, inner);
    else await target.file.write(inner, await source.file.read(inner, { as: "bytes" }));
  }
}

// They all promise the same behavior: every test here runs on the disk, in memory and in a browser.
const modes: Record<string, IMode> = {
  native: {
    root: () => mkdtempSync(join(tmpdir(), "solidora-filesystem-")),
    start: (root, entries) =>
      createFilesystemProvider()
        .asNative((native) => native.withInitialEntriesFor(root, entries))
        .create(),
    end: (root) => rmSync(root, { recursive: true }),
  },
  "native in memory": {
    root: () => "/work",
    start: (root, entries) =>
      createFilesystemProvider()
        .asNative((native) => native.withStorage(inMemory()).withInitialEntriesFor(root, entries))
        .create(),
    end: () => {},
  },
  "native in the browser": {
    root: () => "/work",
    start: async (root, entries) => {
      startBrowser();
      const filesystem = createFilesystemProvider()
        .asNative((native) => native.withStorage(browserStorage()))
        .create();
      const declared = createFilesystemProvider()
        .asNative((native) => native.withStorage(inMemory()).withInitialEntriesFor(root, entries))
        .create();
      await copyTree(declared, filesystem, root);
      return filesystem;
    },
    end: () => {
      vi.unstubAllGlobals();
    },
    showsAtClose: true,
    bare: true,
  },
  arranged: {
    root: () => "/work",
    start: (root, entries) =>
      createDeterministicProvider()
        .asArranged((arrange) => arrange.withInitialEntriesFor(root, entries))
        .create(),
    end: () => {},
  },
};

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

describe.each(Object.entries(modes))("%s mode", (_name, mode) => {
  let root: string;
  let filesystem: AnyProvider;
  const at = (path: string): string => `${root}/${path}`;

  beforeEach(async () => {
    root = mode.root();
    filesystem = await mode.start(root, (entries) =>
      entries
        .withFile({ path: "hello.txt", content: "héllo" })
        .withDirectory({ path: "empty" })
        .withDirectory({ path: "pictures" }, (inner) =>
          inner
            .withFile({ path: "cat.bin", content: bytes(1, 2, 3) })
            .withFile({ path: "2024/dog.bin", content: bytes(4) }),
        ),
    );
  });
  afterEach(() => mode.end(root));

  const names = async (path: string): Promise<string[]> =>
    (await filesystem.directory.list(at(path))).map(({ name }) => name);

  describe("file.read", () => {
    test("returns text by default, or bytes", async () => {
      expect(await filesystem.file.read(at("hello.txt"))).toBe("héllo");
      expect(await filesystem.file.read(at("hello.txt"), { as: "text" })).toBe("héllo");
      const read = await filesystem.file.read(at("pictures/cat.bin"), { as: "bytes" });
      expect(read).toEqual(bytes(1, 2, 3));
      expect(Object.getPrototypeOf(read)).toBe(Uint8Array.prototype);
    });

    test("decodes invalid UTF-8 as U+FFFD, and keeps a byte order mark", async () => {
      await filesystem.file.write(at("odd.txt"), bytes(0xef, 0xbb, 0xbf, 0x61, 0xff));
      expect(await filesystem.file.read(at("odd.txt"))).toBe("\ufeffa\ufffd");
    });

    test("returns bytes of its own", async () => {
      const read = await filesystem.file.read(at("pictures/cat.bin"), { as: "bytes" });
      read[0] = 9;
      expect(await filesystem.file.read(at("pictures/cat.bin"), { as: "bytes" })).toEqual(
        bytes(1, 2, 3),
      );
    });

    test("fails on what is not a file", async () => {
      const error = await expectFailure(
        () => filesystem.file.read(at("missing")),
        "notFound",
        "file.read",
      );
      expect(error.path).toBe(at("missing"));
      expect(error.message).toContain(`file.read("${at("missing")}") failed: notFound`);
      await expectFailure(() => filesystem.file.read(at("empty")), "notAFile", "file.read");
      await expectFailure(
        () => filesystem.file.read(at("hello.txt/inside")),
        "notADirectory",
        "file.read",
      );
    });
  });

  describe("file.streamRead", () => {
    test("gives a large file in pieces, without cutting a character", async () => {
      const text = "aé".repeat(60_000);
      await filesystem.file.write(at("large.txt"), text);
      const pieces = await collect(filesystem.file.streamRead(at("large.txt")));
      expect(pieces.length).toBeGreaterThan(1);
      expect(pieces.join("")).toBe(text);

      const raw = await collect(filesystem.file.streamRead(at("large.txt"), { as: "bytes" }));
      expect(raw.length).toBeGreaterThan(1);
      expect(Buffer.concat(raw).toString()).toBe(text);
    });

    test("gives lines without their ends", async () => {
      await filesystem.file.write(at("lines.txt"), "one\r\ntwo\n\nlast");
      const lines = filesystem.file.streamRead(at("lines.txt"), { as: "lines" });
      expect(await collect(lines)).toEqual(["one", "two", "", "last"]);
      expect(await collect(lines)).toEqual(["one", "two", "", "last"]);

      await filesystem.file.write(at("ended.txt"), "one\ntwo\n");
      expect(await collect(filesystem.file.streamRead(at("ended.txt"), { as: "lines" }))).toEqual([
        "one",
        "two",
      ]);
    });

    test("gives nothing for an empty file, and U+FFFD for a character cut at the end", async () => {
      await filesystem.file.write(at("nothing"), "");
      expect(await collect(filesystem.file.streamRead(at("nothing")))).toEqual([]);
      expect(await collect(filesystem.file.streamRead(at("nothing"), { as: "lines" }))).toEqual([]);
      await filesystem.file.write(at("cut"), bytes(0xc3));
      expect(await collect(filesystem.file.streamRead(at("cut")))).toEqual(["\ufffd"]);
    });

    test("can be left early", async () => {
      await filesystem.file.write(at("lines.txt"), "one\ntwo\nthree");
      for await (const line of filesystem.file.streamRead(at("lines.txt"), { as: "lines" })) {
        expect(line).toBe("one");
        break;
      }
      await filesystem.entry.remove(at("lines.txt"));
    });

    test("fails when the loop starts", async () => {
      const missing = filesystem.file.streamRead(at("missing"));
      await expectFailure(() => collect(missing), "notFound", "file.streamRead");
      await expectFailure(
        () => collect(filesystem.file.streamRead(at("empty"))),
        "notAFile",
        "file.streamRead",
      );
    });
  });

  describe("file.write", () => {
    test("creates a file, then appends by default", async () => {
      await filesystem.file.write(at("new.txt"), "a");
      await filesystem.file.write(at("new.txt"), "b");
      await filesystem.file.write(at("new.txt"), bytes(0x63), { whenExists: "append" });
      expect(await filesystem.file.read(at("new.txt"))).toBe("abc");
    });

    test("replaces, or throws, when told to", async () => {
      await filesystem.file.write(at("hello.txt"), "x", { whenExists: "replace" });
      expect(await filesystem.file.read(at("hello.txt"))).toBe("x");
      await expectFailure(
        () => filesystem.file.write(at("hello.txt"), "y", { whenExists: "throw" }),
        "alreadyExists",
        "file.write",
      );
      expect(await filesystem.file.read(at("hello.txt"))).toBe("x");
      await filesystem.file.write(at("new.txt"), "z", { whenExists: "throw" });
      expect(await filesystem.file.read(at("new.txt"))).toBe("z");
    });

    test("writes pieces, such as another file's stream", async () => {
      await filesystem.file.write(
        at("pieces.txt"),
        piecesOf<string | Uint8Array>("é", bytes(0x62), ""),
      );
      await filesystem.file.write(at("pieces.txt"), piecesOf("c"));
      expect(await filesystem.file.read(at("pieces.txt"))).toBe("ébc");
      await filesystem.file.write(at("copy.txt"), filesystem.file.streamRead(at("pieces.txt")));
      expect(await filesystem.file.read(at("copy.txt"))).toBe("ébc");
    });

    test("throws the content's own error, keeping what was written", async () => {
      const failure = new Error("source failed");
      async function* failing(): AsyncGenerator<string> {
        yield "kept";
        throw failure;
      }
      const write = (): Promise<void> => filesystem.file.write(at("part.txt"), failing());
      expect(await errorOf(write)).toBe(failure);
      expect(await filesystem.file.read(at("part.txt"))).toBe("kept");
    });

    test("fails where a file can't be", async () => {
      const write = (path: string, whenExists: "append" | "replace" | "throw"): Promise<void> =>
        filesystem.file.write(at(path), "x", { whenExists });
      await expectFailure(() => write("no/file", "append"), "notFound", "file.write");
      await expectFailure(() => write("hello.txt/file", "append"), "notADirectory", "file.write");
      await expectFailure(() => write("empty", "append"), "notAFile", "file.write");
      await expectFailure(() => write("empty", "replace"), "notAFile", "file.write");
      await expectFailure(() => write("empty", "throw"), "alreadyExists", "file.write");
    });
  });

  describe("file.streamWrite", () => {
    test("keeps a file open for several writes, then closes it", async () => {
      {
        await using opened = filesystem.file.streamWrite(at("new.txt"));
        await opened.write("é");
        await opened.write(bytes(0x62));
        await opened.write(piecesOf<string | Uint8Array>("c", bytes(0x64)));
        const shown = await filesystem.file.read(at("new.txt"));
        expect(shown).toBe(mode.showsAtClose ? "" : "ébcd");
      }
      expect(await filesystem.file.read(at("new.txt"))).toBe("ébcd");
      const appended = filesystem.file.streamWrite(at("new.txt"));
      await appended.write("e");
      await appended.dispose();
      expect(await filesystem.file.read(at("new.txt"))).toBe("ébcde");
    });

    test("looks at an existing file once, when it opens it", async () => {
      const replacing = filesystem.file.streamWrite(at("hello.txt"), { whenExists: "replace" });
      expect(await filesystem.file.read(at("hello.txt"))).toBe("héllo");
      await replacing.write("a");
      await replacing.write("b");
      await replacing.dispose();
      expect(await filesystem.file.read(at("hello.txt"))).toBe("ab");

      const creating = filesystem.file.streamWrite(at("new.txt"), { whenExists: "throw" });
      await creating.write("a");
      await creating.write("b");
      await creating.dispose();
      expect(await filesystem.file.read(at("new.txt"))).toBe("ab");
    });

    test("creates, or empties, a file nothing is written to", async () => {
      await filesystem.file.streamWrite(at("new.txt")).dispose();
      expect(await filesystem.file.read(at("new.txt"))).toBe("");
      await filesystem.file.streamWrite(at("hello.txt")).dispose();
      expect(await filesystem.file.read(at("hello.txt"))).toBe("héllo");
      await filesystem.file.streamWrite(at("hello.txt"), { whenExists: "replace" }).dispose();
      expect(await filesystem.file.read(at("hello.txt"))).toBe("");
      await expectFailure(
        () => filesystem.file.streamWrite(at("no/file")).dispose(),
        "notFound",
        "file.streamWrite",
      );
    });

    test("writes in the order of the calls, and closes after them", async () => {
      const opened = filesystem.file.streamWrite(at("new.txt"));
      await Promise.all([
        opened.write(piecesOf("a", "b", "c")),
        opened.write("d"),
        opened.write(piecesOf("e")),
        opened.dispose(),
        opened.dispose(),
      ]);
      expect(await filesystem.file.read(at("new.txt"))).toBe("abcde");
      const error = await expectFailure(() => opened.write("f"), "other", "file.streamWrite");
      expect(error.message).toContain("it is already disposed");
      expect(await filesystem.file.read(at("new.txt"))).toBe("abcde");
    });

    test("fails where a file can't be, leaving nothing to close", async () => {
      const cases = [
        ["no/file", "append", "notFound"],
        ["empty", "replace", "notAFile"],
        ["hello.txt", "throw", "alreadyExists"],
      ] as const;
      for (const [path, whenExists, reason] of cases) {
        const opened = filesystem.file.streamWrite(at(path), { whenExists });
        await expectFailure(() => opened.write("x"), reason, "file.streamWrite");
        await opened.dispose();
      }
      expect(await names("")).toEqual(["empty", "hello.txt", "pictures"]);
    });

    test("goes on after a content that failed", async () => {
      const failure = new Error("source failed");
      async function* failing(): AsyncGenerator<string> {
        yield "a";
        throw failure;
      }
      const opened = filesystem.file.streamWrite(at("new.txt"));
      expect(await errorOf(() => opened.write(failing()))).toBe(failure);
      await opened.write("b");
      await opened.dispose();
      expect(await filesystem.file.read(at("new.txt"))).toBe("ab");
    });
  });

  describe("disposing of a stream", () => {
    test("ends what was started by hand, and refuses the rest", async () => {
      const { file, directory } = filesystem;
      await file.write(at("lines"), "one\ntwo\n");
      const streams = [
        [file.streamRead(at("lines"), { as: "lines" }), "one", "file.streamRead"],
        [file.streamRead(at("hello.txt")), "héllo", "file.streamRead"],
        [
          directory.streamList(at("empty/..")),
          expect.objectContaining({ name: expect.any(String) }),
          "directory.streamList",
        ],
      ] as const;
      for (const [stream, first, operation] of streams) {
        const pieces = stream[Symbol.asyncIterator]();
        expect((await pieces.next()).value).toEqual(first);
        await stream.dispose();
        await stream.dispose();
        expect(await pieces.next()).toEqual({ done: true, value: undefined });
        await expectFailure(() => collect<unknown>(stream), "other", operation);
      }
    });

    test("happens at the end of its scope, and changes nothing for a finished loop", async () => {
      let pieces: AsyncIterator<string>;
      {
        await using stream = filesystem.file.streamRead(at("hello.txt"));
        expect(await collect(stream)).toEqual(["héllo"]);
        expect(await collect(stream)).toEqual(["héllo"]);
        pieces = stream[Symbol.asyncIterator]();
      }
      expect(await pieces.next()).toEqual({ done: true, value: undefined });
    });
  });

  describe("directory.create", () => {
    test("creates a directory, with its ancestors when asked", async () => {
      await filesystem.directory.create(at("a"));
      await filesystem.directory.create(at("b/c/d"), { withAncestors: true });
      expect(await names("b/c")).toEqual(["d"]);
      expect(await names("a")).toEqual([]);
    });

    test("keeps an existing directory when asked, never a file", async () => {
      const keep = (path: string, withAncestors = false): Promise<void> =>
        filesystem.directory.create(at(path), { withAncestors, whenExists: "keep" });
      await Promise.all([keep("new"), keep("new"), keep("a/b", true), keep("a/b", true)]);
      await filesystem.file.write(at("new/file"), "");
      await keep("new");
      expect(await names("")).toEqual(["a", "empty", "hello.txt", "new", "pictures"]);
      expect(await names("new")).toEqual(["file"]);
      await expectFailure(() => keep("hello.txt"), "alreadyExists", "directory.create");
      await expectFailure(() => keep("missing/a"), "notFound", "directory.create");
    });

    test("fails where a directory can't be", async () => {
      const create = (path: string, withAncestors: boolean): Promise<void> =>
        filesystem.directory.create(at(path), { withAncestors });
      await expectFailure(() => create("a/b", false), "notFound", "directory.create");
      for (const withAncestors of [false, true]) {
        const fails = (path: string, reason: FilesystemErrorReason): Promise<unknown> =>
          expectFailure(() => create(path, withAncestors), reason, "directory.create");
        await fails("empty", "alreadyExists");
        await fails("hello.txt", "alreadyExists");
        await fails("hello.txt/a", "notADirectory");
        await fails("hello.txt/a/b", "notADirectory");
      }
    });
  });

  describe("directory.list and directory.streamList", () => {
    const expected = [
      { name: "empty", kind: "directory" },
      { name: "hello.txt", kind: "file" },
      { name: "pictures", kind: "directory" },
    ];

    test("give the direct content, list sorting it", async () => {
      expect(await filesystem.directory.list(root)).toEqual(expected);
      const items = await collect(filesystem.directory.streamList(root));
      expect(items).toHaveLength(3);
      expect(items).toEqual(expect.arrayContaining(expected));
    });

    test("fail on what is not a directory", async () => {
      const { directory } = filesystem;
      await expectFailure(() => directory.list(at("missing")), "notFound", "directory.list");
      await expectFailure(() => directory.list(at("hello.txt")), "notADirectory", "directory.list");
      await expectFailure(
        () => collect(directory.streamList(at("hello.txt"))),
        "notADirectory",
        "directory.streamList",
      );
    });
  });

  describe("entry.getInfo", () => {
    test.skipIf(mode.bare)("describes files and directories", async () => {
      const file = await filesystem.entry.getInfo(at("hello.txt"));
      expect(file).toMatchObject({ kind: "file", size: 6 });
      expect(Number.isInteger(file.modifiedTimestamp)).toBe(true);
      expect(file.permissions?.owner).toMatchObject({ read: true, write: true, execute: false });

      const directory = await filesystem.entry.getInfo(at("empty"));
      expect(directory).toMatchObject({ kind: "directory" });
      expect(directory).not.toHaveProperty("size");
      expect(directory.permissions?.owner).toEqual({ read: true, write: true, execute: true });
    });

    test("fails when there is nothing", async () => {
      const { entry } = filesystem;
      await expectFailure(() => entry.getInfo(at("missing")), "notFound", "entry.getInfo");
    });
  });

  describe("entry.move", () => {
    const move = (from: string, to: string, whenExists?: "throw" | "replace"): Promise<void> =>
      filesystem.entry.move(at(from), at(to), { whenExists });

    test("moves files and whole directories", async () => {
      await move("hello.txt", "empty/bye.txt");
      await move("pictures", "photos");
      expect(await names("")).toEqual(["empty", "photos"]);
      expect(await filesystem.file.read(at("empty/bye.txt"))).toBe("héllo");
      expect(await names("photos")).toEqual(["2024", "cat.bin"]);
    });

    test("throws when something is in the way, naming both paths", async () => {
      const error = await expectFailure(
        () => move("hello.txt", "pictures/cat.bin"),
        "alreadyExists",
        "entry.move",
      );
      expect(error.path).toBe(at("hello.txt"));
      expect(error.message).toContain(
        `entry.move("${at("hello.txt")}", "${at("pictures/cat.bin")}")`,
      );
      await expectFailure(() => move("missing", "hello.txt"), "notFound", "entry.move");
      expect(await filesystem.file.read(at("hello.txt"))).toBe("héllo");
    });

    test("replaces a file by a file, an empty directory by a directory", async () => {
      await move("hello.txt", "pictures/cat.bin", "replace");
      expect(await filesystem.file.read(at("pictures/cat.bin"))).toBe("héllo");
      await move("pictures", "empty", "replace");
      expect(await names("")).toEqual(["empty"]);
      expect(await names("empty")).toEqual(["2024", "cat.bin"]);
      await move("empty", "empty", "replace");
      expect(await names("")).toEqual(["empty"]);
    });

    test("fails where the entry can't go", async () => {
      const failures = [
        ["hello.txt", "empty", "notAFile"],
        ["empty", "hello.txt", "notADirectory"],
        ["empty", "pictures", "notEmpty"],
        ["missing", "new", "notFound"],
        ["hello.txt", "no/file", "notFound"],
        ["hello.txt", "hello.txt/inside", "notADirectory"],
        ["pictures", "pictures/2024/inside", "other"],
      ] as const;
      for (const [from, to, reason] of failures) {
        await expectFailure(() => move(from, to, "replace"), reason, "entry.move");
      }
      await expectFailure(
        () => move("hello.txt", "hello.txt/inside"),
        "notADirectory",
        "entry.move",
      );
      expect(await names("")).toEqual(["empty", "hello.txt", "pictures"]);
    });
  });

  describe("entry.copy", () => {
    test("copies a file, which then lives on its own", async () => {
      await filesystem.entry.copy(at("hello.txt"), at("copy.txt"));
      await filesystem.file.write(at("copy.txt"), "!");
      expect(await filesystem.file.read(at("copy.txt"))).toBe("héllo!");
      expect(await filesystem.file.read(at("hello.txt"))).toBe("héllo");
    });

    test("copies a directory with its descendants", async () => {
      await filesystem.entry.copy(at("pictures"), at("photos"), { withDescendants: true });
      expect(await names("photos")).toEqual(["2024", "cat.bin"]);
      expect(await filesystem.file.read(at("photos/2024/dog.bin"), { as: "bytes" })).toEqual(
        bytes(4),
      );
      expect(await names("pictures")).toEqual(["2024", "cat.bin"]);
      await expectFailure(
        () => filesystem.entry.copy(at("pictures"), at("again")),
        "notAFile",
        "entry.copy",
      );
    });

    test("replaces files and completes directories", async () => {
      const options = { withDescendants: true, whenExists: "replace" } as const;
      await filesystem.directory.create(at("photos/2024"), { withAncestors: true });
      await filesystem.file.write(at("photos/cat.bin"), "a longer old content");
      await filesystem.file.write(at("photos/2024/own.bin"), "own");
      await filesystem.entry.copy(at("pictures"), at("photos"), options);
      expect(await filesystem.file.read(at("photos/cat.bin"), { as: "bytes" })).toEqual(
        bytes(1, 2, 3),
      );
      expect(await names("photos/2024")).toEqual(["dog.bin", "own.bin"]);

      await filesystem.entry.copy(at("hello.txt"), at("hello.txt"), options);
      expect(await filesystem.file.read(at("hello.txt"))).toBe("héllo");
    });

    test("copies a directory over its own parent", async () => {
      await filesystem.directory.create(at("a/b/b"), { withAncestors: true });
      await filesystem.file.write(at("a/b/b/file"), "x");
      await filesystem.entry.copy(at("a/b"), at("a"), {
        withDescendants: true,
        whenExists: "replace",
      });
      expect(await names("a")).toEqual(["b"]);
      expect(await names("a/b")).toEqual(["b", "file"]);
    });

    test("fails where the entry can't go", async () => {
      const failures = [
        ["hello.txt", "pictures/cat.bin", "throw", "alreadyExists"],
        ["hello.txt", "hello.txt", "throw", "alreadyExists"],
        ["hello.txt", "empty", "throw", "alreadyExists"],
        ["hello.txt", "empty", "replace", "notAFile"],
        ["pictures", "empty", "throw", "alreadyExists"],
        ["pictures", "hello.txt", "replace", "notADirectory"],
        ["pictures", "pictures", "replace", "other"],
        ["pictures", "pictures/2024/inside", "replace", "other"],
        ["missing", "new", "throw", "notFound"],
        ["hello.txt", "no/file", "throw", "notFound"],
        ["pictures", "no/directory", "throw", "notFound"],
      ] as const;
      for (const [from, to, whenExists, reason] of failures) {
        const copy = (): Promise<void> =>
          filesystem.entry.copy(at(from), at(to), { withDescendants: true, whenExists });
        await expectFailure(copy, reason, "entry.copy");
      }
    });
  });

  describe("entry.remove", () => {
    test("removes files, empty directories, and whole ones with their descendants", async () => {
      await filesystem.entry.remove(at("hello.txt"));
      await filesystem.entry.remove(at("empty"));
      await expectFailure(
        () => filesystem.entry.remove(at("pictures")),
        "notEmpty",
        "entry.remove",
      );
      await filesystem.entry.remove(at("pictures"), { withDescendants: true });
      expect(await names("")).toEqual([]);
    });

    test("throws when there is nothing, unless told to ignore it", async () => {
      const { entry } = filesystem;
      await expectFailure(() => entry.remove(at("missing")), "notFound", "entry.remove");
      await entry.remove(at("missing"), { whenMissing: "ignore" });
      await entry.remove(at("missing/inside"), { withDescendants: true, whenMissing: "ignore" });
      await expectFailure(
        () => entry.remove(at("hello.txt/inside"), { whenMissing: "ignore" }),
        "notADirectory",
        "entry.remove",
      );
    });
  });

  describe("signal", () => {
    const reason = new Error("the user left");
    const large = "0123456789".repeat(20_000);
    let controller: AbortController;
    let signal: AbortSignal;

    beforeEach(() => {
      controller = new AbortController();
      ({ signal } = controller);
    });

    test("changes nothing while it is not aborted", async () => {
      const { file, directory, entry } = filesystem;
      await file.write(at("large"), piecesOf(large, "end"), { signal });
      expect(await file.read(at("large"), { signal })).toBe(`${large}end`);
      expect((await collect(file.streamRead(at("large"), { signal }))).join("")).toBe(
        `${large}end`,
      );
      expect(await collect(directory.streamList(at("pictures"), { signal }))).toHaveLength(2);
      await entry.copy(at("pictures"), at("copy"), { withDescendants: true, signal });
      await entry.move(at("copy"), at("moved"), { signal });
      expect(await names("moved")).toEqual(["2024", "cat.bin"]);
    });

    test("stops an operation before it starts", async () => {
      const { file, directory, entry } = filesystem;
      controller.abort(reason);
      const calls = [
        () => file.read(at("hello.txt"), { signal }),
        () => collect(file.streamRead(at("hello.txt"), { signal })),
        () => file.write(at("hello.txt"), "x", { signal }),
        () => file.write(at("new"), piecesOf("x"), { signal }),
        () => file.streamWrite(at("new"), { signal }).write("x"),
        () => collect(directory.streamList(root, { signal })),
        () => entry.copy(at("hello.txt"), at("new"), { signal }),
        () => entry.move(at("hello.txt"), at("new"), { signal }),
      ];
      for (const call of calls) expect(await errorOf(call)).toBe(reason);
      await file.streamWrite(at("new"), { signal }).dispose();
      expect(await names("")).toEqual(["empty", "hello.txt", "pictures"]);
      expect(await file.read(at("hello.txt"))).toBe("héllo");
    });

    test("stops a loop at its next step", async () => {
      await filesystem.file.write(at("lines"), "one\ntwo\nthree\n");
      const seen: string[] = [];
      const read = async (): Promise<void> => {
        for await (const line of filesystem.file.streamRead(at("lines"), { as: "lines", signal })) {
          seen.push(line);
          controller.abort(reason);
        }
      };
      expect(await errorOf(read)).toBe(reason);
      expect(seen).toEqual(["one"]);
    });

    test("stops an open file, which still closes", async () => {
      const opened = filesystem.file.streamWrite(at("new"), { signal });
      await opened.write("a");
      const waiting = opened.write(
        (async function* () {
          yield "b";
          await Promise.resolve();
          controller.abort(reason);
          yield "c";
        })(),
      );
      const next = opened.write("d");
      expect(await errorOf(() => waiting)).toBe(reason);
      expect(await errorOf(() => next)).toBe(reason);
      await opened.dispose();
      expect(await filesystem.file.read(at("new"))).toBe("ab");
    });

    test("lets a loop stop by itself", async () => {
      for await (const text of filesystem.file.streamRead(at("hello.txt"), { signal })) {
        expect(text).toBe("héllo");
        break;
      }
      await expectFailure(
        () => collect(filesystem.file.streamRead(at("missing"), { signal })),
        "notFound",
        "file.streamRead",
      );
    });

    test("stops waiting for the content to write, keeping what is written", async () => {
      let closed = 0;
      const stuck = (...pieces: string[]): AsyncIterable<string> => ({
        [Symbol.asyncIterator]: () => ({
          next: () => {
            const value = pieces.shift();
            if (value !== undefined) return Promise.resolve({ value });
            setTimeout(() => controller.abort(reason));
            return new Promise(() => {});
          },
          return: () => {
            closed += 1;
            return Promise.reject(new Error("closing failed"));
          },
        }),
      });
      const write = (): Promise<void> =>
        filesystem.file.write(at("new"), stuck("one", "two"), { signal });
      expect(await errorOf(write)).toBe(reason);
      expect(closed).toBe(1);
      expect(await filesystem.file.read(at("new"))).toBe("onetwo");
    });
  });

  test("operations can be used on their own, and not replaced", async () => {
    const { read } = filesystem.file;
    expect(await read(at("hello.txt"))).toBe("héllo");
    for (const facet of [filesystem, filesystem.file, filesystem.directory, filesystem.entry]) {
      expect(Object.isFrozen(facet)).toBe(true);
    }
  });

  test("invalid arguments throw a TypeError naming them", async () => {
    const { file, directory, entry } = filesystem;
    const invalid = (value: unknown): never => value as never;
    const calls: [() => unknown, string][] = [
      [() => file.read(""), 'file.read path must be a path: a string that isn\'t empty, not ""'],
      [() => file.streamRead(invalid(1)), "file.streamRead path must be a path"],
      [() => file.write(invalid(undefined), "x"), "file.write path"],
      [() => file.streamWrite(""), "file.streamWrite path"],
      [() => file.streamWrite("a", invalid(1)), "file.streamWrite options must be an object"],
      [
        () => file.streamWrite("a", { whenExists: invalid("keep") }),
        'file.streamWrite option whenExists must be "append", "replace" or "throw"',
      ],
      [() => file.streamWrite("a").write(invalid(1)), "content must be a string or a Uint8Array"],
      [() => directory.create(""), "directory.create path"],
      [() => directory.list(""), "directory.list path"],
      [() => directory.streamList(""), "directory.streamList path"],
      [() => entry.getInfo(""), "entry.getInfo path"],
      [() => entry.move("", "a"), "entry.move source"],
      [() => entry.move("a", ""), "entry.move destination"],
      [() => entry.copy("", "a"), "entry.copy source"],
      [() => entry.copy("a", ""), "entry.copy destination"],
      [() => entry.remove(""), "entry.remove path"],
      [
        () => file.read("a", { as: invalid("lines") }),
        'The file.read option as must be "text" or "bytes", not "lines"',
      ],
      [() => file.read("a", invalid("bytes")), "The file.read options must be an object"],
      [
        () => file.streamRead("a", { as: invalid(null) }),
        'The file.streamRead option as must be "text", "bytes" or "lines", not null',
      ],
      [
        () => file.write("a", "x", { whenExists: invalid("keep") }),
        'whenExists must be "append", "replace" or "throw"',
      ],
      [() => file.write("a", invalid(1)), "content must be a string or a Uint8Array"],
      [() => file.write("a", invalid(null)), "content must be a string or a Uint8Array"],
      [() => file.write(at("a"), piecesOf(invalid(1))), "content must be a string or a Uint8Array"],
      [
        () => directory.create("a", { withAncestors: invalid("yes") }),
        'The directory.create option withAncestors must be a boolean, not "yes"',
      ],
      [
        () => directory.create("a", { whenExists: invalid("replace") }),
        'directory.create option whenExists must be "throw" or "keep"',
      ],
      ...[
        () => file.read("a", { signal: invalid("stop") }),
        () => file.streamRead("a", { signal: invalid({}) }),
        () => file.write("a", "x", { signal: invalid(null) }),
        () => file.streamWrite("a", { signal: invalid(1) }),
        () => directory.streamList("a", { signal: invalid(1) }),
        () => entry.move("a", "b", { signal: invalid(1) }),
        () => entry.copy("a", "b", { signal: invalid(1) }),
      ].map((call): [() => unknown, string] => [call, "option signal must be an AbortSignal"]),
      [
        () => directory.streamList("a", invalid(1)),
        "directory.streamList options must be an object",
      ],
      [() => directory.create("a", invalid(true)), "directory.create options must be an object"],
      [
        () => entry.move("a", "b", { whenExists: invalid("keep") }),
        'entry.move option whenExists must be "throw" or "replace"',
      ],
      [
        () => entry.copy("a", "b", { withDescendants: invalid(1) }),
        "entry.copy option withDescendants must be a boolean",
      ],
      [
        () => entry.copy("a", "b", { whenExists: invalid("append") }),
        'entry.copy option whenExists must be "throw" or "replace"',
      ],
      [
        () => entry.remove("a", { withDescendants: invalid(1) }),
        "entry.remove option withDescendants must be a boolean",
      ],
      [
        () => entry.remove("a", { whenMissing: invalid("keep") }),
        'entry.remove option whenMissing must be "throw" or "ignore"',
      ],
    ];
    for (const [call, message] of calls) {
      const error = await errorOf(call);
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain(message);
    }
  });

  describe.skipIf(mode.bare)("initial entries", () => {
    const declare =
      (entries: Declare, directory = "") =>
      () =>
        mode.start(directory === "" ? root : at(directory), entries);

    test("add up, whatever the way they are nested", async () => {
      filesystem = await mode.start(at("new/start"), (entries) =>
        entries
          .withDirectory({ path: "a/b" })
          .withDirectory({ path: "a" }, (inner) =>
            inner.withFile({ path: "./b/c.txt", content: "c" }),
          ),
      );
      expect(await filesystem.file.read(at("new/start/a/b/c.txt"))).toBe("c");
    });

    test("keep the content they were declared with", async () => {
      const content = bytes(1);
      filesystem = await mode.start(root, (entries) => {
        entries.withFile({ path: "own.bin", content });
        content[0] = 2;
        return entries;
      });
      expect(await filesystem.file.read(at("own.bin"), { as: "bytes" })).toEqual(bytes(1));
    });

    test("contradicting each other throw a TypeError", async () => {
      const file = { path: "a", content: "" };
      const invalid: [() => unknown, string][] = [
        [declare((entries) => entries.withFile(file).withFile({ ...file, path: "./a" })), "twice"],
        [declare((entries) => entries.withFile(file).withDirectory({ path: "a" })), "twice"],
        [
          declare((entries) => entries.withFile(file).withFile({ path: "a/b", content: "" })),
          "is declared as a file: it can't hold entries",
        ],
      ];
      for (const [call, message] of invalid) {
        const error = await errorOf(call);
        expect(error).toBeInstanceOf(TypeError);
        expect((error as Error).message).toContain(message);
      }
    });

    test("invalid throw a TypeError", async () => {
      const as = (value: unknown): never => value as never;
      const leading = "must lead inside the directory it is declared in";
      const invalid: [Declare, string][] = [
        [(entries) => entries.withFile(as("a")), "An initial file must be an object"],
        [(entries) => entries.withFile(as({ content: "" })), "An initial file's path"],
        [(entries) => entries.withFile(as({ path: "a" })), "content must be a string"],
        [(entries) => entries.withFile({ path: "/a", content: "" }), leading],
        [(entries) => entries.withFile({ path: "\\a", content: "" }), leading],
        [(entries) => entries.withFile({ path: "C:a", content: "" }), leading],
        [(entries) => entries.withFile({ path: "a/../b", content: "" }), leading],
        [(entries) => entries.withDirectory({ path: "." }), leading],
        [(entries) => entries.withDirectory(as(null)), "An initial directory must be an object"],
        [(entries) => entries.withDirectory(as({})), "An initial directory's path"],
        [
          (entries) => entries.withDirectory({ path: "a" }, as("b")),
          "withDirectory() takes a function, e.g. (entries) => entries.withFile(",
        ],
        [
          (entries) => entries.withDirectory({ path: "a" }, () => entries),
          "withDirectory() needs its function to return what it was given, e.g. (entries)",
        ],
        [as(undefined), "withInitialEntriesFor() takes a function"],
        [() => as(undefined), "withInitialEntriesFor() needs its function to return"],
      ];
      for (const [entries, message] of invalid) {
        const error = await errorOf(declare(entries));
        expect(error).toBeInstanceOf(TypeError);
        expect((error as Error).message).toContain(message);
      }
    });
  });
});
