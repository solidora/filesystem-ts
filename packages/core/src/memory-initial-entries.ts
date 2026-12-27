import { toOperationError } from "./errors.ts";
import { assertMayCreate, type InitialStep, type IPathRules } from "./initial-entries.ts";
import { MemoryFilesystem } from "./memory-filesystem.ts";

/** What a filesystem in memory starts from. */
export interface IMemoryStart {
  readonly rules: IPathRules;
  /** Exists at first, with its ancestors. */
  readonly currentDirectory: string;
  /** `settings` are read as an `IInitialState`. */
  readonly steps: readonly InitialStep<object, object>[];
  /** Dates the changes, read once for each, and once for all the initial entries. */
  readonly timestampNow: () => number;
}

/** Does what `step` says on `filesystem`. */
function applyStep(
  filesystem: MemoryFilesystem,
  step: InitialStep<object, object>,
  { dirname }: IPathRules,
): void {
  if (step.kind === "file") {
    filesystem.ensureDirectory(dirname(step.path));
    filesystem.addFile(step.path, step.content, step.settings);
  } else if (step.kind === "directory") {
    filesystem.ensureDirectory(step.path, step.settings);
  } else {
    if (!filesystem.has(step.path)) {
      assertMayCreate(step.whenMissing, filesystem.has(dirname(step.path)));
    }
    filesystem.ensureDirectory(step.path);
  }
}

/**
 * Creates a filesystem in memory that holds the initial entries.
 * @throws {FilesystemError} If a starting directory is missing, and may not be created.
 */
export function startMemoryFilesystem({
  rules,
  currentDirectory,
  steps,
  timestampNow,
}: IMemoryStart): MemoryFilesystem {
  // The initial entries are all from the same moment.
  const started = timestampNow();
  let now = (): number => started;
  const filesystem = new MemoryFilesystem(rules, () => now());
  filesystem.ensureDirectory(currentDirectory);
  for (const step of steps) {
    try {
      applyStep(filesystem, step, rules);
    } catch (error) {
      throw toOperationError(error, "directory.create", step.path);
    }
  }
  now = timestampNow;
  return filesystem;
}
