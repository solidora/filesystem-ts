import * as fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  createFilesystemProvider,
  FilesystemError,
  type FilesystemErrorReason,
  type FilesystemOperation,
  type IFilesystemProvider,
  type INativeFilesystemOptions,
} from "../src/index.ts";
import type { INodeModules } from "../src/node-modules.ts";
import { createNativeFilesystemProvider } from "../src/system-builder.ts";
import { collect, errorOf, expectFailure } from "./helpers.ts";

let root: string;
const at = (inner: string): string => path.join(root, inner);
const readText = (inner: string): string => fs.readFileSync(at(inner), "utf8");
const modeOf = (inner: string): number => fs.statSync(at(inner)).mode & 0o777;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(tmpdir(), "solidora-filesystem-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

const systemError = (code: string): Error => Object.assign(new Error(code), { code });

/** A provider on the real modules, except for the `fs.promises` functions in `replaced`. */
function providerWith(replaced: Partial<typeof fs.promises>): IFilesystemProvider {
  const promises = { ...fs.promises, ...replaced };
  const modules = { fs: { ...fs, promises }, path } as INodeModules;
  return createNativeFilesystemProvider(modules).asNative().create();
}

const failWith = (code: string) => (): Promise<never> => Promise.reject(systemError(code));

const native = createFilesystemProvider().asNative().create();

describe("native provider", () => {
  test("keeps the system's error as the cause", async () => {
    const error = await expectFailure(
      () => native.file.read(at("missing")),
      "notFound",
      "file.read",
    );
    expect(error.name).toBe("FilesystemError");
    expect(error.cause).toMatchObject({ code: "ENOENT" });
  });

  test("names every common system error, and calls the rest other", async () => {
    const reasons = {
      EACCES: "permissionDenied",
      EPERM: "permissionDenied",
      EROFS: "permissionDenied",
      ENOSPC: "noSpace",
      EDQUOT: "noSpace",
      EMFILE: "other",
    } as const;
    for (const [code, reason] of Object.entries(reasons)) {
      const { file } = providerWith({ readFile: failWith(code) });
      await expectFailure(() => file.read("a"), reason, "file.read");
    }
    // Deno 1 only names some codes in the message.
    const unnamed = providerWith({ open: () => Promise.reject(new Error("EEXIST: exists, open")) });
    await expectFailure(() => unnamed.file.write("a", "b"), "alreadyExists", "file.write");
    const { file } = providerWith({ readFile: () => Promise.reject(null) });
    expect((await expectFailure(() => file.read("a"), "other", "file.read")).cause).toBeNull();
  });

  test("reads permissions and dates", async () => {
    fs.writeFileSync(at("script.sh"), "");
    fs.chmodSync(at("script.sh"), 0o751);
    fs.utimesSync(at("script.sh"), 1, 12.3456);
    expect(await native.entry.getInfo(at("script.sh"))).toEqual({
      kind: "file",
      size: 0,
      modifiedTimestamp: 12_345,
      permissions: {
        owner: { read: true, write: true, execute: true },
        group: { read: true, write: false, execute: true },
        others: { read: false, write: false, execute: true },
      },
    });
  });

  test("follows links, and tells what they lead to", async () => {
    fs.mkdirSync(at("directory"));
    fs.writeFileSync(at("file"), "x");
    fs.symlinkSync("directory", at("to-directory"));
    fs.symlinkSync("file", at("to-file"));
    fs.symlinkSync("nowhere", at("to-nothing"));
    const expected = [
      { name: "directory", kind: "directory" },
      { name: "file", kind: "file" },
      { name: "to-directory", kind: "directory" },
      { name: "to-file", kind: "file" },
      { name: "to-nothing", kind: "other" },
    ];
    expect(await native.directory.list(root)).toEqual(expected);
    const streamed = await collect(native.directory.streamList(root));
    expect(streamed).toEqual(expect.arrayContaining(expected));
    expect(await native.entry.getInfo(at("to-file"))).toMatchObject({ kind: "file" });

    await native.entry.remove(at("to-directory"));
    expect(fs.existsSync(at("directory"))).toBe(true);
    // A link leading nowhere is still in the way.
    const move = (): Promise<void> => native.entry.move(at("file"), at("to-nothing"));
    await expectFailure(move, "alreadyExists", "entry.move");
  });

  test("describes what is neither a file nor a directory, but doesn't copy it", async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(at("socket"), resolve));
    try {
      expect(await native.entry.getInfo(at("socket"))).toMatchObject({ kind: "other" });
      expect(await native.directory.list(root)).toEqual([{ name: "socket", kind: "other" }]);
      const error = await expectFailure(
        () => native.entry.copy(at("socket"), at("copy")),
        "notAFile",
        "entry.copy",
      );
      expect(error.message).toContain("is neither a file nor a directory");
    } finally {
      server.close();
    }
  });

  test("writes all of a piece when the system takes less at once", async () => {
    const { file } = providerWith({
      open: async (...args) => {
        const handle = await fs.promises.open(...args);
        const write = handle.write.bind(handle) as (...values: unknown[]) => Promise<unknown>;
        handle.write = ((bytes: Uint8Array, from: number, length: number) =>
          write(bytes, from, Math.min(length, 2), null)) as typeof handle.write;
        return handle;
      },
    });
    await file.write(at("file"), "abcde");
    expect(readText("file")).toBe("abcde");
  });

  test("closes a file left early", async () => {
    fs.writeFileSync(at("file"), "abc");
    const close = vi.fn();
    const { file } = providerWith({
      open: async (...args) => {
        const handle = await fs.promises.open(...args);
        const end = handle.close.bind(handle);
        handle.close = () => {
          close();
          return end();
        };
        return handle;
      },
    });
    for await (const _ of file.streamRead(at("file"))) break;
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("file.streamWrite", () => {
  /** Counts the files opened and closed; closing them fails when `closing` does. */
  const counting = (closing = () => Promise.resolve()) => {
    const counts = { opened: 0, closed: 0 };
    const provider = providerWith({
      open: async (...args) => {
        const handle = await fs.promises.open(...args);
        const end = handle.close.bind(handle);
        counts.opened += 1;
        handle.close = async () => {
          counts.closed += 1;
          await end();
          await closing();
        };
        return handle;
      },
    });
    return { counts, file: provider.file };
  };

  test("opens the file once, at the first write", async () => {
    const { counts, file } = counting();
    const opened = file.streamWrite(at("file"));
    expect(fs.existsSync(at("file"))).toBe(false);
    for (const text of ["a", "b", "c"]) {
      await opened.write(text);
      expect(counts).toEqual({ opened: 1, closed: 0 });
    }
    expect(readText("file")).toBe("abc");
    await opened.dispose();
    await opened.dispose();
    expect(counts).toEqual({ opened: 1, closed: 1 });
  });

  test("names the error of closing the file", async () => {
    const { file } = counting(failWith("EDQUOT"));
    const opened = file.streamWrite(at("file"));
    await opened.write("a");
    await expectFailure(() => opened.dispose(), "noSpace", "file.streamWrite");
  });

  test("disposing of a stream closes the file its iterator holds", async () => {
    fs.writeFileSync(at("file"), "one\ntwo\n");
    const { counts, file } = counting();
    const lines = file.streamRead(at("file"), { as: "lines" });
    await lines[Symbol.asyncIterator]().next();
    expect(counts).toEqual({ opened: 1, closed: 0 });
    await lines.dispose();
    expect(counts).toEqual({ opened: 1, closed: 1 });
  });
});

describe("entry.copy", () => {
  beforeEach(() => {
    fs.mkdirSync(at("source/inner"), { recursive: true });
    fs.writeFileSync(at("source/secret"), "secret");
    fs.chmodSync(at("source/secret"), 0o600);
    fs.symlinkSync("secret", at("source/link"));
    fs.chmodSync(at("source/inner"), 0o500);
  });

  test("keeps permissions and inner links", async () => {
    await native.entry.copy(at("source"), at("copy"), { withDescendants: true });
    expect(modeOf("copy/secret")).toBe(0o600);
    expect(modeOf("copy/inner")).toBe(0o500);
    expect(fs.readlinkSync(at("copy/link"))).toBe("secret");
    await native.entry.copy(at("source"), at("copy"), {
      withDescendants: true,
      whenExists: "replace",
    });
    expect(fs.readlinkSync(at("copy/link"))).toBe("secret");
  });

  test("follows the link it is given", async () => {
    await native.entry.copy(at("source/link"), at("copy"));
    expect(fs.lstatSync(at("copy")).isFile()).toBe(true);
  });

  test("leaves a file copied onto itself, even through a link", async () => {
    const copyFile = vi.fn();
    const { entry } = providerWith({ copyFile });
    for (const from of ["source/secret", "source/link"]) {
      await entry.copy(at(from), at("source/secret"), { whenExists: "replace" });
    }
    expect(copyFile).not.toHaveBeenCalled();
    expect(readText("source/secret")).toBe("secret");
  });

  test("sees through links that lead inside the source", async () => {
    fs.symlinkSync("source", at("alias"));
    const copy = (): Promise<void> =>
      native.entry.copy(at("source"), at("alias/copy"), { withDescendants: true });
    const error = await expectFailure(copy, "other", "entry.copy");
    expect(error.message).toContain("a directory can't go inside itself");
  });

  test("refuses to copy the root of the disk into itself", async () => {
    const copy = (): Promise<void> =>
      native.entry.copy(path.parse(root).root, at("copy"), { withDescendants: true });
    await expectFailure(copy, "other", "entry.copy");
    expect(fs.existsSync(at("copy"))).toBe(false);
  });

  test("goes piece by piece where the system has no copy", async () => {
    for (const code of ["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV"]) {
      const { entry } = providerWith({ copyFile: failWith(code) });
      await entry.copy(at("source/secret"), at(code));
      expect(readText(code)).toBe("secret");
      expect(modeOf(code)).toBe(0o600);
      const again = (): Promise<void> => entry.copy(at("source/secret"), at(code));
      await expectFailure(again, "alreadyExists", "entry.copy");
      expect(readText(code)).toBe("secret");
      await entry.copy(at("source/secret"), at(code), { whenExists: "replace" });
      expect(readText(code)).toBe("secret");
    }
  });

  test("doesn't try another way on a real error", async () => {
    const { entry } = providerWith({ copyFile: failWith("ENOSPC") });
    const copy = (): Promise<void> => entry.copy(at("source/secret"), at("copy"));
    await expectFailure(copy, "noSpace", "entry.copy");
    expect(fs.existsSync(at("copy"))).toBe(false);
  });

  test("leaves no half of a file", async () => {
    const { entry } = providerWith({ copyFile: failWith("ENOSYS"), chmod: failWith("EIO") });
    for (const whenExists of ["throw", "replace"] as const) {
      const copy = (): Promise<void> => entry.copy(at("source/secret"), at("copy"), { whenExists });
      await expectFailure(copy, "other", "entry.copy");
      expect(fs.existsSync(at("copy"))).toBe(false);
    }
  });
});

describe("signal", () => {
  const reason = new Error("the user left");

  /** A signal, and a stand-in for `promises[name]` aborting it once called `times` times. */
  function abortAfter<K extends "copyFile" | "readFile">(
    name: K,
    times: number,
  ): [AbortSignal, Pick<typeof fs.promises, K>] {
    const controller = new AbortController();
    const original = fs.promises[name] as (...args: unknown[]) => Promise<unknown>;
    let calls = 0;
    const replaced = (...args: unknown[]): Promise<unknown> => {
      calls += 1;
      const result = original(...args);
      if (calls === times) controller.abort(reason);
      return result;
    };
    return [controller.signal, { [name]: replaced } as unknown as Pick<typeof fs.promises, K>];
  }

  beforeEach(() => {
    fs.mkdirSync(at("source"));
    for (const name of ["a", "b", "c"]) fs.writeFileSync(at(`source/${name}`), name);
  });

  test("stops a read that has started", async () => {
    const [signal, readFile] = abortAfter("readFile", 1);
    const { file } = providerWith(readFile);
    expect(await errorOf(() => file.read(at("source/a"), { signal }))).toBe(reason);
  });

  test("stops a copy between two files, keeping those copied", async () => {
    const [signal, copyFile] = abortAfter("copyFile", 2);
    const { entry } = providerWith(copyFile);
    const copy = (): Promise<void> =>
      entry.copy(at("source"), at("copy"), { withDescendants: true, signal });
    expect(await errorOf(copy)).toBe(reason);
    expect(fs.readdirSync(at("copy"))).toHaveLength(2);
  });

  test("keeps the original of a move to another disk", async () => {
    const [signal, copyFile] = abortAfter("copyFile", 1);
    const { entry } = providerWith({ ...copyFile, rename: failWith("EXDEV") });
    expect(await errorOf(() => entry.move(at("source"), at("moved"), { signal }))).toBe(reason);
    expect(fs.readdirSync(at("source"))).toEqual(["a", "b", "c"]);
  });

  test("stops a copy piece by piece, leaving no half of a file", async () => {
    const controller = new AbortController();
    const copyFile = (): Promise<never> => {
      controller.abort(reason);
      return Promise.reject(systemError("ENOSYS"));
    };
    const { entry } = providerWith({ copyFile });
    const { signal } = controller;
    expect(await errorOf(() => entry.copy(at("source/a"), at("a"), { signal }))).toBe(reason);
    expect(fs.existsSync(at("a"))).toBe(false);
  });

  test("closes the file of a stopped loop", async () => {
    let open = 0;
    const { file } = providerWith({
      open: async (...args: Parameters<typeof fs.promises.open>) => {
        const handle = await fs.promises.open(...args);
        const close = handle.close.bind(handle);
        open += 1;
        handle.close = () => {
          open -= 1;
          return close();
        };
        return handle;
      },
    });
    const controller = new AbortController();
    const read = async (): Promise<void> => {
      for await (const _text of file.streamRead(at("source/a"), { signal: controller.signal })) {
        expect(open).toBe(1);
        controller.abort(reason);
      }
    };
    expect(await errorOf(read)).toBe(reason);
    expect(open).toBe(0);
  });
});

describe("entry.move to another disk", () => {
  const { entry } = providerWith({ rename: failWith("EXDEV") });

  test("copies everything, dates included, then removes the original", async () => {
    fs.mkdirSync(at("source"));
    fs.writeFileSync(at("source/file"), "x");
    fs.chmodSync(at("source/file"), 0o640);
    fs.symlinkSync("file", at("source/link"));
    fs.utimesSync(at("source/file"), 10, 20);
    fs.utimesSync(at("source"), 10, 30);
    await entry.move(at("source"), at("moved"));
    expect(fs.existsSync(at("source"))).toBe(false);
    expect(readText("moved/file")).toBe("x");
    expect(modeOf("moved/file")).toBe(0o640);
    expect(fs.readlinkSync(at("moved/link"))).toBe("file");
    expect(fs.statSync(at("moved/file")).mtimeMs).toBe(20_000);
    expect(fs.statSync(at("moved")).mtimeMs).toBe(30_000);
  });

  test("replaces what rename would", async () => {
    fs.mkdirSync(at("empty"));
    fs.mkdirSync(at("full/inner"), { recursive: true });
    fs.writeFileSync(at("a"), "a");
    fs.writeFileSync(at("b"), "b");
    const replace = (from: string, to: string): Promise<void> =>
      entry.move(at(from), at(to), { whenExists: "replace" });
    await replace("a", "b");
    expect(readText("b")).toBe("a");
    await expectFailure(() => replace("b", "empty"), "notAFile", "entry.move");
    await expectFailure(() => replace("empty", "b"), "notADirectory", "entry.move");
    await expectFailure(() => replace("empty", "full"), "notEmpty", "entry.move");
    await replace("full", "empty");
    expect(fs.readdirSync(root).sort()).toEqual(["b", "empty"]);
    expect(fs.readdirSync(at("empty"))).toEqual(["inner"]);
    await replace("b", "new");
    expect(readText("new")).toBe("a");
  });

  test("keeps the original when the copy fails", async () => {
    fs.writeFileSync(at("a"), "a");
    const failing = providerWith({ rename: failWith("EXDEV"), copyFile: failWith("ENOSPC") });
    await expectFailure(() => failing.entry.move(at("a"), at("b")), "noSpace", "entry.move");
    expect(fs.readdirSync(root)).toEqual(["a"]);
  });
});

describe("initial entries on the disk", () => {
  type Configure = (native: INativeFilesystemOptions) => INativeFilesystemOptions;
  const create = (configure: Configure): IFilesystemProvider =>
    createFilesystemProvider().asNative(configure).create();

  test("are written by create(), not before", () => {
    const builder = createFilesystemProvider().asNative((options) =>
      options.withInitialEntriesFor(at("data"), (entries) =>
        entries.withDirectory({ path: "logs" }).withFile({ path: "a/b.txt", content: "b" }),
      ),
    );
    expect(fs.readdirSync(root)).toEqual([]);
    builder.create();
    expect(readText("data/a/b.txt")).toBe("b");
    expect(fs.readdirSync(at("data")).sort()).toEqual(["a", "logs"]);
  });

  test("start from the current directory when relative", () => {
    vi.spyOn(process, "cwd").mockReturnValue(root);
    create((options) =>
      options.withInitialEntriesFor("data", (entries) =>
        entries.withFile({ path: "a", content: "a" }),
      ),
    );
    vi.restoreAllMocks();
    expect(readText("data/a")).toBe("a");
  });

  test("throw when they exist, before anything is written", async () => {
    fs.writeFileSync(at("old"), "old");
    fs.mkdirSync(at("directory"));
    const file = await expectFailure(
      () =>
        create((options) =>
          options.withInitialEntriesFor(root, (entries) =>
            entries
              .withFile({ path: "new", content: "new" })
              .withFile({ path: "old", content: "new" }),
          ),
        ),
      "alreadyExists",
      "file.write",
    );
    expect(file.path).toBe(at("old"));
    await expectFailure(
      () =>
        create((options) =>
          options.withInitialEntriesFor(root, (entries) =>
            entries.withFile({ path: "new", content: "new" }).withDirectory({ path: "directory" }),
          ),
        ),
      "alreadyExists",
      "directory.create",
    );
    expect(fs.readdirSync(root).sort()).toEqual(["directory", "old"]);
    expect(readText("old")).toBe("old");
  });

  const declareOld: Configure = (options) =>
    options.withInitialEntriesFor(root, (entries) =>
      entries
        .withFile({ path: "old", content: "new" })
        .withDirectory({ path: "directory" }, (inner) =>
          inner.withFile({ path: "added", content: "added" }),
        ),
    );

  test("are kept or replaced as withExistingEntries() says", () => {
    fs.writeFileSync(at("old"), "old content");
    fs.mkdirSync(at("directory"));
    fs.writeFileSync(at("directory/own"), "own");
    create((options) => declareOld(options.withExistingEntries("keep")));
    expect(readText("old")).toBe("old content");
    expect(fs.readdirSync(at("directory")).sort()).toEqual(["added", "own"]);

    create((options) =>
      declareOld(options).withExistingEntries({ file: "replace", directory: "keep" }),
    );
    expect(readText("old")).toBe("new");
    expect(readText("directory/own")).toBe("own");
  });

  test("throw for the kind withExistingEntries() leaves out", async () => {
    fs.writeFileSync(at("old"), "");
    const files = (): unknown =>
      create((options) => declareOld(options).withExistingEntries({ directory: "keep" }));
    await expectFailure(files, "alreadyExists", "file.write");
    fs.rmSync(at("old"));
    fs.mkdirSync(at("directory"));
    const directories = (): unknown =>
      create((options) => declareOld(options).withExistingEntries({ file: "keep" }));
    await expectFailure(directories, "alreadyExists", "directory.create");
  });

  test("can say it one by one", async () => {
    fs.writeFileSync(at("a"), "old");
    fs.writeFileSync(at("b"), "old");
    fs.mkdirSync(at("c"));
    create((options) =>
      options
        .withExistingEntries("throw")
        .withInitialEntriesFor(root, (entries) =>
          entries
            .withFile({ path: "a", content: "new", whenExists: "replace" })
            .withFile({ path: "b", content: "new", whenExists: "keep" })
            .withDirectory({ path: "c", whenExists: "keep" }),
        ),
    );
    expect([readText("a"), readText("b")]).toEqual(["new", "old"]);
    const strict = (): unknown =>
      create((options) =>
        options
          .withExistingEntries("keep")
          .withInitialEntriesFor(root, (entries) =>
            entries.withFile({ path: "a", content: "", whenExists: "throw" }),
          ),
      );
    await expectFailure(strict, "alreadyExists", "file.write");
  });

  test("never replace a directory by a file, or the reverse", async () => {
    fs.mkdirSync(at("directory"));
    fs.writeFileSync(at("file"), "");
    const existing = { file: "replace", directory: "keep" } as const;
    const attempts = [
      [(o) => o.withFile({ path: "directory", content: "" }), "notAFile", "file.write"],
      [(o) => o.withDirectory({ path: "file" }), "notADirectory", "directory.create"],
      [(o) => o.withFile({ path: "file/inside", content: "" }), "notADirectory", "file.write"],
    ] satisfies [
      Parameters<INativeFilesystemOptions["withInitialEntriesFor"]>[1],
      FilesystemErrorReason,
      FilesystemOperation,
    ][];
    for (const [entries, reason, operation] of attempts) {
      const attempt = (): unknown =>
        create((options) =>
          options.withExistingEntries(existing).withInitialEntriesFor(root, entries),
        );
      await expectFailure(attempt, reason, operation);
    }
    const inFile = (): unknown =>
      create((options) => options.withInitialEntriesFor(at("file"), (entries) => entries));
    await expectFailure(inFile, "notADirectory", "directory.create");
  });

  test("create their starting directory as whenMissing says", async () => {
    const start = (inner: string, whenMissing: "create" | "throw"): Configure => {
      return (options) =>
        options.withInitialEntriesFor({ path: at(inner), whenMissing }, (entries) => entries);
    };
    await expectFailure(() => create(start("a", "throw")), "notFound", "directory.create");
    const error = await expectFailure(
      () => create(start("a/b", "create")),
      "notFound",
      "directory.create",
    );
    expect(error.message).toContain("its parent doesn't exist");
    expect(fs.readdirSync(root)).toEqual([]);
    create((options) =>
      start("a/b", "throw")(start("a/b", "create")(start("a", "create")(options))),
    );
    expect(fs.readdirSync(at("a"))).toEqual(["b"]);
    create(start("a", "throw"));
  });

  test("keep a file that appears between the check and the write", async () => {
    const appearing = (code: string): INodeModules => ({
      path,
      fs: {
        ...fs,
        writeFileSync: () => {
          throw systemError(code);
        },
      },
    });
    const createOn = (code: string, whenExists: "keep" | "throw"): IFilesystemProvider =>
      createNativeFilesystemProvider(appearing(code))
        .asNative((options) =>
          options.withInitialEntriesFor(root, (entries) =>
            entries.withFile({ path: "a", content: "", whenExists }),
          ),
        )
        .create();
    expect(() => createOn("EEXIST", "keep")).not.toThrow();
    await expectFailure(() => createOn("EEXIST", "throw"), "alreadyExists", "file.write");
    await expectFailure(() => createOn("ENOSPC", "keep"), "noSpace", "file.write");
  });

  test("a builder can create several providers", () => {
    const builder = createFilesystemProvider().asNative((options) =>
      declareOld(options).withExistingEntries("keep"),
    );
    expect(builder.create()).not.toBe(builder.create());
  });

  test("invalid options throw a TypeError", async () => {
    const as = (value: unknown): never => value as never;
    const none = as((entries: unknown) => entries);
    const invalid: [Configure, string][] = [
      [as(1), "asNative() takes a function, e.g. (native) => native.withInitialEntriesFor("],
      [as(() => undefined), "asNative() needs its function to return what it was given"],
      [
        (o) => o.withExistingEntries(as("replace")),
        'withExistingEntries()\'s behavior must be "throw" or "keep", not "replace"',
      ],
      [(o) => o.withExistingEntries(as(1)), "withExistingEntries()'s behavior must be an object"],
      [
        (o) => o.withExistingEntries({ file: as("append") }),
        'withExistingEntries()\'s file must be "throw", "keep" or "replace"',
      ],
      [
        (o) => o.withExistingEntries({ directory: as("replace") }),
        "withExistingEntries()'s directory must be",
      ],
      [(o) => o.withInitialEntriesFor(as(1), none), "withInitialEntriesFor()'s directory must be"],
      [(o) => o.withInitialEntriesFor("", none), "withInitialEntriesFor()'s directory must be a"],
      [
        (o) => o.withInitialEntriesFor({ path: "a", whenMissing: as("keep") }, none),
        'whenMissing must be "createWithAncestors", "create" or "throw"',
      ],
      [
        (o) =>
          o.withInitialEntriesFor(root, (entries) =>
            entries.withFile({ path: "a", content: "", whenExists: as("append") }),
          ),
        "An initial file's whenExists must be",
      ],
      [
        (o) =>
          o.withInitialEntriesFor(root, (entries) =>
            entries.withDirectory({ path: "a", whenExists: as("replace") }),
          ),
        "An initial directory's whenExists must be",
      ],
    ];
    for (const [configure, message] of invalid) {
      const error = await errorOf(() => create(configure));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain(message);
    }
  });
});

test("create() throws where bundlers left node:fs empty, as in browsers", () => {
  const builder = createNativeFilesystemProvider({ fs: {}, path: {} } as INodeModules).asNative();
  expect(() => builder.create()).toThrow(TypeError);
  expect(() => builder.create()).toThrow("needs node:fs, which this runtime doesn't have");
});

test("FilesystemError can be built for one's own tests", () => {
  const error = new FilesystemError({ reason: "other", operation: "file.read", path: "a" });
  expect(error.message).toBe('file.read("a") failed: other');
  expect(error).not.toHaveProperty("cause");
});
