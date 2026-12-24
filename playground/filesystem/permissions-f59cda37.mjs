// src/errors.ts
/** Every reason, in documentation order. */
const errorReasons = Object.freeze([
  "notFound",
  "alreadyExists",
  "notAFile",
  "notADirectory",
  "notEmpty",
  "permissionDenied",
  "noSpace",
  "other",
]);
/** The error every failed filesystem operation throws, whatever the mode. */
var FilesystemError = class extends Error {
  /** Always `"FilesystemError"`. */
  name = "FilesystemError";
  /** Why the operation failed. */
  reason;
  /** The operation that failed, e.g. `"file.read"`. */
  operation;
  /** The path the operation was given; for `entry.move` and `entry.copy`, the source. */
  path;
  /** Describes the failed operation; `cause` is the system's own error, if there is one. */
  constructor(details) {
    const { reason, operation, path, to, detail, cause } = details;
    const call = [path, to].filter((given) => given !== void 0).map((given) => `"${given}"`);
    super(
      `${operation}(${call.join(", ")}) failed: ${reason}${detail === void 0 ? "" : ` (${detail})`}`,
      cause === void 0 ? void 0 : { cause },
    );
    this.reason = reason;
    this.operation = operation;
    this.path = path;
  }
};
/** Why a backend refuses an operation, before the operation's name and path are added to it. */
var EntryError = class extends Error {
  reason;
  detail;
  constructor(reason, detail) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
  }
};
/** Carries an error that is not the filesystem's, such as one from a content's source, through it. */
var ForeignError = class extends Error {
  error;
  constructor(error) {
    super("An error from outside the filesystem");
    this.error = error;
  }
};
const reasonByCode = /* @__PURE__ */ new Map([
  ["ENOENT", "notFound"],
  ["EEXIST", "alreadyExists"],
  ["EISDIR", "notAFile"],
  ["ENOTDIR", "notADirectory"],
  ["ENOTEMPTY", "notEmpty"],
  ["EACCES", "permissionDenied"],
  ["EPERM", "permissionDenied"],
  ["EROFS", "permissionDenied"],
  ["ENOSPC", "noSpace"],
  ["EDQUOT", "noSpace"],
]);
/** The system error code of `error`, e.g. `"ENOENT"`: Deno 1 only has some in the message. */
function codeOf(error) {
  if (!(error instanceof Error)) return void 0;
  return error.code ?? /^E[A-Z]+(?=: )/.exec(error.message)?.[0];
}
/** The error to throw for `error`, which the operation met at `path`. */
function toOperationError(error, operation, path, to) {
  if (error instanceof ForeignError) return error.error;
  if (error instanceof EntryError)
    return new FilesystemError({
      reason: error.reason,
      detail: error.detail,
      operation,
      path,
      to,
    });
  return new FilesystemError({
    reason: reasonByCode.get(codeOf(error)) ?? "other",
    operation,
    path,
    to,
    cause: error,
  });
}
// src/content.ts
/** How much of a file `stream` reads at once, in bytes. */
const PIECE_LENGTH = 65536;
/** Decodes a whole UTF-8 content, keeping a byte order mark as Node does. */
const decode = (bytes) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
/** The bytes of `content`: text encoded as UTF-8, or the bytes themselves. */
function encode(content) {
  if (typeof content === "string") return new TextEncoder().encode(content);
  if (content instanceof Uint8Array) return content;
  throw new TypeError("A file's content must be a string or a Uint8Array");
}
const isPieces = (content) => typeof content?.[Symbol.asyncIterator] === "function";
async function* encodePieces(pieces) {
  try {
    for await (const piece of pieces) yield encode(piece);
  } catch (error) {
    throw new ForeignError(error);
  }
}
/** What a backend writes for `content`: all its bytes, or its pieces. */
const toBytes = (content) => (isPieces(content) ? encodePieces(content) : encode(content));
async function* textPieces(pieces) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  for await (const piece of pieces) {
    const text = decoder.decode(piece, { stream: true });
    if (text !== "") yield text;
  }
  const end = decoder.decode();
  if (end !== "") yield end;
}
const withoutReturn = (line) => (line.endsWith("\r") ? line.slice(0, -1) : line);
async function* lines(pieces) {
  let started = [];
  for await (const text of textPieces(pieces)) {
    const [first, ...others] = text.split("\n");
    started.push(first);
    for (const next of others) {
      yield withoutReturn(started.join(""));
      started = [next];
    }
  }
  const last = started.join("");
  if (last !== "") yield withoutReturn(last);
}
/** Turns a file's bytes into the pieces each format streams. */
const streamAs = {
  text: textPieces,
  bytes: (pieces) => pieces,
  lines,
};
// src/validation.ts
const describe = (value) => (typeof value === "string" ? JSON.stringify(value) : String(value));
const list = (values) => {
  const quoted = values.map((value) => `"${value}"`);
  return `${quoted.slice(0, -1).join(", ")} or ${quoted[quoted.length - 1]}`;
};
/** @throws {TypeError} If `path` is not a string, or is empty. */
function assertPath(what, path) {
  if (typeof path !== "string" || path === "")
    throw new TypeError(`${what} must be a path: a string that isn't empty, not ${describe(path)}`);
}
/** @throws {TypeError} If `value` is not one of `allowed`. */
function assertOneOf(what, value, allowed) {
  if (!allowed.includes(value))
    throw new TypeError(`${what} must be ${list(allowed)}, not ${describe(value)}`);
}
/** @throws {TypeError} If `value` is not an object. */
function assertObject(what, value) {
  if (typeof value !== "object" || value === null)
    throw new TypeError(`${what} must be an object, not ${describe(value)}`);
}
/** Reads the option `name`, one of `allowed`, the first by default. */
function readChoice(operation, options, name, allowed) {
  if (options === void 0) return allowed[0];
  assertObject(`The ${operation} options`, options);
  const value = options[name];
  if (value === void 0) return allowed[0];
  assertOneOf(`The ${operation} option ${name}`, value, allowed);
  return value;
}
/** Reads the option `recursive`, `false` by default. */
function readRecursive(operation, options) {
  if (options === void 0) return false;
  assertObject(`The ${operation} options`, options);
  const { recursive = false } = options;
  if (typeof recursive !== "boolean")
    throw new TypeError(
      `The ${operation} option recursive must be a boolean, not ${describe(recursive)}`,
    );
  return recursive;
}
/**
 * Runs the function given to `method` on `options`.
 * @throws {TypeError} If `configure` is not a function, or returns something other than `options`.
 */
function configureWith(method, configure, options, example) {
  if (typeof configure !== "function")
    throw new TypeError(`${method}() takes a function, e.g. ${example}`);
  if (configure(options) !== options)
    throw new TypeError(
      `${method}() needs its function to return what it was given, e.g. ${example}`,
    );
  return options;
}
// src/filesystem-provider.ts
const byName = ({ name: a }, { name: b }) => (a < b ? -1 : 1);
/** Offers `backend`'s operations as a provider: checks their arguments and names their errors. */
function createProvider(backend, guard = () => {}) {
  const run = async (operation, action, path, to) => {
    try {
      guard(operation, path);
      return await action();
    } catch (error) {
      throw toOperationError(error, operation, path, to);
    }
  };
  async function* iterate(operation, path, open) {
    try {
      guard(operation, path);
      for await (const piece of open(path)) yield piece;
    } catch (error) {
      throw toOperationError(error, operation, path);
    }
  }
  return Object.freeze({
    file: Object.freeze({
      read: async (path, options) => {
        assertPath("The file.read path", path);
        const format = readChoice("file.read", options, "as", ["text", "bytes"]);
        const bytes = await run("file.read", () => backend.read(path), path);
        return format === "text" ? decode(bytes) : bytes;
      },
      stream: (path, options) => {
        assertPath("The file.stream path", path);
        const format = readChoice("file.stream", options, "as", ["text", "bytes", "lines"]);
        return {
          [Symbol.asyncIterator]: () =>
            streamAs[format](iterate("file.stream", path, (from) => backend.streamBytes(from)))[
              Symbol.asyncIterator
            ](),
        };
      },
      write: async (path, content, options) => {
        assertPath("The file.write path", path);
        const whenExists = readChoice("file.write", options, "whenExists", [
          "append",
          "replace",
          "throw",
        ]);
        const bytes = toBytes(content);
        await run("file.write", () => backend.write(path, bytes, whenExists), path);
      },
    }),
    directory: Object.freeze({
      create: async (path, options) => {
        assertPath("The directory.create path", path);
        const recursive = readRecursive("directory.create", options);
        await run("directory.create", () => backend.createDirectory(path, recursive), path);
      },
      list: async (path) => {
        assertPath("The directory.list path", path);
        return (await run("directory.list", () => backend.list(path), path)).sort(byName);
      },
      stream: (path) => {
        assertPath("The directory.stream path", path);
        return {
          [Symbol.asyncIterator]: () =>
            iterate("directory.stream", path, (from) => backend.streamItems(from)),
        };
      },
    }),
    entry: Object.freeze({
      getInfo: async (path) => {
        assertPath("The entry.getInfo path", path);
        return run("entry.getInfo", () => backend.getInfo(path), path);
      },
      move: async (from, to, options) => {
        assertPath("The entry.move source", from);
        assertPath("The entry.move destination", to);
        const whenExists = readChoice("entry.move", options, "whenExists", ["throw", "replace"]);
        await run("entry.move", () => backend.move(from, to, whenExists), from, to);
      },
      copy: async (from, to, options) => {
        assertPath("The entry.copy source", from);
        assertPath("The entry.copy destination", to);
        const recursive = readRecursive("entry.copy", options);
        const whenExists = readChoice("entry.copy", options, "whenExists", ["throw", "replace"]);
        await run("entry.copy", () => backend.copy(from, to, recursive, whenExists), from, to);
      },
      remove: async (path, options) => {
        assertPath("The entry.remove path", path);
        const recursive = readRecursive("entry.remove", options);
        const whenMissing = readChoice("entry.remove", options, "whenMissing", ["throw", "ignore"]);
        await run("entry.remove", () => backend.remove(path, recursive, whenMissing), path);
      },
    }),
  });
}
// src/initial-entries.ts
const ENTRIES_EXAMPLE = '(entries) => entries.withFile({ path: "hello.txt", content: "hello" })';
/** A path that starts from a root, or a drive on Windows. */
const ABSOLUTE = /^(?:[\\/]|[a-z]:)/i;
function assertInnerPath(what, path) {
  assertPath(what, path);
  const names = path.split(/[\\/]/).filter((name) => name !== "" && name !== ".");
  if (ABSOLUTE.test(path) || names.length === 0 || names.includes(".."))
    throw new TypeError(`${what} must lead inside the directory it is declared in, not "${path}"`);
}
var InitialEntries = class {
  declared = [];
  #readers;
  constructor(readers) {
    this.#readers = readers;
  }
  withFile(file) {
    assertObject("An initial file", file);
    const { path, content } = file;
    assertInnerPath("An initial file's path", path);
    const settings = this.#readers.file(file);
    this.declared.push({
      kind: "file",
      path,
      content: encode(content).slice(),
      settings,
    });
    return this;
  }
  withDirectory(directory, configure) {
    assertObject("An initial directory", directory);
    const { path } = directory;
    assertInnerPath("An initial directory's path", path);
    const settings = this.#readers.directory(directory);
    const entries =
      configure === void 0 ? [] : readEntries("withDirectory", configure, this.#readers);
    this.declared.push({
      kind: "directory",
      path,
      settings,
      entries,
    });
    return this;
  }
};
const readEntries = (method, configure, readers) =>
  configureWith(method, configure, new InitialEntries(readers), ENTRIES_EXAMPLE).declared;
/** Reads the arguments of `withInitialEntriesFor()`. */
function readInitialGroup(directory, configure, readers) {
  const starting = typeof directory === "string" ? { path: directory } : directory;
  assertObject("withInitialEntriesFor()'s directory", starting);
  const { path, whenMissing = "createWithParents" } = starting;
  assertPath("withInitialEntriesFor()'s directory", path);
  assertOneOf("withInitialEntriesFor()'s whenMissing", whenMissing, [
    "createWithParents",
    "create",
    "throw",
  ]);
  return {
    path,
    whenMissing,
    entries: readEntries("withInitialEntriesFor", configure, readers),
  };
}
/** Every directory above `path`, the closest first. */
function* parentsOf(path, { dirname }) {
  for (let at = path, up = dirname(at); up !== at; at = up, up = dirname(at)) yield up;
}
/**
 * Places the groups' entries, in order.
 * @throws {TypeError} If a path is declared twice, or inside a declared file.
 */
function planInitialEntries(groups, rules) {
  const steps = [];
  const kinds = /* @__PURE__ */ new Map();
  const place = (base, entries) => {
    for (const entry of entries) {
      const path = rules.resolve(base, entry.path);
      if (kinds.has(path)) throw new TypeError(`"${path}" is declared twice`);
      kinds.set(path, entry.kind);
      steps.push({
        ...entry,
        path,
      });
      if (entry.kind === "directory") place(path, entry.entries);
    }
  };
  for (const { path, whenMissing, entries } of groups) {
    const base = rules.resolve(path);
    steps.push({
      kind: "start",
      path: base,
      whenMissing,
    });
    place(base, entries);
  }
  for (const { kind, path } of steps) {
    const file = [...(kind === "start" ? [path] : []), ...parentsOf(path, rules)].find(
      (holder) => kinds.get(holder) === "file",
    );
    if (file !== void 0)
      throw new TypeError(`"${file}" is declared as a file: it can't hold entries`);
  }
  return steps;
}
/** @throws {EntryError} If a missing starting directory may not be created. */
function assertMayCreate(whenMissing, parentExists) {
  if (whenMissing === "throw") throw new EntryError("notFound");
  if (whenMissing === "create" && !parentExists)
    throw new EntryError("notFound", "its parent doesn't exist");
}
// src/permissions.ts
const rights = (bits) =>
  Object.freeze({
    read: (bits & 4) !== 0,
    write: (bits & 2) !== 0,
    execute: (bits & 1) !== 0,
  });
/** Reads a file mode's permissions, e.g. `0o644`. */
const permissionsOf = (mode) =>
  Object.freeze({
    owner: rights(mode >> 6),
    group: rights(mode >> 3),
    others: rights(mode),
  });
export {
  readInitialGroup as a,
  assertOneOf as c,
  PIECE_LENGTH as d,
  EntryError as f,
  toOperationError as g,
  errorReasons as h,
  planInitialEntries as i,
  assertPath as l,
  codeOf as m,
  assertMayCreate as n,
  createProvider as o,
  FilesystemError as p,
  parentsOf as r,
  assertObject as s,
  permissionsOf as t,
  configureWith as u,
};
