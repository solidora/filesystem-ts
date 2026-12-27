import { describe, expect, test } from "vite-plus/test";
import {
  createFilesystemProvider,
  type IArrangedFilesystemOptions,
  type IFilesystemProvider,
} from "../src/deterministic.ts";
import { collect, errorOf, expectFailure, piecesOf } from "./helpers.ts";

type Configure = (arrange: IArrangedFilesystemOptions) => IArrangedFilesystemOptions;

const create = (configure?: Configure): IFilesystemProvider =>
  createFilesystemProvider().asArranged(configure).create();

/** A clock giving 1, 2, 3, … */
const countingClock = (): { timestampNow(): number } => {
  let reads = 0;
  return { timestampNow: () => ++reads };
};

const names = async ({ directory }: IFilesystemProvider, path: string): Promise<string[]> =>
  (await directory.list(path)).map(({ name }) => name);

describe("arranged provider", () => {
  test("starts empty without a callback", async () => {
    expect(await names(create(), "/")).toEqual([]);
  });

  test("starts each provider from the declared entries", async () => {
    const builder = createFilesystemProvider().asArranged((arrange) =>
      arrange
        .withInitialEntriesFor("/a", (entries) => entries.withFile({ path: "x", content: "1" }))
        .withInitialEntriesFor("/a/b", (entries) => entries.withFile({ path: "y", content: "2" }))
        .withFailure({ operation: "file.read", reason: "other", times: 1 }),
    );
    for (const provider of [builder.create(), builder.create()]) {
      await expectFailure(() => provider.file.read("/a/x"), "other", "file.read");
      await provider.file.write("/a/x", "3");
      expect(await provider.file.read("/a/x")).toBe("13");
      await provider.file.write("/a/x", "4", { whenExists: "replace" });
      expect(await provider.file.read("/a/x")).toBe("4");
      expect(await names(provider, "/a")).toEqual(["b", "x"]);
    }
  });

  test("ignores entries declared once their function returned", async () => {
    let late = (): void => {};
    const builder = createFilesystemProvider().asArranged((arrange) =>
      arrange.withInitialEntriesFor("/data", (entries) =>
        entries.withDirectory({ path: "logs" }, (logs) => {
          late = () => {
            entries.withFile({ path: "late", content: "" });
            logs.withFile({ path: "late", content: "" });
          };
          return logs;
        }),
      ),
    );
    late();
    const provider = builder.create();
    expect(await names(provider, "/data")).toEqual(["logs"]);
    expect(await names(provider, "/data/logs")).toEqual([]);
  });

  test("creates a starting directory as whenMissing says", async () => {
    const start = (path: string, whenMissing: "create" | "throw"): Configure => {
      return (arrange) =>
        arrange.withInitialEntriesFor({ path, whenMissing }, (entries) => entries);
    };
    await expectFailure(() => create(start("/a", "throw")), "notFound", "directory.create");
    const error = await expectFailure(
      () => create(start("/a/b", "create")),
      "notFound",
      "directory.create",
    );
    expect(error.message).toBe(
      'directory.create("/a/b") failed: notFound (its parent doesn\'t exist)',
    );
    const provider = create((arrange) =>
      start("/a", "throw")(start("/a/b", "create")(start("/a", "create")(arrange))),
    );
    expect(await names(provider, "/a")).toEqual(["b"]);
  });

  test("resolves paths from the current directory", async () => {
    const provider = create((arrange) =>
      arrange
        .withInitialEntriesFor("data", (entries) => entries.withFile({ path: "a", content: "a" }))
        .withInitialEntriesFor({ path: ".", whenMissing: "throw" }, (entries) => entries)
        .withFailure({ operation: "file.read", path: "../other", reason: "noSpace" })
        .withCurrentDirectory("/elsewhere")
        .withCurrentDirectory("/home/ana/"),
    );
    expect(await names(provider, "/")).toEqual(["home"]);
    expect(await provider.file.read("/home/ana/data/a")).toBe("a");
    expect(await provider.file.read("./data/../../ana//data/a")).toBe("a");
    expect(await names(provider, "../../../../home")).toEqual(["ana"]);
    await expectFailure(() => provider.file.read("/home/other"), "noSpace", "file.read");
  });

  test("keeps its root", async () => {
    const { entry, file, directory } = create((arrange) => arrange.withCurrentDirectory("/a"));
    await expectFailure(
      () => entry.remove("/", { withDescendants: true }),
      "other",
      "entry.remove",
    );
    await expectFailure(() => entry.move("/", "/b"), "other", "entry.move");
    await expectFailure(() => file.write("/", "x"), "notAFile", "file.write");
    await expectFailure(() => directory.create("/"), "alreadyExists", "directory.create");
    await directory.create("/", { whenExists: "keep" });
    await expectFailure(
      () => entry.copy("/", "/b", { withDescendants: true }),
      "other",
      "entry.copy",
    );
    await entry.copy("/a", "/b", { withDescendants: true });
    expect(await directory.list("/")).toHaveLength(2);
  });

  test("streams what is written while reading", async () => {
    const { file } = create();
    await file.write("/a", "one");
    const pieces: string[] = [];
    for await (const piece of file.streamRead("/a")) {
      pieces.push(piece);
      if (pieces.length === 1) await file.write("/a", "two");
    }
    expect(pieces).toEqual(["one", "two"]);
  });
});

describe("dates and permissions", () => {
  const dateOf = async ({ entry }: IFilesystemProvider, path: string): Promise<number> =>
    (await entry.getInfo(path)).modifiedTimestamp;

  test("dates are 0 without a clock", async () => {
    const provider = create();
    await provider.file.write("/a", "a");
    expect(await dateOf(provider, "/a")).toBe(0);
    expect(await dateOf(provider, "/")).toBe(0);
  });

  test("the clock is read once for all the initial entries, then once for each change", async () => {
    const provider = create((arrange) =>
      arrange
        .withInitialEntriesFor("/a/b", (entries) =>
          entries
            .withFile({ path: "now", content: "" })
            .withFile({ path: "then", content: "", modifiedTimestamp: -5 }),
        )
        .withClock(countingClock()),
    );
    expect(await dateOf(provider, "/a/b")).toBe(1);
    expect(await dateOf(provider, "/a/b/now")).toBe(1);
    expect(await dateOf(provider, "/a/b/then")).toBe(-5);

    await provider.file.write("/a/b/now", piecesOf("x", "y"));
    expect(await dateOf(provider, "/a/b/now")).toBe(2);
    expect(await dateOf(provider, "/a/b")).toBe(1);
    await provider.file.write("/a/b/new", "");
    expect(await dateOf(provider, "/a/b")).toBe(3);
    await provider.directory.create("/a/c");
    expect(await dateOf(provider, "/a")).toBe(4);
    expect(await dateOf(provider, "/a/c")).toBe(4);
    await provider.entry.move("/a/b/then", "/a/c/then");
    expect(await dateOf(provider, "/a/c/then")).toBe(-5);
    expect(await dateOf(provider, "/a/b")).toBe(5);
    expect(await dateOf(provider, "/a/c")).toBe(5);
    await provider.entry.copy("/a/c", "/d", { withDescendants: true });
    expect(await dateOf(provider, "/d")).toBe(6);
    expect(await dateOf(provider, "/d/then")).toBe(6);
    await provider.entry.copy("/a/b/now", "/d/then", { whenExists: "replace" });
    expect(await dateOf(provider, "/d/then")).toBe(7);
    expect(await dateOf(provider, "/d")).toBe(6);
    await provider.entry.remove("/a/c/then");
    expect(await dateOf(provider, "/a/c")).toBe(8);
    const opened = provider.file.streamWrite("/a/b/now");
    await opened.write("1");
    expect(await dateOf(provider, "/a/b/now")).toBe(9);
    await opened.write(piecesOf("2", "3"));
    expect(await dateOf(provider, "/a/b/now")).toBe(10);
    await opened.dispose();
    expect(await dateOf(provider, "/a/b/now")).toBe(10);
  });

  const none = { read: false, write: false, execute: false };
  const all = { read: true, write: true, execute: true };
  const secret = { owner: all, group: none, others: none };

  test("permissions are what was declared, and only informative", async () => {
    const provider = create((arrange) =>
      arrange.withInitialEntriesFor("/", (entries) =>
        entries
          .withFile({ path: "a", content: "a", permissions: secret })
          .withFile({ path: "b", content: "b" })
          .withDirectory({
            path: "c",
            permissions: { owner: none, group: none, others: none },
          }),
      ),
    );
    const permissionsOf = async (path: string): Promise<unknown> =>
      (await provider.entry.getInfo(path)).permissions;
    const readOnly = { read: true, write: false, execute: false };
    const listOnly = { read: true, write: false, execute: true };
    expect(await permissionsOf("/a")).toEqual(secret);
    expect(await permissionsOf("/b")).toEqual({
      owner: { read: true, write: true, execute: false },
      group: readOnly,
      others: readOnly,
    });
    expect(await permissionsOf("/")).toEqual({ owner: all, group: listOnly, others: listOnly });
    await provider.file.write("/c/new", "x");

    await provider.entry.copy("/a", "/b", { whenExists: "replace" });
    expect(await permissionsOf("/b")).toEqual(secret);
    await provider.entry.copy("/c", "/d", { withDescendants: true });
    expect(await permissionsOf("/d")).toEqual({ owner: none, group: none, others: none });
  });
});

describe("failures", () => {
  test("declared with an entry stay on its path", async () => {
    const { file, directory, entry } = create((arrange) =>
      arrange.withInitialEntriesFor("/", (entries) =>
        entries
          .withFile({
            path: "a",
            content: "a",
            failures: [{ operation: "file.read", reason: "permissionDenied" }],
          })
          .withDirectory(
            { path: "b", failures: [{ operation: "directory.list", reason: "other", times: 2 }] },
            (inner) => inner.withDirectory({ path: "c" }),
          ),
      ),
    );
    const error = await expectFailure(() => file.read("/a"), "permissionDenied", "file.read");
    expect(error.message).toBe('file.read("/a") failed: permissionDenied (a declared failure)');
    expect(error.cause).toBeUndefined();
    expect(await collect(file.streamRead("/a"))).toEqual(["a"]);
    await entry.remove("/a");
    await file.write("/a", "new");
    await expectFailure(() => file.read("/a"), "permissionDenied", "file.read");

    await directory.list("/b/c");
    await expectFailure(() => directory.list("/b"), "other", "directory.list");
    await expectFailure(() => directory.list("/b/"), "other", "directory.list");
    expect(await directory.list("/b")).toHaveLength(1);
  });

  test("for a path come before those for everywhere, in the order declared", async () => {
    const { file } = create((arrange) =>
      arrange
        .withFailure({ operation: "file.write", reason: "noSpace" })
        .withFailure({ operation: "file.write", path: "/a", reason: "other", times: 1 })
        .withFailure({ operation: "file.write", path: "/a", reason: "permissionDenied", times: 1 }),
    );
    for (const reason of ["other", "permissionDenied", "noSpace", "noSpace"] as const) {
      await expectFailure(() => file.write("/a", ""), reason, "file.write");
    }
    await expectFailure(() => file.read("/a"), "notFound", "file.read");
  });

  test("can start after some calls that work", async () => {
    const { file } = create((arrange) =>
      arrange
        .withFailure({ operation: "file.streamWrite", reason: "noSpace", after: 2, times: 1 })
        .withFailure({ operation: "file.read", path: "/b", reason: "other", after: 1 }),
    );
    const report = file.streamWrite("/a");
    await report.write("1");
    await report.write("2");
    await expectFailure(() => report.write("3"), "noSpace", "file.streamWrite");
    await report.write("4");
    await report.dispose();
    expect(await file.read("/a")).toBe("124");
    await expectFailure(() => file.read("/b"), "notFound", "file.read");
    await expectFailure(() => file.read("/b"), "other", "file.read");
    expect(await file.read("/a")).toBe("124");
  });

  test("of an open file come with each write, or with closing it unwritten", async () => {
    const { file, directory } = create((arrange) =>
      arrange.withFailure({ operation: "file.streamWrite", reason: "permissionDenied" }),
    );
    const report = file.streamWrite("/a");
    await expectFailure(() => report.write("1"), "permissionDenied", "file.streamWrite");
    await report.dispose();
    await expectFailure(
      () => file.streamWrite("/a").dispose(),
      "permissionDenied",
      "file.streamWrite",
    );
    expect(await directory.list("/")).toEqual([]);
  });

  test("of move and copy go by the source; streams fail when their loop starts", async () => {
    const { file, directory, entry } = create((arrange) =>
      arrange
        .withInitialEntriesFor("/", (entries) => entries.withFile({ path: "a", content: "" }))
        .withFailure({ operation: "entry.move", from: "/a", reason: "other" })
        .withFailure({ operation: "entry.copy", reason: "noSpace", times: 1 })
        .withFailure({ operation: "file.streamRead", path: "/a", reason: "other" })
        .withFailure({ operation: "directory.streamList", reason: "other" }),
    );
    await expectFailure(() => entry.move("/a", "/b"), "other", "entry.move");
    await expectFailure(() => entry.copy("/a", "/b"), "noSpace", "entry.copy");
    await entry.copy("/a", "/b");
    await entry.move("/b", "/c");
    const stream = file.streamRead("/a");
    await expectFailure(() => collect(stream), "other", "file.streamRead");
    const items = directory.streamList("/");
    await expectFailure(() => collect(items), "other", "directory.streamList");
  });
});

test("invalid options throw a TypeError", async () => {
  const as = (value: unknown): never => value as never;
  const file =
    (more: object): Configure =>
    (arrange) =>
      arrange.withInitialEntriesFor("/", (entries) =>
        entries.withFile({ path: "a", content: "", ...more }),
      );
  const directory =
    (more: object): Configure =>
    (arrange) =>
      arrange.withInitialEntriesFor("/", (entries) =>
        entries.withDirectory({ path: "a", ...more }),
      );
  const failure =
    (value: unknown): Configure =>
    (arrange) =>
      arrange.withFailure(as(value));
  const rights = { read: true, write: true, execute: true };

  const invalid: [Configure, string][] = [
    [as("x"), "asArranged() takes a function, e.g. (arrange) => arrange.withInitialEntriesFor("],
    [as(() => ({})), "asArranged() needs its function to return what it was given"],
    [(arrange) => arrange.withCurrentDirectory(""), "withCurrentDirectory()'s path must be a path"],
    [(arrange) => arrange.withCurrentDirectory("a"), 'path must start with "/", not "a"'],
    [(arrange) => arrange.withClock(as(null)), "withClock() takes a clock with timestampNow()"],
    [(arrange) => arrange.withClock(as({ now: 1 })), "withClock() takes a clock"],
    [failure(undefined), "withFailure()'s failure must be an object"],
    [failure({ operation: "read", reason: "other" }), "withFailure()'s failure's operation must"],
    [failure({ operation: "file.read", reason: "ENOENT" }), "withFailure()'s failure's reason"],
    [
      failure({ operation: "file.read", reason: "other", times: 0 }),
      "times must be a positive integer, not 0",
    ],
    [failure({ operation: "file.read", reason: "other", times: 1.5 }), "a positive integer"],
    [
      failure({ operation: "file.read", reason: "other", after: -1 }),
      "after must be 0 or a positive integer",
    ],
    [
      failure({ operation: "file.read", reason: "other", after: 0.5 }),
      "after must be 0 or a positive integer",
    ],
    [failure({ operation: "file.read", reason: "other", path: "" }), "failure's path must be a"],
    [
      failure({ operation: "file.read", reason: "other", from: "/a" }),
      'A failure of file.read takes "path", not "from"',
    ],
    [
      failure({ operation: "entry.move", reason: "other", path: "/a" }),
      'A failure of entry.move takes "from", not "path"',
    ],
    [
      failure({ operation: "entry.copy", reason: "other", path: "/a" }),
      'A failure of entry.copy takes "from", not "path"',
    ],
    [file({ modifiedTimestamp: 1.5 }), "modifiedTimestamp must be whole milliseconds"],
    [file({ permissions: 0o644 }), "An initial entry's permissions must be an object, not 420"],
    [file({ permissions: { owner: rights, group: rights } }), "The permissions' others must be"],
    [file({ permissions: { owner: rights } }), "The permissions' group must be"],
    [directory({ permissions: {} }), "The permissions' owner must be"],
    [file({ failures: {} }), "An initial file's failures must be an array"],
    [
      file({ failures: [{ operation: "directory.list", reason: "other" }] }),
      "An initial file's failure's operation must be",
    ],
    [
      directory({ failures: [{ operation: "file.read", reason: "other" }] }),
      "An initial directory's failure's operation must be",
    ],
  ];
  for (const [configure, message] of invalid) {
    const error = await errorOf(() => create(configure));
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toContain(message);
  }
});
