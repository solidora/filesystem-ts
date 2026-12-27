# @solidora/filesystem

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/solidora/filesystem-ts/tree/main/playground)
[![npm](https://img.shields.io/npm/v/@solidora%2Ffilesystem.svg?cacheSeconds=43200)](https://npmx.dev/package/@solidora/filesystem)
[![jsr](https://img.shields.io/jsr/v/@solidora/filesystem?cacheSeconds=43200)](https://jsr.io/@solidora/filesystem)
[![license](https://img.shields.io/npm/l/@solidora/filesystem?cacheSeconds=43200)](https://github.com/solidora/filesystem-ts/blob/main/LICENSE)

<p align="center">
  <a href="https://solidora.github.io"><img alt="Solidora" src="https://solidora.github.io/solidora-mark.svg" height="128"></a>
</p>

## Solid filesystem. Own space. Better tests.

`@solidora/filesystem` is a plain and DI-friendly object that replaces direct calls to `node:fs`: read, write, list, move, copy and remove files and directories.

The system's files in production, files in memory in tests.  
ESM and CommonJS, for Node, Deno and Bun. Browsers keep files in their own storage, and files kept in memory work everywhere.

**`@solidora/filesystem` is still in a PRE-MAJOR version and subject to BREAKING CHANGES; use it with caution!**

## Philosophy

`@solidora/filesystem` makes the filesystem an explicit, injectable dependency: a single object with operations on files, on directories and on both, swappable per call site.

Files are scoped per call site and never leak into unrelated code, making tests deterministic by design. In a test, the only files are the ones your test declared, and nothing touches the disk. No global patch, no temporary directory to clean up.

Your code says what it needs ("add this to that file") instead of how to do it, and a test declares a full disk or a refused permission instead of having to cause one.

## Features

- **Several modes**: native and arranged (files and failures you declare) - same API for production and tests.
- **Declared failures**: make any operation fail, on the first call or later, a given number of times.
- **Several storages**: the disk, the browser's private storage or the memory.
- **Explicit deletion**: data overwriting or removal is always explicit.
- **Streams**: read, write and list piece by piece, without holding everything in memory.
- **One error type**: every failed operation throws a `FilesystemError` with a `reason`, the same in every mode.
- **Abortable**: long operations take an `AbortSignal`.
- **Narrow interfaces**: code can ask for only what it uses, such as `IFileReader<"text">`.
- **Tree-shakable**: no deterministic filesystem providers bundled when not imported.

## Install

```bash
npm install @solidora/filesystem
```

```bash
deno add jsr:@solidora/filesystem
```

## Usage

```typescript
// PROD: import the default production filesystem provider
import { createFilesystemProvider, type IFileReader, type IFileWriter } from "@solidora/filesystem";

class Journal {
  constructor(private readonly files: IFileReader<"text"> & IFileWriter) {}

  async archive(path: string) {
    const text = await this.files.read(path);
    await this.files.write("archive.txt", `${text}\n`); // added to the end
  }
}

// create a production filesystem provider
const filesystem = createFilesystemProvider().asNative().create();
const journal = new Journal(filesystem.file);
```

```typescript
// TEST: import the deterministic filesystem provider
import { createFilesystemProvider } from "@solidora/filesystem/deterministic";

it("adds the notes to the end of the archive", async () => {
  // create a deterministic filesystem provider
  const filesystem = createFilesystemProvider()
    .asArranged((arrange) =>
      arrange.withInitialEntriesFor("/", (entries) =>
        entries
          .withFile({ path: "notes.txt", content: "second" })
          .withFile({ path: "archive.txt", content: "first\n" }),
      ),
    )
    .create();

  await new Journal(filesystem.file).archive("notes.txt");

  expect(await filesystem.file.read("archive.txt")).toBe("first\nsecond\n");
});
```

Similar idea for failures, which are hard to cause on a real disk - a report that must survive a full one:

```typescript
// PROD: a report service, injected with the native filesystem provider
import { createFilesystemProvider, FilesystemError, type IFileWriter } from "@solidora/filesystem";

class ReportService {
  constructor(private readonly files: IFileWriter) {}

  async save(content: string): Promise<"saved" | "diskFull"> {
    try {
      await this.files.write("report.txt", content, { whenExists: "replace" });
      return "saved";
    } catch (error) {
      if (error instanceof FilesystemError && error.reason === "noSpace") return "diskFull";
      throw error;
    }
  }
}

await new ReportService(createFilesystemProvider().asNative().create().file).save("All good.");
```

```typescript
// TEST: same service, injected with an arranged provider instead
it("tells that the disk is full", async () => {
  const filesystem = createFilesystemProvider()
    .asArranged((arrange) =>
      arrange.withFailure({ operation: "file.write", reason: "noSpace", times: 1 }),
    )
    .create();
  const reports = new ReportService(filesystem.file);

  expect(await reports.save("All good.")).toBe("diskFull"); // fails once
  expect(await reports.save("All good.")).toBe("saved"); // then works again
});
```

## Filesystem modes

| Mode                    | Behavior                                           | Typical use                       | Note                                                         |
| ----------------------- | -------------------------------------------------- | --------------------------------- | ------------------------------------------------------------ |
| Native                  | The system's files, through `node:fs`              | Production                        | Needs Node, Deno or Bun                                      |
| Native, browser storage | Files kept by the browser, from visit to visit     | Web pages and their workers       | Needs HTTPS, and Safari 26 or later                          |
| Native, in memory       | Files that last as long as the provider            | Temporary files, a read-only disk |                                                              |
| Arranged                | The files and the failures you declared, in memory | Tests                             | Dates come from the given clock or default to the epoch time |

```typescript
// from "@solidora/filesystem"
createFilesystemProvider().asNative().create();
createFilesystemProvider()
  .asNative((native) => native.withStorage(browserStorage()))
  .create();
createFilesystemProvider()
  .asNative((native) => native.withStorage(inMemory()))
  .create();

// from "@solidora/filesystem/deterministic"
createFilesystemProvider()
  .asArranged((arrange) =>
    arrange
      .withInitialEntriesFor("/data", (entries) => entries.withDirectory({ path: "cache" }))
      .withFailure({ operation: "entry.remove", reason: "permissionDenied" }),
  )
  .create();
```

`withInitialEntriesFor()` works on the disk and in memory too, to start with some files and directories.

## Baseline API

Every filesystem provider exposes the same three-part surface:

```typescript
interface IFilesystemProvider {
  file: IFileOperations; // read, streamRead, write, streamWrite
  directory: IDirectoryOperations; // create, list, streamList
  entry: IEntryOperations; // getInfo, move, copy, remove
}
```

`file` reads and writes files, as text, bytes or lines.

`directory` creates directories and lists what they contain.

`entry` holds what works the same on a file and on a directory.

The verb alone does everything in one call; with `stream` in front, it works piece by piece:

```typescript
for await (const line of filesystem.file.streamRead("access.log", { as: "lines" })) count(line);
```

What happens to existing content is always an option, and its default never replaces or removes any:

| Operation                    | Option            | Values, default first                 |
| ---------------------------- | ----------------- | ------------------------------------- |
| `file.write`, `streamWrite`  | `whenExists`      | `"append"`, `"replace"`, `"throw"`    |
| `directory.create`           | `whenExists`      | `"throw"`, `"keep"`                   |
| `entry.move`, `entry.copy`   | `whenExists`      | `"throw"`, `"replace"`                |
| `entry.copy`, `entry.remove` | `withDescendants` | `false`, `true` for a whole directory |

## Errors

- `FilesystemError`: a failed operation. Its `reason` is `"notFound"`, `"alreadyExists"`, `"notAFile"`, `"notADirectory"`, `"notEmpty"`, `"permissionDenied"`, `"noSpace"` or `"other"`.
- `TypeError`: a wrong argument, or a storage that the runtime doesn't have.

## Learn more

- [Guide](https://solidora.github.io/typescript/filesystem/) - Read the guide
- [API](https://solidora.github.io/typescript/filesystem/api/) - Browse the library API
- [CONTRIBUTING.md](https://github.com/solidora/.github/blob/main/CONTRIBUTING.md) - reporting bugs/features, workflow, releases (shared by every solidora repository).
- [DEVELOPMENT.md](https://github.com/solidora/filesystem-ts/blob/main/DEVELOPMENT.md) - development setup and commands for this repository.
- [CHANGELOG.md](https://github.com/solidora/filesystem-ts/blob/main/packages/core/CHANGELOG.md) - changes log.

## Compatibility

[See compatibility](https://solidora.github.io/typescript/#compatibility)

## Notes

> [!IMPORTANT]
> `file.write()` **appends** to an existing file unless you say otherwise, so that losing content is always explicit: replace it with `{ whenExists: "replace" }`.

In TypeScript, streams are typed with `Symbol.asyncDispose`. Add `"esnext.disposable"` to your `lib`, unless it already has `"esnext"` or your project uses a recent `@types/node`:

```json
{ "compilerOptions": { "lib": ["es2022", "esnext.disposable"] } }
```

## License

[MIT](https://github.com/solidora/filesystem-ts/blob/main/LICENSE)
