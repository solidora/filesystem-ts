import { encode } from "./content.ts";
import { EntryError } from "./errors.ts";
import { assertObject, assertOneOf, assertPath, configureWith } from "./validation.ts";

/** A file `withInitialEntriesFor()` declares. */
export interface IInitialFile {
  /** Relative to the directory it is declared in, e.g. `"hello.txt"`. */
  readonly path: string;
  /** The content: text, written as UTF-8, or bytes. */
  readonly content: string | Uint8Array;
}

/** A directory `withInitialEntriesFor()` declares. */
export interface IInitialDirectory {
  /** Relative to the directory it is declared in, e.g. `"pictures"`. */
  readonly path: string;
}

/**
 * Declares the files and directories of one directory. Missing ancestors are created, and declaring
 * a path twice throws. Each mode sets what a file and a directory accept; a function typed
 * `(entries: IInitialEntries) => IInitialEntries` declares entries for both modes.
 */
export interface IInitialEntries<
  TFile extends IInitialFile = IInitialFile,
  TDirectory extends IInitialDirectory = IInitialDirectory,
> {
  /**
   * Declares a file.
   * @throws {TypeError} If `file` is invalid, e.g. its path is absolute or leaves the directory.
   */
  withFile(file: TFile): IInitialEntries<TFile, TDirectory>;
  /**
   * Declares a directory, and with `configure` its own entries, e.g.
   * `(entries) => entries.withFile({ path: "a.txt", content: "a" })`.
   * @throws {TypeError} If `directory` is invalid, or `configure` is not a function returning the
   * entries it was given.
   */
  withDirectory(
    directory: TDirectory,
    configure?: (entries: IInitialEntries<TFile, TDirectory>) => IInitialEntries<TFile, TDirectory>,
  ): IInitialEntries<TFile, TDirectory>;
}

/**
 * What to do when the starting directory doesn't exist yet: `"createWithAncestors"` also creates its
 * missing ancestors, `"create"` creates it alone and throws if its parent is missing, `"throw"`
 * creates nothing and throws. What earlier `withInitialEntriesFor()` calls declare exists.
 */
export type MissingDirectoryBehavior = "createWithAncestors" | "create" | "throw";

/** The directory `withInitialEntriesFor()` declares the entries of. */
export interface IStartingDirectory {
  /** Absolute, or relative to the current directory. */
  readonly path: string;
  /** What to do when the directory doesn't exist. Default `"createWithAncestors"`. */
  readonly whenMissing?: MissingDirectoryBehavior;
}

/** What a mode keeps of each declaration, besides its path and content: throws if it is invalid. */
export interface IDeclarationReaders<TFile, TDirectory> {
  file(file: object): TFile;
  directory(directory: object): TDirectory;
}

interface IDeclaredFile<TFile> {
  readonly kind: "file";
  readonly path: string;
  readonly content: Uint8Array;
  readonly settings: TFile;
}

interface IDeclaredDirectory<TFile, TDirectory> {
  readonly kind: "directory";
  readonly path: string;
  readonly settings: TDirectory;
  readonly entries: readonly DeclaredEntry<TFile, TDirectory>[];
}

type DeclaredEntry<TFile, TDirectory> =
  | IDeclaredFile<TFile>
  | IDeclaredDirectory<TFile, TDirectory>;

/** One `withInitialEntriesFor()` call. */
export interface IInitialGroup<TFile, TDirectory> {
  readonly path: string;
  readonly whenMissing: MissingDirectoryBehavior;
  readonly entries: readonly DeclaredEntry<TFile, TDirectory>[];
}

const ENTRIES_EXAMPLE = '(entries) => entries.withFile({ path: "hello.txt", content: "hello" })';

/** A path that starts from a root, or a drive on Windows. */
const ABSOLUTE = /^(?:[\\/]|[a-z]:)/i;

function assertInnerPath(what: string, path: unknown): asserts path is string {
  assertPath(what, path);
  const names = path.split(/[\\/]/).filter((name) => name !== "" && name !== ".");
  if (ABSOLUTE.test(path) || names.length === 0 || names.includes("..")) {
    throw new TypeError(`${what} must lead inside the directory it is declared in, not "${path}"`);
  }
}

class InitialEntries<TFile, TDirectory> {
  readonly declared: DeclaredEntry<TFile, TDirectory>[] = [];
  readonly #readers: IDeclarationReaders<TFile, TDirectory>;

  constructor(readers: IDeclarationReaders<TFile, TDirectory>) {
    this.#readers = readers;
  }

  withFile(file: IInitialFile): this {
    assertObject("An initial file", file);
    const { path, content } = file;
    assertInnerPath("An initial file's path", path);
    const settings = this.#readers.file(file);
    this.declared.push({ kind: "file", path, content: encode(content).slice(), settings });
    return this;
  }

  withDirectory(directory: IInitialDirectory, configure?: unknown): this {
    assertObject("An initial directory", directory);
    const { path } = directory;
    assertInnerPath("An initial directory's path", path);
    const settings = this.#readers.directory(directory);
    const entries =
      configure === undefined ? [] : readEntries("withDirectory", configure, this.#readers);
    this.declared.push({ kind: "directory", path, settings, entries });
    return this;
  }
}

const readEntries = <TFile, TDirectory>(
  method: string,
  configure: unknown,
  readers: IDeclarationReaders<TFile, TDirectory>,
): readonly DeclaredEntry<TFile, TDirectory>[] => [
  // Copied: what the function was given may be kept, and changed later.
  ...configureWith(method, configure, new InitialEntries(readers), ENTRIES_EXAMPLE).declared,
];

/** Reads the arguments of `withInitialEntriesFor()`. */
export function readInitialGroup<TFile, TDirectory>(
  directory: unknown,
  configure: unknown,
  readers: IDeclarationReaders<TFile, TDirectory>,
): IInitialGroup<TFile, TDirectory> {
  const starting = typeof directory === "string" ? { path: directory } : directory;
  assertObject("withInitialEntriesFor()'s directory", starting);
  const { path, whenMissing = "createWithAncestors" } = starting as Partial<IStartingDirectory>;
  assertPath("withInitialEntriesFor()'s directory", path);
  assertOneOf("withInitialEntriesFor()'s whenMissing", whenMissing, [
    "createWithAncestors",
    "create",
    "throw",
  ]);
  return { path, whenMissing, entries: readEntries("withInitialEntriesFor", configure, readers) };
}

/** The part of `node:path` placing the entries needs. */
export interface IPathRules {
  readonly resolve: (...paths: string[]) => string;
  readonly dirname: (path: string) => string;
}

/** One thing to do to put the initial entries in place, with its absolute path. */
export type InitialStep<TFile, TDirectory> =
  | {
      readonly kind: "start";
      readonly path: string;
      readonly whenMissing: MissingDirectoryBehavior;
    }
  | { readonly kind: "directory"; readonly path: string; readonly settings: TDirectory }
  | {
      readonly kind: "file";
      readonly path: string;
      readonly content: Uint8Array;
      readonly settings: TFile;
    };

/** Every directory above `path`, the closest first. */
export function* ancestorsOf(path: string, { dirname }: IPathRules): Generator<string> {
  for (let at = path, up = dirname(at); up !== at; at = up, up = dirname(at)) yield up;
}

/**
 * Places the groups' entries, in order.
 * @throws {TypeError} If a path is declared twice, or inside a declared file.
 */
export function planInitialEntries<TFile, TDirectory>(
  groups: readonly IInitialGroup<TFile, TDirectory>[],
  rules: IPathRules,
): InitialStep<TFile, TDirectory>[] {
  const steps: InitialStep<TFile, TDirectory>[] = [];
  const kinds = new Map<string, "file" | "directory">();

  const place = (base: string, entries: readonly DeclaredEntry<TFile, TDirectory>[]): void => {
    for (const entry of entries) {
      const path = rules.resolve(base, entry.path);
      if (kinds.has(path)) throw new TypeError(`"${path}" is declared twice`);
      kinds.set(path, entry.kind);
      steps.push({ ...entry, path });
      if (entry.kind === "directory") place(path, entry.entries);
    }
  };
  for (const { path, whenMissing, entries } of groups) {
    const base = rules.resolve(path);
    steps.push({ kind: "start", path: base, whenMissing });
    place(base, entries);
  }

  for (const { kind, path } of steps) {
    const holders = [...(kind === "start" ? [path] : []), ...ancestorsOf(path, rules)];
    const file = holders.find((holder) => kinds.get(holder) === "file");
    if (file !== undefined) {
      throw new TypeError(`"${file}" is declared as a file: it can't hold entries`);
    }
  }
  return steps;
}

/** @throws {EntryError} If a missing starting directory may not be created. */
export function assertMayCreate(
  whenMissing: MissingDirectoryBehavior,
  parentExists: boolean,
): void {
  if (whenMissing === "throw") throw new EntryError("notFound");
  if (whenMissing === "create" && !parentExists) {
    throw new EntryError("notFound", "its parent doesn't exist");
  }
}
