/*
 * Shared smoke checks: plain code, no test framework, so the same scenarios run on every runtime
 * and module format the package supports. Each scenario exports `done`, a promise settling once
 * its steps have run, as the shared runtime-floor workflow expects: Workers and browsers await
 * it; on Node, Bun and Deno a failed scenario leaves it rejected and unhandled, which exits
 * non-zero.
 */

import type {
  BrowserEntryInfo,
  EntryInfo,
  FilesystemError,
  FilesystemErrorReason,
  IFilesystemProvider,
} from "@solidora/filesystem";

export function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`smoke check failed: ${message}`);
}

/** Checks `run` throws an error of class `type`. */
export function checkThrows(
  run: () => unknown,
  type: abstract new (...args: never[]) => Error,
  what: string,
): void {
  let outcome: unknown;
  try {
    run();
  } catch (error) {
    outcome = error;
  }
  check(outcome instanceof type, `${what}: expected a ${type.name}, got ${String(outcome)}`);
}

/** Runs the steps in order, naming the failed step in its error: export the result as `done`. */
export async function scenario(steps: Record<string, () => void | Promise<void>>): Promise<void> {
  for (const [name, step] of Object.entries(steps)) {
    try {
      await Promise.resolve().then(step);
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
  }
}

/** Checks `run` rejects with a `FilesystemError` for `reason`. */
export async function checkRejects(
  run: () => Promise<unknown>,
  reason: FilesystemErrorReason,
  what: string,
): Promise<void> {
  const outcome = await run().catch((error: unknown) => error);
  check(
    outcome instanceof Error && (outcome as FilesystemError).reason === reason,
    `${what}: expected ${reason}, got ${String(outcome)}`,
  );
}

/** Goes through every operation, in the new directory `root`. */
export async function checkSteps(
  { file, directory, entry }: IFilesystemProvider<EntryInfo | BrowserEntryInfo>,
  root: string,
  hasPermissions = true,
): Promise<void> {
  const namesIn = async (path: string): Promise<string> =>
    (await directory.list(path)).map(({ name }) => name).join();

  await directory.create(`${root}/a/b`, { withAncestors: true });
  await directory.create(`${root}/a/b`, { whenExists: "keep" });
  await file.write(`${root}/a/text`, "one\n");
  await file.write(`${root}/a/text`, "twé");
  check((await file.read(`${root}/a/text`)) === "one\ntwé", "write appends, read decodes");
  const bytes = await file.read(`${root}/a/text`, { as: "bytes" });
  check(bytes.length === 8 && bytes[0] === 0x6f, "read bytes");
  const lines: string[] = [];
  for await (const line of file.streamRead(`${root}/a/text`, { as: "lines" })) lines.push(line);
  check(lines.join("|") === "one|twé", `stream lines: got ${lines.join("|")}`);

  const large = "0123456789".repeat(20_000);
  await file.write(`${root}/large`, large);
  await file.write(`${root}/piped`, file.streamRead(`${root}/large`, { as: "bytes" }));
  check((await file.read(`${root}/piped`)) === large, "write a stream");
  for await (const piece of file.streamRead(`${root}/large`)) {
    check(large.startsWith(piece), "first piece");
    break;
  }

  const opened = file.streamWrite(`${root}/report`, { whenExists: "throw" });
  await opened.write("one\n");
  await opened.write(file.streamRead(`${root}/large`));
  await opened[Symbol.asyncDispose]();
  check((await file.read(`${root}/report`)) === `one\n${large}`, "keep a file open to write to it");
  const report = file.streamRead(`${root}/report`, { as: "lines" });
  const rows = report[Symbol.asyncIterator]();
  check((await rows.next()).value === "one", "take a line by hand");
  await report[Symbol.asyncDispose]();
  check((await rows.next()).done === true, "dispose of a stream");
  await entry.remove(`${root}/report`);

  await entry.copy(`${root}/a/text`, `${root}/a/text`, { whenExists: "replace" });
  await entry.copy(`${root}/a/text`, `${root}/large-copy`);
  await entry.copy(`${root}/large`, `${root}/large-copy`, { whenExists: "replace" });
  check((await file.read(`${root}/a/text`)) === "one\ntwé", "copy a file onto itself");
  check((await file.read(`${root}/large-copy`)) === large, "copy over a file");
  await entry.remove(`${root}/large-copy`);

  const info = await entry.getInfo(`${root}/large`);
  check(info.kind === "file" && info.size === large.length, "getInfo");
  check(info.permissions?.owner.read === (hasPermissions || undefined), "permissions");

  await entry.copy(`${root}/a`, `${root}/copy`, { withDescendants: true });
  check((await namesIn(`${root}/copy`)) === "b,text", "copy");
  await entry.move(`${root}/copy`, `${root}/moved`);
  await entry.remove(`${root}/large`);
  await entry.remove(`${root}/piped`);
  check((await namesIn(root)) === "a,moved", "move and remove");
  const streamed: string[] = [];
  for await (const { name, kind } of directory.streamList(root)) streamed.push(`${name}:${kind}`);
  check(streamed.toSorted().join() === "a:directory,moved:directory", "stream a directory");

  const controller = new AbortController();
  const { signal } = controller;
  check((await file.read(`${root}/a/text`, { signal })) === "one\ntwé", "read with a signal");
  const seen: string[] = [];
  const stopped = async (): Promise<void> => {
    for await (const line of file.streamRead(`${root}/a/text`, { as: "lines", signal })) {
      seen.push(line);
      controller.abort("stop");
    }
  };
  for (const run of [stopped, () => file.read(`${root}/a/text`, { signal })]) {
    const error = await run().then(
      () => undefined,
      (reason: unknown) => reason,
    );
    check(error === "stop", `abort: got ${String(error)}`);
  }
  check(seen.join() === "one", "abort a loop");

  const failures: [FilesystemErrorReason, () => Promise<unknown>][] = [
    ["notFound", () => file.read(`${root}/missing`)],
    ["notAFile", () => file.read(`${root}/a`)],
    ["notADirectory", () => directory.list(`${root}/a/text`)],
    ["alreadyExists", () => directory.create(`${root}/a`)],
    ["alreadyExists", () => directory.create(`${root}/a/text`, { whenExists: "keep" })],
    ["alreadyExists", () => file.write(`${root}/a/text`, "", { whenExists: "throw" })],
    ["alreadyExists", () => entry.copy(`${root}/a/text`, `${root}/moved/text`)],
    ["alreadyExists", () => entry.move(`${root}/a/text`, `${root}/moved/text`)],
    ["notAFile", () => entry.move(`${root}/a/text`, `${root}/moved`, { whenExists: "replace" })],
    ["notEmpty", () => entry.remove(`${root}/a`)],
    ["other", () => entry.copy(`${root}/a`, `${root}/a/b/c`, { withDescendants: true })],
  ];
  for (const [reason, run] of failures) await checkRejects(run, reason, run.toString());
  await entry.remove(root, { withDescendants: true });
  await entry.remove(root, { whenMissing: "ignore" });
}
