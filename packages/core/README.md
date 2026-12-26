# @solidora/filesystem

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/solidora/filesystem-ts/tree/main/playground)
[![npm](https://img.shields.io/npm/v/@solidora%2Ffilesystem.svg?cacheSeconds=43200)](https://npmx.dev/package/@solidora/filesystem)
[![jsr](https://img.shields.io/jsr/v/@solidora/filesystem?cacheSeconds=43200)](https://jsr.io/@solidora/filesystem)
[![license](https://img.shields.io/npm/l/@solidora/filesystem?cacheSeconds=43200)](https://github.com/solidora/filesystem-ts/blob/main/LICENSE)

<p align="center">
  <a href="https://solidora.github.io"><img alt="Solidora" src="https://solidora.github.io/solidora-mark.svg" height="128"></a>
</p>

`@solidora/filesystem` makes the filesystem an injectable dependency. Code that needs files receives a provider instead of importing `node:fs`. The system's files in production. Files in memory in tests, with the failures you declare: a full disk, a refused permission.

ESM and CommonJS, tree-shakable, without dependencies, for Node, Deno and Bun. Browsers keep files in their own storage, and files kept in memory work everywhere.

**`@solidora/filesystem` is still in a PRE-MAJOR version and subject to BREAKING CHANGES; use it with caution!**

> [!IMPORTANT]
> `file.write()` **appends** to an existing file unless you say otherwise, so that losing content is always explicit: replace it with `{ whenExists: "replace" }`.

## Install

```bash
npm install @solidora/filesystem
```

```bash
deno add jsr:@solidora/filesystem
```

## Quick start

```ts
import { createFilesystemProvider, type IFileReader, type IFileWriter } from "@solidora/filesystem";

async function archive(files: IFileReader<"text"> & IFileWriter, path: string) {
  const text = await files.read(path);
  await files.write("archive.txt", `${text}\n`); // added to the end
}

const filesystem = createFilesystemProvider().asNative().create();
await archive(filesystem.file, "notes.txt");
```

In tests, declare the files:

```ts
import { createFilesystemProvider } from "@solidora/filesystem/deterministic";

const filesystem = createFilesystemProvider()
  .asArranged((arrange) =>
    arrange.withInitialEntriesFor("/", (entries) =>
      entries
        .withFile({ path: "notes.txt", content: "second" })
        .withFile({ path: "archive.txt", content: "first\n" }),
    ),
  )
  .create();
await archive(filesystem.file, "notes.txt");
expect(await filesystem.file.read("archive.txt")).toBe("first\nsecond\n");
```

## Operations

A provider has three groups of operations. `entry` holds those that work the same on a file and on a directory.

| Operation                       | What it does                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `file.read(path, { as })`       | The whole file, as `"text"` (default) or `"bytes"`                                                                    |
| `file.streamRead(path, { as })` | The file piece by piece, as `"text"` (default), `"bytes"` or `"lines"`                                                |
| `file.write(path, content)`     | Writes text, bytes, or a stream of them. `whenExists`: `"append"`, `"replace"`, `"throw"`                             |
| `file.streamWrite(path)`        | Keeps the file open, to `write` to it several times. `whenExists` as `write`, looked up once                          |
| `directory.create(path)`        | Creates a directory; with `{ withAncestors: true }`, the missing ones above it too. `whenExists`: `"throw"`, `"keep"` |
| `directory.list(path)`          | The `{ name, kind }` of each entry, sorted by name                                                                    |
| `directory.streamList(path)`    | The same one at a time, in no promised order                                                                          |
| `entry.getInfo(path)`           | `kind`, `modifiedTimestamp`, `permissions`, and the `size` of a file                                                  |
| `entry.move(from, to)`          | Moves or renames. `whenExists`: `"throw"`, `"replace"`                                                                |
| `entry.copy(from, to)`          | Copies content and permissions; a directory needs `{ withDescendants: true }`. `whenExists` as `move`                 |
| `entry.remove(path)`            | Removes a file or an empty directory; any with `{ withDescendants: true }`. `whenMissing`: `"throw"`, `"ignore"`      |

The verb alone does everything in one call; with `stream` in front, it works piece by piece. For each option, the first value is the default. Paths are absolute, or relative to the current directory.

Code that needs one operation asks for its narrow role, e.g. `IFileReader<"text">`, `IDirectoryLister` or `IEntryRemover`.

### Large files and directories

`streamRead` and `streamList` never hold everything in memory, and `write` takes what they give:

```ts
for await (const line of filesystem.file.streamRead("access.log", { as: "lines" })) count(line);
for await (const { name } of filesystem.directory.streamList("cache")) visit(name);

await filesystem.file.write("all.log", filesystem.file.streamRead("today.log", { as: "bytes" }));
```

The file or directory is opened when the loop starts, and closed when it ends, even early.

`streamWrite` keeps a file open for content your code produces over time. The file is opened by the first `write`, and closed at the end of the scope, even after an error:

```ts
await using report = filesystem.file.streamWrite("report.csv", { whenExists: "replace" });
await report.write("name,size\n");
for (const { name, size } of photos) await report.write(`${name},${size}\n`);
```

Without `await using`, call `dispose()`. The other two have it as well, for pieces taken by hand rather than with a loop:

```ts
await using lines = filesystem.file.streamRead("report.csv", { as: "lines" });
const { value: header } = await lines[Symbol.asyncIterator]().next();
```

### Text

Text is UTF-8. As in Node, bytes that are not valid UTF-8 are read as U+FFFD: read files that may not be text as `"bytes"`.

### Moving and copying

Both use the system's own calls, which are fast and don't go through your program. Where the system has none, such as moving to another disk, the content is copied piece by piece, and `move` removes the original once the copy is complete. `whenExists: "replace"` lets `move` replace a file by a file, or an empty directory by a directory; `copy` then replaces files and adds to directories.

### Stopping an operation

`file.read`, `file.streamRead`, `file.write`, `file.streamWrite`, `directory.streamList`, `entry.copy` and `entry.move` take a `signal`:

```ts
await filesystem.file.read("access.log", { signal: AbortSignal.timeout(5_000) });
```

Once it is aborted, they throw its reason as is, not a `FilesystemError`. What was already written or copied stays, and so does the original of a move. A call the system has already started, such as the copy of one file, ends first.

## Errors

Every failed operation throws a `FilesystemError`, the same in every mode:

```ts
import { FilesystemError } from "@solidora/filesystem";

try {
  await filesystem.file.read("settings.json");
} catch (error) {
  if (!(error instanceof FilesystemError) || error.reason !== "notFound") throw error;
}
```

- `reason`: `"notFound"`, `"alreadyExists"`, `"notAFile"`, `"notADirectory"`, `"notEmpty"`, `"permissionDenied"`, `"noSpace"`, or `"other"`;
- `operation`, e.g. `"file.read"`, and `path`;
- `cause`: the system's own error, if there is one.

A wrong argument throws a `TypeError`.

## Native provider

`createFilesystemProvider().asNative()` uses the system's files, through `node:fs`. It can start by writing files and directories, when `create()` is called:

```ts
createFilesystemProvider()
  .asNative((native) =>
    native
      .withInitialEntriesFor("data", (entries) =>
        entries
          .withFile({ path: "settings.json", content: "{}" })
          .withDirectory({ path: "logs" }, (logs) =>
            logs.withFile({ path: "today.log", content: "" }),
          ),
      )
      .withExistingEntries("keep"),
  )
  .create();
```

`withExistingEntries()` says what to do with those that are already on the disk:

- `"throw"` (default), before anything is written;
- `"keep"` them as they are, adding what is missing;
- `{ file, directory }` for each kind, where `file` can also be `"replace"`. Directories are never replaced.

A file or directory can have its own `whenExists`. If writing fails halfway, what was written stays.

`withInitialEntriesFor({ path: "data", whenMissing }, …)` says what to do when the starting directory itself doesn't exist: `"createWithAncestors"` (default), `"create"` it alone, or `"throw"`.

The disk needs `node:fs`, so Node, Deno or Bun. In browsers the package loads, and `create()` throws a `TypeError`, unless files are kept in the browser or in memory.

### In the browser

`withStorage(browserStorage())` keeps the files in the browser, from one visit to the next:

```ts
import { browserStorage, createFilesystemProvider } from "@solidora/filesystem";

const filesystem = createFilesystemProvider()
  .asNative((native) => native.withStorage(browserStorage()))
  .create();
await filesystem.directory.create("/drafts", { whenExists: "keep" });
await filesystem.file.write("/drafts/today.txt", "Dear all,", { whenExists: "replace" });
```

They are in the [private file system](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) of the page's origin, which all its pages and workers share. Paths use `/`, and relative ones start from `/`. A few things differ from the disk:

- There are no initial entries, as `create()` doesn't wait for them to be written.
- `entry.getInfo` gives `undefined` for `permissions`, and for a directory's `modifiedTimestamp`: browsers have neither. The types say so, for this storage only.
- What is written shows when the file is closed: at the end of `file.write`, or when `file.streamWrite` is disposed of. While a `streamWrite` is open, don't write to the same file elsewhere: the last one closed wins. Several `file.write` at once lose nothing.
- Appending copies the file first: for many small additions to a large file, prefer one `streamWrite`.
- Moving a directory copies it where the browser can't move it, as in Chrome.
- A full storage gives the reason `"noSpace"`. The browser may clear the storage when it runs out of space, unless the page asks for [`navigator.storage.persist()`](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist).

`create()` throws a `TypeError` where the storage is missing: outside of browsers, on pages without HTTPS (except `localhost`), and in Safari before 26.

### In memory

`withStorage(inMemory())` keeps the files in memory instead, on every runtime: temporary files, or a server whose disk is read-only.

```ts
import { createFilesystemProvider, inMemory } from "@solidora/filesystem";

createFilesystemProvider()
  .asNative((native) =>
    native
      .withStorage(inMemory())
      .withInitialEntriesFor("/data", (entries) => entries.withDirectory({ path: "cache" })),
  )
  .create();
```

Each `create()` starts from the initial entries alone. Paths use `/` on every system, and relative ones start from `/`. The files last as long as the provider, and take as much memory as their content.

In tests, prefer the arranged provider: it can fail on demand, and its dates don't change from one run to the next.

## Arranged provider

`@solidora/filesystem/deterministic` keeps files in memory. Paths use `/` on every system, and nothing touches the disk. Each `create()` starts again from the declared entries.

```ts
createFilesystemProvider()
  .asArranged((arrange) =>
    arrange
      .withCurrentDirectory("/home/ana") // "/" by default
      .withClock(time.clock) // dates the changes; 0 without a clock
      .withInitialEntriesFor("photos", (entries) =>
        entries
          .withFile({ path: "cat.jpg", content: bytes, modifiedTimestamp: 1_767_225_600_000 })
          .withDirectory({ path: "2026" }),
      ),
  )
  .create();
```

`withInitialEntriesFor()` works as in native mode, and a function typed `(entries: IInitialEntries) => IInitialEntries` can be given to both. The clock is any `{ timestampNow(): number }`, such as a [`@solidora/time`](https://npmx.dev/package/@solidora/time) provider's `clock`.

`permissions` can be declared on files and directories. They are only what `getInfo` returns: to refuse an operation, declare a failure.

### Failures

A failure can be declared with its file or directory, for a path that may not exist yet, or for every path:

```ts
createFilesystemProvider()
  .asArranged((arrange) =>
    arrange
      .withInitialEntriesFor("/data", (entries) =>
        entries.withFile({
          path: "secret.txt",
          content: "",
          failures: [{ operation: "file.read", reason: "permissionDenied" }],
        }),
      )
      .withFailure({ operation: "file.write", path: "/data/report.txt", reason: "noSpace" })
      .withFailure({ operation: "entry.remove", reason: "other", times: 2 }),
  )
  .create();
```

`times` is how many calls fail before the operation works again; without it, they all do. `after` is how many work before the first failure, e.g. for a disk that becomes full; each `write` of a `file.streamWrite` counts as a call. A failure for the path itself comes before one for every path. `entry.move` and `entry.copy` take `from` instead of `path`.

## Compatibility

[See compatibility](https://solidora.github.io/typescript/#compatibility)

In TypeScript, streams are typed with `Symbol.asyncDispose`. Add `"esnext.disposable"` to your `lib`, unless it already has `"esnext"` or your project uses a recent `@types/node`:

```json
{ "compilerOptions": { "lib": ["es2022", "esnext.disposable"] } }
```

## License

[MIT](https://github.com/solidora/filesystem-ts/blob/main/LICENSE)
