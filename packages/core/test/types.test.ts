import { expectTypeOf, test } from "vite-plus/test";
import {
  createFilesystemProvider as createDeterministic,
  type IArrangedFilesystemOptions,
  type ITimestampClock,
} from "../src/deterministic.ts";
import {
  browserStorage,
  createFilesystemProvider as createNative,
  inMemory,
  type BrowserEntryInfo,
  type EntryInfo,
  type FilesystemOperation,
  type IDisposableStream,
  type IDirectoryItem,
  type IEntryInspector,
  type IFileReader,
  type IFilesystemProvider,
  type IFileStreamReader,
  type IInitialEntries,
  type INativeFilesystemOptions,
  type INativeFilesystemStorageOptions,
  type IOpenWritableFile,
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
  expectTypeOf(() => filesystem.file.streamRead("a")).returns.toEqualTypeOf<
    IDisposableStream<string>
  >();
  expectTypeOf(() => filesystem.file.streamRead("a", { as: "bytes" })).returns.toEqualTypeOf<
    IDisposableStream<Uint8Array>
  >();
  expectTypeOf(() => filesystem.file.streamRead("a", { as: "lines" })).returns.toEqualTypeOf<
    IDisposableStream<string>
  >();
  expectTypeOf(() => filesystem.directory.streamList("a")).returns.toEqualTypeOf<
    IDisposableStream<IDirectoryItem>
  >();
  expectTypeOf(() => filesystem.file.streamWrite("a")).returns.toEqualTypeOf<IOpenWritableFile>();
  expectTypeOf<IDisposableStream<string>>().toExtend<AsyncDisposable>();
  expectTypeOf<IOpenWritableFile>().toExtend<AsyncDisposable>();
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
    expectTypeOf(() => filesystem.file.streamRead("a", { signal })).returns.toEqualTypeOf<
      IDisposableStream<string>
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
  expectTypeOf<IFilesystemProvider["file"]>().toExtend<IFileStreamReader<"lines">>();
  expectTypeOf<IFileReader<"text">>().not.toExtend<IFileReader<"bytes">>();
  expectTypeOf<IFileReader<"text">>().not.toExtend<IFileReader>();
  expectTypeOf<IFileStreamReader<"text">>().not.toExtend<IFileStreamReader<"lines">>();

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
    | "file.streamRead"
    | "file.write"
    | "file.streamWrite"
    | "directory.create"
    | "directory.list"
    | "directory.streamList"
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

test("the storage is chosen first, and once", () => {
  expectTypeOf((native: INativeFilesystemStorageOptions) => {
    native.withStorage(inMemory()).withExistingEntries("keep");
    // @ts-expect-error the storage comes first
    native.withExistingEntries("keep").withStorage(inMemory());
    // @ts-expect-error there is only one storage
    native.withStorage(inMemory()).withStorage(inMemory());
    // @ts-expect-error not a storage
    native.withStorage({});
  }).toBeFunction();
});

test("only the browser's entries lack what a browser doesn't know", () => {
  expectTypeOf(async (native: INativeFilesystemStorageOptions) => {
    const kept = createNative()
      .asNative((options) => options.withStorage(browserStorage()))
      .create();
    expectTypeOf(kept).toEqualTypeOf<IFilesystemProvider<BrowserEntryInfo>>();
    const inRam = createNative()
      .asNative((options) => options.withStorage(inMemory()))
      .create();
    expectTypeOf(inRam).toEqualTypeOf<IFilesystemProvider>();

    const info = await kept.entry.getInfo("a");
    expectTypeOf(info.permissions).toEqualTypeOf<undefined>();
    if (info.kind === "file") expectTypeOf(info.modifiedTimestamp).toEqualTypeOf<number>();
    else expectTypeOf(info.modifiedTimestamp).toEqualTypeOf<undefined>();

    expectTypeOf(kept.file).toEqualTypeOf(inRam.file);
    expectTypeOf(kept.entry).not.toExtend<IEntryInspector>();
    expectTypeOf(kept.entry).toExtend<IEntryInspector<EntryInfo | BrowserEntryInfo>>();
    expectTypeOf(inRam.entry).toExtend<IEntryInspector<EntryInfo | BrowserEntryInfo>>();

    // @ts-expect-error create() can't write entries in a browser
    native.withStorage(browserStorage()).withInitialEntriesFor("a", (entries) => entries);
    // @ts-expect-error there is only one storage
    native.withStorage(browserStorage()).withStorage(inMemory());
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
