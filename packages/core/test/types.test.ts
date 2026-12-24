import { expectTypeOf, test } from "vite-plus/test";
import {
  createFilesystemProvider as createDeterministic,
  type IArrangedFilesystemOptions,
  type ITimestampClock,
} from "../src/deterministic.ts";
import {
  createFilesystemProvider as createNative,
  type FilesystemOperation,
  type IDirectoryItem,
  type IFileReader,
  type IFilesystemProvider,
  type IFileStreamer,
  type IInitialEntries,
  type INativeFilesystemOptions,
} from "../src/index.ts";

// These tests run in the type checker (`vp check`): each @ts-expect-error must stay an error.
// The calls that must not compile sit in functions never called, so they never run.

declare const filesystem: IFilesystemProvider;

test("both modes give the same provider", () => {
  const native = createNative().asNative();
  expectTypeOf(() => native.create()).returns.toEqualTypeOf<IFilesystemProvider>();
  const arranged = createDeterministic().asArranged();
  expectTypeOf(() => arranged.create()).returns.toEqualTypeOf<IFilesystemProvider>();
  expectTypeOf(() => {
    // @ts-expect-error the mode comes first
    createNative().create();
    // @ts-expect-error the mode comes first
    createDeterministic().create();
  }).toBeFunction();
});

test("a result has the type of its format", () => {
  expectTypeOf(() => filesystem.file.read("a")).returns.resolves.toEqualTypeOf<string>();
  expectTypeOf(() =>
    filesystem.file.read("a", { as: "bytes" }),
  ).returns.resolves.toEqualTypeOf<Uint8Array>();
  expectTypeOf(() => filesystem.file.stream("a")).returns.toEqualTypeOf<AsyncIterable<string>>();
  expectTypeOf(() => filesystem.file.stream("a", { as: "bytes" })).returns.toEqualTypeOf<
    AsyncIterable<Uint8Array>
  >();
  expectTypeOf(() => filesystem.file.stream("a", { as: "lines" })).returns.toEqualTypeOf<
    AsyncIterable<string>
  >();
  expectTypeOf(() => filesystem.directory.list("a")).returns.resolves.toEqualTypeOf<
    readonly IDirectoryItem[]
  >();
  expectTypeOf(async () => {
    const { signal } = new AbortController();
    expectTypeOf(() =>
      filesystem.file.read("a", { signal }),
    ).returns.resolves.toEqualTypeOf<string>();
    expectTypeOf(() =>
      filesystem.file.read("a", { as: "bytes", signal }),
    ).returns.resolves.toEqualTypeOf<Uint8Array>();
    expectTypeOf(() => filesystem.file.stream("a", { signal })).returns.toEqualTypeOf<
      AsyncIterable<string>
    >();
    // @ts-expect-error only a stream gives lines
    await filesystem.file.read("a", { as: "lines" });
    const info = await filesystem.entry.getInfo("a");
    // @ts-expect-error only a file has a size
    expectTypeOf(info.size);
    if (info.kind === "file") expectTypeOf(info.size).toEqualTypeOf<number>();
  }).toBeFunction();
});

test("the roles are narrow", () => {
  expectTypeOf<IFilesystemProvider["file"]>().toExtend<IFileReader<"text">>();
  expectTypeOf<IFilesystemProvider["file"]>().toExtend<IFileReader<"bytes">>();
  expectTypeOf<IFilesystemProvider["file"]>().toExtend<IFileStreamer<"lines">>();
  expectTypeOf<IFileReader<"text">>().not.toExtend<IFileReader<"bytes">>();
  expectTypeOf<IFileReader<"text">>().not.toExtend<IFileReader>();
  expectTypeOf<IFileStreamer<"text">>().not.toExtend<IFileStreamer<"lines">>();

  expectTypeOf((texts: IFileReader<"text">, raw: IFileReader<"bytes">) => {
    expectTypeOf(texts.read("a")).resolves.toEqualTypeOf<string>();
    expectTypeOf(raw.read("a", { as: "bytes" })).resolves.toEqualTypeOf<Uint8Array>();
    // @ts-expect-error a text reader gives no bytes
    void texts.read("a", { as: "bytes" });
    // @ts-expect-error a reader of bytes alone has no default
    void raw.read("a");
    // @ts-expect-error nor with other options
    void raw.read("a", { signal: new AbortController().signal });
  }).toBeFunction();
});

test("operations have a full name", () => {
  expectTypeOf<FilesystemOperation>().toEqualTypeOf<
    | "file.read"
    | "file.stream"
    | "file.write"
    | "directory.create"
    | "directory.list"
    | "directory.stream"
    | "entry.getInfo"
    | "entry.move"
    | "entry.copy"
    | "entry.remove"
  >();
});

test("initial entries can be shared by both modes", () => {
  const shared = (entries: IInitialEntries): IInitialEntries =>
    entries.withFile({ path: "a", content: "a" });
  expectTypeOf((native: INativeFilesystemOptions, arrange: IArrangedFilesystemOptions) => {
    native.withInitialEntriesFor("a", shared);
    arrange.withInitialEntriesFor("/a", shared);
  }).toBeFunction();
});

test("each mode takes its own options", () => {
  expectTypeOf((native: INativeFilesystemOptions) => {
    native.withExistingEntries("keep").withExistingEntries({ file: "replace", directory: "keep" });
    // @ts-expect-error replacing takes the object form
    native.withExistingEntries("replace");
    // @ts-expect-error a directory is never replaced
    native.withExistingEntries({ directory: "replace" });
    native.withInitialEntriesFor("a", (entries) =>
      entries
        .withFile({ path: "a", content: "", whenExists: "replace" })
        // @ts-expect-error a directory is never replaced
        .withDirectory({ path: "b", whenExists: "replace" })
        // @ts-expect-error a real file doesn't fail on demand
        .withFile({ path: "c", content: "", failures: [] }),
    );
  }).toBeFunction();

  expectTypeOf((arrange: IArrangedFilesystemOptions, clock: ITimestampClock) => {
    arrange
      .withClock(clock)
      .withFailure({ operation: "entry.move", from: "/a", reason: "other" })
      .withFailure({ operation: "file.read", path: "/a", reason: "notFound" });
    // @ts-expect-error a move goes by its source
    arrange.withFailure({ operation: "entry.move", path: "/a", reason: "other" });
    // @ts-expect-error a read has one path
    arrange.withFailure({ operation: "file.read", from: "/a", reason: "other" });
    arrange.withInitialEntriesFor("/", (entries) =>
      entries.withFile({
        path: "a",
        content: "",
        // @ts-expect-error a file isn't listed
        failures: [{ operation: "directory.list", reason: "other" }],
      }),
    );
  }).toBeFunction();
});
