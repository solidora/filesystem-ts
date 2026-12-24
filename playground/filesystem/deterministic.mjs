import {
  a as readInitialGroup,
  c as assertOneOf,
  d as PIECE_LENGTH,
  f as EntryError,
  g as toOperationError,
  h as errorReasons,
  i as planInitialEntries,
  l as assertPath,
  n as assertMayCreate,
  o as createProvider,
  p as FilesystemError,
  s as assertObject,
  t as permissionsOf,
  u as configureWith,
} from "./permissions-f59cda37.mjs";
// src/failures.ts
const FILE_OPERATIONS = ["file.read", "file.stream", "file.write"];
const DIRECTORY_OPERATIONS = ["directory.create", "directory.list", "directory.stream"];
const ENTRY_OPERATIONS = ["entry.getInfo", "entry.move", "entry.copy", "entry.remove"];
function readFailure(what, failure, operations) {
  assertObject(what, failure);
  const { operation, reason, times = 1e400 } = failure;
  assertOneOf(`${what}'s operation`, operation, operations);
  assertOneOf(`${what}'s reason`, reason, errorReasons);
  if (times !== 1e400 && !(Number.isInteger(times) && times > 0))
    throw new TypeError(`${what}'s times must be a positive integer, not ${String(times)}`);
  return {
    operation,
    reason,
    times,
  };
}
const readFailures =
  (what, operations) =>
  (failures = []) => {
    if (!Array.isArray(failures)) throw new TypeError(`${what}'s failures must be an array`);
    return failures.map((failure) => readFailure(`${what}'s failure`, failure, operations));
  };
/** Reads the `failures` of an initial file. */
const readFileFailures = readFailures("An initial file", [...FILE_OPERATIONS, ...ENTRY_OPERATIONS]);
/** Reads the `failures` of an initial directory. */
const readDirectoryFailures = readFailures("An initial directory", [
  ...DIRECTORY_OPERATIONS,
  ...ENTRY_OPERATIONS,
]);
/** Reads the argument of `withFailure()`. */
function readPathFailure(failure) {
  const what = "withFailure()'s failure";
  const read = readFailure(what, failure, [
    ...FILE_OPERATIONS,
    ...DIRECTORY_OPERATIONS,
    ...ENTRY_OPERATIONS,
  ]);
  const given = failure;
  const [name, other] =
    read.operation === "entry.move" || read.operation === "entry.copy"
      ? ["from", "path"]
      : ["path", "from"];
  if (given[other] !== void 0)
    throw new TypeError(`A failure of ${read.operation} takes "${name}", not "${other}"`);
  const path = given[name];
  if (path !== void 0) assertPath(`${what}'s ${name}`, path);
  return {
    ...read,
    path,
  };
}
/** Throws the declared failures, one for a path before one for everywhere. */
function createFailureGuard(failures, resolve) {
  const left = failures.map(({ path, ...failure }) => ({
    ...failure,
    path: path === void 0 ? void 0 : resolve(path),
  }));
  return (operation, path) => {
    const at = resolve(path);
    const matching = left.filter((failure) => failure.operation === operation && failure.times > 0);
    const failure =
      matching.find((candidate) => candidate.path === at) ??
      matching.find((candidate) => candidate.path === void 0);
    if (failure === void 0) return;
    failure.times -= 1;
    throw new EntryError(failure.reason, "a declared failure");
  };
}
// src/growable-bytes.ts
/** Bytes that grow at their end, without copying them all each time. */
var GrowableBytes = class {
  #buffer;
  #length;
  /** Starts with `bytes`, which are never modified. */
  constructor(bytes = /* @__PURE__ */ new Uint8Array()) {
    this.#buffer = bytes;
    this.#length = bytes.length;
  }
  get length() {
    return this.#length;
  }
  append(bytes) {
    const length = this.#length + bytes.length;
    if (length > this.#buffer.length) {
      const grown = new Uint8Array(Math.max(length, this.#length * 2));
      grown.set(this.#buffer.subarray(0, this.#length));
      this.#buffer = grown;
    }
    this.#buffer.set(bytes, this.#length);
    this.#length = length;
  }
  /** Copies the bytes from `start` to `end`, or to the end if it comes first. */
  slice(start = 0, end = this.#length) {
    return this.#buffer.slice(start, Math.min(end, this.#length));
  }
};
// src/posix-path.ts
/** The names leading from the root to an absolute path. */
const namesOf = (path) => path.split("/").filter((name) => name !== "");
const dirname = (path) => path.slice(0, path.lastIndexOf("/")) || "/";
/** Path rules with "/" on every system, relative paths starting from `currentDirectory`. */
const posixRules = (currentDirectory) => ({
  dirname,
  resolve(...paths) {
    const start = paths.findLastIndex((path) => path.startsWith("/"));
    const parts = start === -1 ? [currentDirectory, ...paths] : paths.slice(start);
    const names = [];
    for (const name of parts.flatMap(namesOf))
      if (name === "..") names.pop();
      else if (name !== ".") names.push(name);
    return `/${names.join("/")}`;
  },
});
// src/memory-filesystem.ts
const FILE_PERMISSIONS = permissionsOf(420);
const DIRECTORY_PERMISSIONS = permissionsOf(493);
const createFile = (modifiedTimestamp, content = new GrowableBytes()) => ({
  kind: "file",
  content,
  modifiedTimestamp,
  permissions: FILE_PERMISSIONS,
});
const createDirectory = (modifiedTimestamp) => ({
  kind: "directory",
  entries: /* @__PURE__ */ new Map(),
  modifiedTimestamp,
  permissions: DIRECTORY_PERMISSIONS,
});
function put({ directory, name }, node, now) {
  directory.entries.set(name, node);
  directory.modifiedTimestamp = now;
}
function take({ directory, name }, now) {
  directory.entries.delete(name);
  directory.modifiedTimestamp = now;
}
function asFile(node) {
  if (node.kind !== "file") throw new EntryError("notAFile");
  return node;
}
function asDirectory(node, otherwise = "notADirectory") {
  if (node.kind !== "directory") throw new EntryError(otherwise);
  return node;
}
function reopen(file, empty, now) {
  if (empty) file.content = new GrowableBytes();
  file.modifiedTimestamp = now;
  return file;
}
function assertEmpty({ entries }) {
  if (entries.size > 0) throw new EntryError("notEmpty");
}
/** @throws {EntryError} If `node` can't take the place of `existing`, as the system's rename. */
function assertReplaceable(existing, node) {
  if (node.kind === "file") asFile(existing);
  else assertEmpty(asDirectory(existing));
}
function copyFile(source, place, now) {
  const existing = place.directory.entries.get(place.name);
  const copy = existing === void 0 ? createFile(now) : asFile(existing);
  copy.content = new GrowableBytes(source.content.slice());
  copy.modifiedTimestamp = now;
  copy.permissions = source.permissions;
  if (existing === void 0) put(place, copy, now);
}
function copyDirectory(source, place, replace, now) {
  const existing = place.directory.entries.get(place.name);
  const directory = existing === void 0 ? createDirectory(now) : asDirectory(existing);
  if (existing === void 0) {
    directory.permissions = source.permissions;
    put(place, directory, now);
  }
  for (const [name, node] of Array.from(source.entries))
    copyNode(
      node,
      {
        directory,
        name,
      },
      replace,
      now,
    );
}
function copyNode(node, place, replace, now) {
  const existing = place.directory.entries.get(place.name);
  if (existing !== void 0 && !replace) throw new EntryError("alreadyExists");
  if (existing === node) return;
  if (node.kind === "file") copyFile(node, place, now);
  else copyDirectory(node, place, replace, now);
}
const contains = (directory, path) =>
  `${path}/`.startsWith(directory === "/" ? "/" : `${directory}/`);
/** An in-memory filesystem, failing for the same reasons as the system's. */
var MemoryFilesystem = class {
  #root;
  #resolve;
  #now;
  /** Starts empty; `now` dates the changes, and is read once for each. */
  constructor({ resolve }, now) {
    this.#resolve = resolve;
    this.#now = now;
    this.#root = createDirectory(now());
  }
  async read(path) {
    return asFile(this.#get(path)).content.slice();
  }
  async *streamBytes(path) {
    const content = asFile(this.#get(path)).content;
    for (let at = 0; at < content.length;) {
      const piece = content.slice(at, at + PIECE_LENGTH);
      at += piece.length;
      yield piece;
    }
  }
  async write(path, content, whenExists) {
    const file = this.#open(path, whenExists);
    if (content instanceof Uint8Array) file.content.append(content);
    else for await (const piece of content) file.content.append(piece);
  }
  async createDirectory(path, recursive) {
    if (recursive) {
      this.ensureDirectory(path);
      return;
    }
    if (this.has(path)) throw new EntryError("alreadyExists");
    this.#addDirectory(this.#place(path));
  }
  async list(path) {
    const { entries } = asDirectory(this.#get(path));
    return Array.from(entries, ([name, { kind }]) => ({
      name,
      kind,
    }));
  }
  async *streamItems(path) {
    for (const [name, { kind }] of asDirectory(this.#get(path)).entries)
      yield {
        name,
        kind,
      };
  }
  async getInfo(path) {
    const node = this.#get(path);
    const { modifiedTimestamp, permissions } = node;
    return Object.freeze(
      node.kind === "file"
        ? {
            kind: node.kind,
            size: node.content.length,
            modifiedTimestamp,
            permissions,
          }
        : {
            kind: node.kind,
            modifiedTimestamp,
            permissions,
          },
    );
  }
  async move(from, to, whenExists) {
    const existing = this.#find(to);
    const node = this.#get(from);
    if (existing !== void 0 && whenExists === "throw") throw new EntryError("alreadyExists");
    if (existing === node) return;
    const source = this.#place(from);
    this.#assertOutside(node, from, to);
    const target = this.#place(to);
    if (existing !== void 0) assertReplaceable(existing, node);
    const now = this.#now();
    take(source, now);
    put(target, node, now);
  }
  async copy(from, to, recursive, whenExists) {
    const node = this.#get(from);
    if (node.kind === "directory" && !recursive)
      throw new EntryError("notAFile", "a directory needs { recursive: true }");
    this.#assertOutside(node, from, to);
    copyNode(node, this.#place(to), whenExists === "replace", this.#now());
  }
  async remove(path, recursive, whenMissing) {
    if (whenMissing === "ignore" && !this.has(path)) return;
    const node = this.#get(path);
    const place = this.#place(path);
    if (node.kind === "directory" && !recursive) assertEmpty(node);
    take(place, this.#now());
  }
  /** Tells whether something is at `path`. */
  has(path) {
    return this.#find(path) !== void 0;
  }
  /** Creates the directory `path` and its parents, where they are missing. */
  ensureDirectory(path, { permissions } = {}) {
    let directory = this.#root;
    const names = namesOf(this.#resolve(path));
    for (const [index, name] of names.entries())
      directory = asDirectory(
        directory.entries.get(name) ??
          this.#addDirectory({
            directory,
            name,
          }),
        index === names.length - 1 ? "alreadyExists" : void 0,
      );
    directory.permissions = permissions ?? directory.permissions;
  }
  /** Puts a new file at `path`, in a directory that exists. */
  addFile(path, content, state) {
    const now = this.#now();
    const file = createFile(state.modifiedTimestamp ?? now, new GrowableBytes(content));
    if (state.permissions !== void 0) file.permissions = state.permissions;
    put(this.#place(path), file, now);
  }
  #addDirectory(place) {
    const now = this.#now();
    const directory = createDirectory(now);
    put(place, directory, now);
    return directory;
  }
  /** The entry at `path`; `undefined` if its directory doesn't hold it, or is missing too. */
  #find(path) {
    let node = this.#root;
    for (const name of namesOf(this.#resolve(path))) {
      node = asDirectory(node).entries.get(name);
      if (node === void 0) return void 0;
    }
    return node;
  }
  #get(path) {
    const node = this.#find(path);
    if (node === void 0) throw new EntryError("notFound");
    return node;
  }
  /** @throws {EntryError} If the directory of `path` is missing, or `path` is the root. */
  #place(path) {
    const names = namesOf(this.#resolve(path));
    const name = names.pop();
    if (name === void 0) throw new EntryError("other", "the root always stays");
    return {
      directory: asDirectory(this.#get(`/${names.join("/")}`)),
      name,
    };
  }
  /** The file at `path`, ready for `write` to add to its end. */
  #open(path, whenExists) {
    const existing = this.#find(path);
    if (existing === void 0) return this.#createFile(this.#place(path));
    if (whenExists === "throw") throw new EntryError("alreadyExists");
    return reopen(asFile(existing), whenExists === "replace", this.#now());
  }
  #createFile(place) {
    const now = this.#now();
    const file = createFile(now);
    put(place, file, now);
    return file;
  }
  /** @throws {EntryError} If `to` is the directory `from`, or inside it. */
  #assertOutside(node, from, to) {
    if (node.kind === "directory" && contains(this.#resolve(from), this.#resolve(to)))
      throw new EntryError("other", "a directory can't go inside itself");
  }
};
// src/deterministic-builder.ts
function readRights(who, rights) {
  assertObject(`The permissions' ${who}`, rights);
  const { read, write, execute } = rights;
  return Object.freeze({
    read: read === true,
    write: write === true,
    execute: execute === true,
  });
}
function readPermissions(permissions) {
  if (permissions === void 0) return void 0;
  assertObject("An initial entry's permissions", permissions);
  const { owner, group, others } = permissions;
  return Object.freeze({
    owner: readRights("owner", owner),
    group: readRights("group", group),
    others: readRights("others", others),
  });
}
const readers = {
  file(file) {
    const { modifiedTimestamp } = file;
    if (modifiedTimestamp !== void 0 && !Number.isInteger(modifiedTimestamp))
      throw new TypeError("An initial file's modifiedTimestamp must be whole milliseconds");
    return {
      modifiedTimestamp,
      permissions: readPermissions(file.permissions),
      failures: readFileFailures(file.failures),
    };
  },
  directory: (directory) => ({
    permissions: readPermissions(directory.permissions),
    failures: readDirectoryFailures(directory.failures),
  }),
};
var ArrangedFilesystemOptions = class {
  groups = [];
  failures = [];
  currentDirectory = "/";
  clock = { timestampNow: () => 0 };
  withInitialEntriesFor(directory, configure) {
    this.groups.push(readInitialGroup(directory, configure, readers));
    return this;
  }
  withFailure(failure) {
    this.failures.push(readPathFailure(failure));
    return this;
  }
  withCurrentDirectory(path) {
    assertPath("withCurrentDirectory()'s path", path);
    if (!path.startsWith("/"))
      throw new TypeError(`withCurrentDirectory()'s path must start with "/", not "${path}"`);
    this.currentDirectory = path;
    return this;
  }
  withClock(clock) {
    if (typeof clock?.timestampNow !== "function")
      throw new TypeError("withClock() takes a clock with timestampNow(), e.g. time.clock");
    this.clock = clock;
    return this;
  }
};
/** Does what `step` says on `filesystem`. */
function applyStep(filesystem, step, { dirname }) {
  if (step.kind === "file") {
    filesystem.ensureDirectory(dirname(step.path));
    filesystem.addFile(step.path, step.content, step.settings);
  } else if (step.kind === "directory") filesystem.ensureDirectory(step.path, step.settings);
  else {
    if (!filesystem.has(step.path))
      assertMayCreate(step.whenMissing, filesystem.has(dirname(step.path)));
    filesystem.ensureDirectory(step.path);
  }
}
var ArrangedFilesystemProviderBuilder = class {
  #groups;
  #failures;
  #currentDirectory;
  #clock;
  constructor({ groups, failures, currentDirectory, clock }) {
    this.#groups = [...groups];
    this.#failures = [...failures];
    this.#currentDirectory = currentDirectory;
    this.#clock = clock;
  }
  create() {
    const rules = posixRules(this.#currentDirectory);
    const steps = planInitialEntries(this.#groups, rules);
    const started = this.#clock.timestampNow();
    let now = () => started;
    const filesystem = new MemoryFilesystem(rules, () => now());
    filesystem.ensureDirectory(this.#currentDirectory);
    for (const step of steps)
      try {
        applyStep(filesystem, step, rules);
      } catch (error) {
        throw toOperationError(error, "directory.create", step.path);
      }
    now = () => this.#clock.timestampNow();
    const declared = steps.flatMap((step) =>
      step.kind === "start"
        ? []
        : step.settings.failures.map((failure) => ({
            ...failure,
            path: step.path,
          })),
    );
    return createProvider(
      filesystem,
      createFailureGuard([...declared, ...this.#failures], rules.resolve),
    );
  }
};
const ARRANGED_EXAMPLE = '(arrange) => arrange.withInitialEntriesFor("/data", entries)';
/** Starts building a deterministic filesystem provider: `asArranged()` keeps files in memory. */
function createDeterministicFilesystemProvider() {
  return {
    asArranged(configure) {
      const options = new ArrangedFilesystemOptions();
      if (configure !== void 0) configureWith("asArranged", configure, options, ARRANGED_EXAMPLE);
      return new ArrangedFilesystemProviderBuilder(options);
    },
  };
}
export { FilesystemError, createDeterministicFilesystemProvider as createFilesystemProvider };
