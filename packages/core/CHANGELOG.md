# Changelog

## [0.2.2](https://github.com/solidora/filesystem-ts/compare/filesystem-v0.2.1...filesystem-v0.2.2) (2026-12-28)


### Bug Fixes

* **playground:** use the released version ([#22](https://github.com/solidora/filesystem-ts/issues/22)) ([ffe9565](https://github.com/solidora/filesystem-ts/commit/ffe9565a6bb4aeb669c73a80f3e42b2a1a9afbe5)), refs [#21](https://github.com/solidora/filesystem-ts/issues/21)

## [0.2.1](https://github.com/solidora/filesystem-ts/compare/filesystem-v0.2.0...filesystem-v0.2.1) (2026-12-27)


### Bug Fixes

* **core:** ignore initial entries added after their callback returned ([#18](https://github.com/solidora/filesystem-ts/issues/18)) ([3ec0d6e](https://github.com/solidora/filesystem-ts/commit/3ec0d6e4b78d030879ba8074ea3969afc4c01238))

## [0.2.0](https://github.com/solidora/filesystem-ts/compare/filesystem-v0.1.0...filesystem-v0.2.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* **core:** file.stream is now file.streamRead, and directory.stream is now directory.streamList. The operation names in errors and declared failures change with them, as do the types: IFileStreamer is now IFileStreamReader, IFileStreamOptions is now IFileStreamReadOptions, IDirectoryStreamer is now IDirectoryStreamLister, and IDirectoryStreamOptions is now IDirectoryStreamListOptions.
* **core:** the types now use Symbol.asyncDispose, so a TypeScript project needs "esnext.disposable" in its lib, unless it already has "esnext", uses a recent `@types/node` or sets skipLibCheck.

### Features

* **core:** keep a native provider's files in memory, with withStorage(inMemory()) ([#14](https://github.com/solidora/filesystem-ts/issues/14)) ([88c8631](https://github.com/solidora/filesystem-ts/commit/88c8631f466fe7ae5f13c04091d311c09f2b351c)), refs [#13](https://github.com/solidora/filesystem-ts/issues/13)
* **core:** keep a native provider's files in the browser, with withStorage(browserStorage()) ([#15](https://github.com/solidora/filesystem-ts/issues/15)) ([8beb0fa](https://github.com/solidora/filesystem-ts/commit/8beb0fa259ad5de947de35bf4f5301613e87a6a6)), refs [#13](https://github.com/solidora/filesystem-ts/issues/13)
* **core:** let some calls work before a declared failure, with its after option ([#9](https://github.com/solidora/filesystem-ts/issues/9)) ([44cca99](https://github.com/solidora/filesystem-ts/commit/44cca99962ac99500502d405776ad7475679fd4e))
* **core:** make every stream disposable, with dispose() or await using ([#9](https://github.com/solidora/filesystem-ts/issues/9)) ([44cca99](https://github.com/solidora/filesystem-ts/commit/44cca99962ac99500502d405776ad7475679fd4e))
* **core:** name streams after what they do, and add file.streamWrite ([#9](https://github.com/solidora/filesystem-ts/issues/9)) ([44cca99](https://github.com/solidora/filesystem-ts/commit/44cca99962ac99500502d405776ad7475679fd4e))

## 0.1.0 (2026-12-24)


### Features

* **core:** add the native and in-memory filesystem providers ([#1](https://github.com/solidora/filesystem-ts/issues/1)) ([5ce6cb2](https://github.com/solidora/filesystem-ts/commit/5ce6cb2144eb54c025d3c0c253518093fac6c90e))
* **core:** stop long operations with an AbortSignal ([#4](https://github.com/solidora/filesystem-ts/issues/4)) ([8d677a0](https://github.com/solidora/filesystem-ts/commit/8d677a0c299ceee483cf8eba27b5a8322f02b3dd))
