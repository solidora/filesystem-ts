import type { Stats } from "node:fs";
import { codeOf, EntryError, toOperationError } from "./errors.ts";
import { assertMayCreate, ancestorsOf, type InitialStep } from "./initial-entries.ts";
import type { INodeModules } from "./node-modules.ts";

/**
 * What to do when an initial file is already on the disk: `"throw"`, `"keep"` it as it is, or
 * `"replace"` its content.
 */
export type ExistingFileBehavior = "throw" | "keep" | "replace";

/**
 * What to do when an initial directory is already on the disk: `"throw"`, or `"keep"` it with its
 * content and add its missing entries.
 */
export type ExistingDirectoryBehavior = "throw" | "keep";

/** What an entry declared: `undefined` leaves it to `withExistingEntries()`. */
export interface INativeSettings<TBehavior> {
  readonly whenExists: TBehavior | undefined;
}

/** What to do with existing entries that don't say it themselves. */
export interface IExistingDefaults {
  readonly file: ExistingFileBehavior;
  readonly directory: ExistingDirectoryBehavior;
}

type NativeStep = InitialStep<
  INativeSettings<ExistingFileBehavior>,
  INativeSettings<ExistingDirectoryBehavior>
>;

type EntryStep = Exclude<NativeStep, { kind: "start" }>;
type StartStep = Extract<NativeStep, { kind: "start" }>;

const operationOf = ({ kind }: NativeStep): "file.write" | "directory.create" =>
  kind === "file" ? "file.write" : "directory.create";

/** Runs `action`; `undefined` if it throws the system error `code`. */
function ignoring<T>(code: string | undefined, action: () => T): T | undefined {
  try {
    return action();
  } catch (error) {
    if (code === undefined || codeOf(error) !== code) throw error;
    return undefined;
  }
}

function assertSameKind({ kind }: NativeStep, found: Stats): void {
  if (kind === "file") {
    if (!found.isFile()) throw new EntryError("notAFile");
  } else if (!found.isDirectory()) {
    throw new EntryError("notADirectory");
  }
}

/** Writes initial entries to the disk, at once: `create()` returns a provider that is ready. */
export class InitialEntriesWriter {
  readonly #node: INodeModules;
  readonly #defaults: IExistingDefaults;

  constructor(node: INodeModules, defaults: IExistingDefaults) {
    this.#node = node;
    this.#defaults = defaults;
  }

  /** @throws {FilesystemError} Before writing anything if the disk doesn't allow the steps. */
  write(steps: readonly NativeStep[]): void {
    const planned = new Set<string>();
    for (const step of steps) {
      this.#attempt(step, () => this.#check(step, planned));
      for (const path of [step.path, ...ancestorsOf(step.path, this.#node.path)]) planned.add(path);
    }
    for (const step of steps) this.#attempt(step, () => this.#apply(step));
  }

  #attempt(step: NativeStep, action: () => void): void {
    try {
      action();
    } catch (error) {
      throw toOperationError(error, operationOf(step), step.path);
    }
  }

  #behaviorOf(step: EntryStep): ExistingFileBehavior {
    return step.settings.whenExists ?? this.#defaults[step.kind];
  }

  /** Checks what `step` finds on the disk, `planned` being what the steps before it create. */
  #check(step: NativeStep, planned: ReadonlySet<string>): void {
    const found = this.#lookUp(step.path);
    if (found !== undefined) assertSameKind(step, found);
    if (step.kind === "start") this.#checkStart(step, planned);
    else this.#checkEntry(step, found !== undefined);
  }

  #checkEntry(step: EntryStep, exists: boolean): void {
    if (exists && this.#behaviorOf(step) === "throw") throw new EntryError("alreadyExists");
  }

  #checkStart({ path, whenMissing }: StartStep, planned: ReadonlySet<string>): void {
    const exists = (at: string): boolean => planned.has(at) || this.#lookUp(at) !== undefined;
    if (!exists(path)) assertMayCreate(whenMissing, exists(this.#node.path.dirname(path)));
  }

  #apply(step: NativeStep): void {
    if (step.kind === "file") this.#writeFile(step);
    else this.#node.fs.mkdirSync(step.path, { recursive: true });
  }

  #writeFile(step: Extract<NativeStep, { kind: "file" }>): void {
    const { fs, path } = this.#node;
    fs.mkdirSync(path.dirname(step.path), { recursive: true });
    const behavior = this.#behaviorOf(step);
    const flag = behavior === "replace" ? "w" : "wx";
    const accepted = behavior === "keep" ? "EEXIST" : undefined;
    ignoring(accepted, () => fs.writeFileSync(step.path, step.content, { flag }));
  }

  #lookUp(path: string): Stats | undefined {
    return ignoring("ENOENT", () => this.#node.fs.statSync(path));
  }
}
