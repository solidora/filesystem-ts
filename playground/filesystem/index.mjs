import * as fs from "node:fs";
import * as path from "node:path";
import {
  a as readInitialGroup,
  c as assertOneOf,
  d as PIECE_LENGTH,
  f as EntryError,
  g as toOperationError,
  i as planInitialEntries,
  m as codeOf,
  n as assertMayCreate,
  o as createProvider,
  p as FilesystemError,
  r as parentsOf,
  s as assertObject,
  t as permissionsOf,
  u as configureWith,
} from "./permissions-f59cda37.mjs";
// src/native-copy.ts
/** The codes telling that the system has no such call here, not that the call failed. */
const UNSUPPORTED = /* @__PURE__ */ new Set(["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]);
/** Tells whether `error` means that the system can't do it here, so that another way may work. */
const isUnsupported = (error) => UNSUPPORTED.has(codeOf(error));
/** Tells whether `error` means that there is nothing at the path. */
const isMissing = (error) => codeOf(error) === "ENOENT";
/** Turns the error of a path where there is nothing into `undefined`. */
const undefinedIfMissing = (error) => {
  if (!isMissing(error)) throw error;
};
/** Describes the entry at `path` itself, not following a link; `undefined` if there is none. */
const lookUp = ({ fs }, path) => fs.promises.lstat(path).catch(undefinedIfMissing);
/** Reads a file piece by piece; it is open only while the loop runs. */
async function* readPieces({ fs }, path) {
  const handle = await fs.promises.open(path, "r");
  try {
    for (;;) {
      const piece = new Uint8Array(PIECE_LENGTH);
      const { bytesRead } = await handle.read(piece, 0, PIECE_LENGTH, null);
      if (bytesRead === 0) return;
      yield piece.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}
/** Writes all of `bytes` at the current position: one `write` call may write less. */
async function writeAll(handle, bytes) {
  let written = 0;
  while (written < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, written, bytes.length - written, null);
    written += bytesWritten;
  }
}
/** @throws {EntryError} If `to` is the directory `from`, or inside it: the copy would never end. */
async function assertOutside({ fs: { promises: fs }, path }, from, to) {
  const source = await fs.realpath(from);
  const target = path.resolve(to);
  const real =
    (await fs.realpath(target).catch(undefinedIfMissing)) ??
    path.join(await fs.realpath(path.dirname(target)), path.basename(target));
  const inside = source.endsWith(path.sep) ? source : `${source}${path.sep}`;
  if (`${real}${path.sep}`.startsWith(inside))
    throw new EntryError("other", "a directory can't go inside itself");
}
/** Copies the entry `stats` describes: links as links, directories with all they hold. */
async function copyEntry(node, from, to, stats, options) {
  if (stats.isSymbolicLink()) return copyLink(node, from, to, options.replace);
  if (stats.isDirectory()) await copyDirectory(node, from, to, stats, options);
  else if (stats.isFile()) await copyFile(node, from, to, stats, options.replace);
  else throw new EntryError("notAFile", `"${from}" is neither a file nor a directory`);
  if (options.keepDates) await node.fs.promises.utimes(to, stats.atime, stats.mtime);
}
async function copyLink({ fs: { promises: fs } }, from, to, replace) {
  if (replace) await fs.rm(to, { force: true });
  await fs.symlink(await fs.readlink(from), to);
}
async function copyDirectory(node, from, to, stats, options) {
  const fs = node.fs.promises;
  const names = await fs.readdir(from);
  const created = await makeDirectory(node, to, options.replace);
  for (const name of names) {
    const source = node.path.join(from, name);
    await copyEntry(node, source, node.path.join(to, name), await fs.lstat(source), options);
  }
  if (created) await fs.chmod(to, stats.mode);
}
/** Creates the directory a copy fills, private until it is complete; `false` if it exists. */
async function makeDirectory({ fs: { promises: fs } }, path, acceptExisting) {
  try {
    await fs.mkdir(path, { mode: 448 });
    return true;
  } catch (error) {
    if (!acceptExisting || codeOf(error) !== "EEXIST") throw error;
  }
  if ((await fs.stat(path)).isDirectory()) return false;
  throw new EntryError("notADirectory", `"${path}" is in the way`);
}
async function copyFile(node, from, to, stats, replace) {
  if (replace) return replaceFile(node, from, to, stats);
  const fs = node.fs.promises;
  await (await fs.open(to, "wx", 384)).close();
  try {
    await copyContent(node, from, to, stats);
  } catch (error) {
    await fs.rm(to, { force: true });
    throw error;
  }
}
async function replaceFile(node, from, to, stats) {
  const fs = node.fs.promises;
  const existing = await fs.realpath(to).catch(undefinedIfMissing);
  if (existing !== void 0 && existing === (await fs.realpath(from))) return;
  await copyContent(node, from, to, stats);
}
async function copyContent(node, from, to, stats) {
  try {
    await node.fs.promises.copyFile(from, to);
  } catch (error) {
    if (!isUnsupported(error)) throw error;
    await copyByPieces(node, from, to, stats);
  }
}
async function copyByPieces(node, from, to, stats) {
  const fs = node.fs.promises;
  const handle = await fs.open(to, "w", 384);
  try {
    for await (const piece of readPieces(node, from)) await writeAll(handle, piece);
    await fs.chmod(to, stats.mode);
  } catch (error) {
    await fs.unlink(to);
    throw error;
  } finally {
    await handle.close();
  }
}
/** Moves by copying, then removing the original, for entries the system can't rename. */
async function moveByCopy(node, from, to, replace) {
  const stats = await node.fs.promises.lstat(from);
  if (replace) await makeRoom(node, to, stats);
  await copyEntry(node, from, to, stats, {
    replace,
    keepDates: true,
  });
  await node.fs.promises.rm(from, { recursive: true });
}
/** Does what rename does: a file replaces a file, and a directory only an empty directory. */
async function makeRoom(node, path, moved) {
  const existing = await lookUp(node, path);
  if (existing === void 0) return;
  if (existing.isDirectory()) {
    if (!moved.isDirectory()) throw new EntryError("notAFile");
    await node.fs.promises.rmdir(path);
  } else if (moved.isDirectory()) throw new EntryError("notADirectory");
}
// src/native-filesystem.ts
const FLAGS = {
  append: "a",
  replace: "w",
  throw: "wx",
};
const kindOf = (entry) => {
  if (entry.isFile()) return "file";
  return entry.isDirectory() ? "directory" : "other";
};
/** The system's filesystem, through `node:fs`. */
var NativeFilesystem = class {
  #node;
  #fs;
  constructor(node) {
    this.#node = node;
    this.#fs = node.fs.promises;
  }
  async read(path) {
    const { buffer, byteOffset, byteLength } = await this.#fs.readFile(path);
    return new Uint8Array(buffer, byteOffset, byteLength);
  }
  streamBytes(path) {
    return readPieces(this.#node, path);
  }
  async write(path, content, whenExists) {
    const handle = await this.#fs.open(path, FLAGS[whenExists]);
    try {
      if (content instanceof Uint8Array) await writeAll(handle, content);
      else for await (const piece of content) await writeAll(handle, piece);
    } finally {
      await handle.close();
    }
  }
  async createDirectory(path, recursive) {
    const existing = await this.#fs.stat(path).catch(undefinedIfMissing);
    if (existing !== void 0 && !(recursive && existing.isDirectory()))
      throw new EntryError("alreadyExists");
    await this.#fs.mkdir(path, { recursive });
  }
  async list(path) {
    const items = await this.#fs.readdir(path, { withFileTypes: true });
    return Promise.all(items.map((item) => this.#toItem(path, item)));
  }
  async *streamItems(path) {
    for await (const item of await this.#fs.opendir(path)) yield this.#toItem(path, item);
  }
  async getInfo(path) {
    const stats = await this.#fs.stat(path);
    const kind = kindOf(stats);
    const base = {
      modifiedTimestamp: Math.floor(stats.mtimeMs),
      permissions: permissionsOf(stats.mode),
    };
    return Object.freeze(
      kind === "file"
        ? {
            kind,
            size: stats.size,
            ...base,
          }
        : {
            kind,
            ...base,
          },
    );
  }
  async move(from, to, whenExists) {
    if (whenExists === "throw" && (await lookUp(this.#node, to)) !== void 0) {
      await this.#fs.lstat(from);
      throw new EntryError("alreadyExists");
    }
    try {
      await this.#fs.rename(from, to);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      await moveByCopy(this.#node, from, to, whenExists === "replace");
    }
  }
  async copy(from, to, recursive, whenExists) {
    const stats = await this.#fs.stat(from);
    if (stats.isDirectory()) {
      if (!recursive) throw new EntryError("notAFile", "a directory needs { recursive: true }");
      await assertOutside(this.#node, from, to);
    }
    const options = {
      replace: whenExists === "replace",
      keepDates: false,
    };
    await copyEntry(this.#node, from, to, stats, options);
  }
  async remove(path, recursive, whenMissing) {
    try {
      if ((await this.#fs.lstat(path)).isDirectory()) await this.#removeDirectory(path, recursive);
      else await this.#fs.unlink(path);
    } catch (error) {
      if (whenMissing === "throw" || !isMissing(error)) throw error;
    }
  }
  async #removeDirectory(path, recursive) {
    await (recursive ? this.#fs.rm(path, { recursive }) : this.#fs.rmdir(path));
  }
  async #toItem(directory, item) {
    const { name } = item;
    if (!item.isSymbolicLink())
      return {
        name,
        kind: kindOf(item),
      };
    try {
      return {
        name,
        kind: kindOf(await this.#fs.stat(this.#node.path.join(directory, name))),
      };
    } catch {
      return {
        name,
        kind: "other",
      };
    }
  }
};
// src/native-initial-entries.ts
const operationOf = ({ kind }) => (kind === "file" ? "file.write" : "directory.create");
/** Runs `action`; `undefined` if it throws the system error `code`. */
function ignoring(code, action) {
  try {
    return action();
  } catch (error) {
    if (code === void 0 || codeOf(error) !== code) throw error;
    return;
  }
}
function assertSameKind({ kind }, found) {
  if (kind === "file") {
    if (!found.isFile()) throw new EntryError("notAFile");
  } else if (!found.isDirectory()) throw new EntryError("notADirectory");
}
/** Writes initial entries to the disk, at once: `create()` returns a provider that is ready. */
var InitialEntriesWriter = class {
  #node;
  #defaults;
  constructor(node, defaults) {
    this.#node = node;
    this.#defaults = defaults;
  }
  /** @throws {FilesystemError} Before writing anything if the disk doesn't allow the steps. */
  write(steps) {
    const planned = /* @__PURE__ */ new Set();
    for (const step of steps) {
      this.#attempt(step, () => this.#check(step, planned));
      for (const path of [step.path, ...parentsOf(step.path, this.#node.path)]) planned.add(path);
    }
    for (const step of steps) this.#attempt(step, () => this.#apply(step));
  }
  #attempt(step, action) {
    try {
      action();
    } catch (error) {
      throw toOperationError(error, operationOf(step), step.path);
    }
  }
  #behaviorOf(step) {
    return step.settings.whenExists ?? this.#defaults[step.kind];
  }
  /** Checks what `step` finds on the disk, `planned` being what the steps before it create. */
  #check(step, planned) {
    const found = this.#lookUp(step.path);
    if (found !== void 0) assertSameKind(step, found);
    if (step.kind === "start") this.#checkStart(step, planned);
    else this.#checkEntry(step, found !== void 0);
  }
  #checkEntry(step, exists) {
    if (exists && this.#behaviorOf(step) === "throw") throw new EntryError("alreadyExists");
  }
  #checkStart({ path, whenMissing }, planned) {
    const exists = (at) => planned.has(at) || this.#lookUp(at) !== void 0;
    if (!exists(path)) assertMayCreate(whenMissing, exists(this.#node.path.dirname(path)));
  }
  #apply(step) {
    if (step.kind === "file") this.#writeFile(step);
    else this.#node.fs.mkdirSync(step.path, { recursive: true });
  }
  #writeFile(step) {
    const { fs, path } = this.#node;
    fs.mkdirSync(path.dirname(step.path), { recursive: true });
    const behavior = this.#behaviorOf(step);
    const flag = behavior === "replace" ? "w" : "wx";
    ignoring(behavior === "keep" ? "EEXIST" : void 0, () =>
      fs.writeFileSync(step.path, step.content, { flag }),
    );
  }
  #lookUp(path) {
    return ignoring("ENOENT", () => this.#node.fs.statSync(path));
  }
};
// src/node-modules.ts
/**
 * Checks `modules` are the real ones: the `browser` field of the package makes bundlers replace
 * them by empty ones for browsers.
 * @throws {TypeError} If they are empty.
 */
function assertNodeModules({ fs }) {
  if (fs.promises === void 0)
    throw new TypeError(
      "The native filesystem needs node:fs, which this runtime doesn't have. @solidora/filesystem/deterministic works everywhere",
    );
}
// src/system-builder.ts
const FILE_BEHAVIORS = ["throw", "keep", "replace"];
const DIRECTORY_BEHAVIORS = ["throw", "keep"];
const readWhenExists = (what, allowed) => (declared) => {
  const { whenExists } = declared;
  if (whenExists === void 0) return { whenExists };
  assertOneOf(what, whenExists, allowed);
  return { whenExists };
};
const readers = {
  file: readWhenExists("An initial file's whenExists", FILE_BEHAVIORS),
  directory: readWhenExists("An initial directory's whenExists", DIRECTORY_BEHAVIORS),
};
var NativeFilesystemOptions = class {
  groups = [];
  existing = {
    file: "throw",
    directory: "throw",
  };
  withInitialEntriesFor(directory, configure) {
    this.groups.push(readInitialGroup(directory, configure, readers));
    return this;
  }
  withExistingEntries(behavior) {
    if (typeof behavior === "string") {
      assertOneOf("withExistingEntries()'s behavior", behavior, DIRECTORY_BEHAVIORS);
      this.existing = {
        file: behavior,
        directory: behavior,
      };
      return this;
    }
    assertObject("withExistingEntries()'s behavior", behavior);
    const { file = "throw", directory = "throw" } = behavior;
    assertOneOf("withExistingEntries()'s file", file, FILE_BEHAVIORS);
    assertOneOf("withExistingEntries()'s directory", directory, DIRECTORY_BEHAVIORS);
    this.existing = {
      file,
      directory,
    };
    return this;
  }
};
const NATIVE_EXAMPLE = '(native) => native.withInitialEntriesFor("data", entries)';
var NativeFilesystemProviderBuilder = class {
  #node;
  #groups;
  #existing;
  constructor(node, { groups, existing }) {
    this.#node = node;
    this.#groups = [...groups];
    this.#existing = existing;
  }
  create() {
    const node = this.#node;
    assertNodeModules(node);
    new InitialEntriesWriter(node, this.#existing).write(
      planInitialEntries(this.#groups, node.path),
    );
    return createProvider(new NativeFilesystem(node));
  }
};
/** Starts building a native filesystem provider on the Node modules `node`. */
function createNativeFilesystemProvider(node) {
  return {
    asNative(configure) {
      const options = new NativeFilesystemOptions();
      if (configure !== void 0) configureWith("asNative", configure, options, NATIVE_EXAMPLE);
      return new NativeFilesystemProviderBuilder(node, options);
    },
  };
}
// src/index.ts
/**
 * Native filesystem providers: files and directories of the system, through `node:fs`, with
 * `createFilesystemProvider().asNative()`.
 * @module
 */
/** Starts building a native filesystem provider: `asNative()` uses the system's filesystem. */
function createFilesystemProvider() {
  return createNativeFilesystemProvider({
    fs,
    path,
  });
}
export { FilesystemError, createFilesystemProvider };
