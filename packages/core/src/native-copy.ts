import type { Stats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { assertNotAborted } from "./abort.ts";
import { PIECE_LENGTH } from "./content.ts";
import { codeOf, EntryError } from "./errors.ts";
import type { INodeModules } from "./node-modules.ts";

/** The codes telling that the system has no such call here, not that the call failed. */
const UNSUPPORTED: ReadonlySet<unknown> = new Set(["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]);

/** Tells whether `error` means that the system can't do it here, so that another way may work. */
export const isUnsupported = (error: unknown): boolean => UNSUPPORTED.has(codeOf(error));

/** Tells whether `error` means that there is nothing at the path. */
export const isMissing = (error: unknown): boolean => codeOf(error) === "ENOENT";

/** Turns the error of a path where there is nothing into `undefined`. */
export const undefinedIfMissing = (error: unknown): undefined => {
  if (!isMissing(error)) throw error;
};

/** Describes the entry at `path` itself, not following a link; `undefined` if there is none. */
export const lookUp = ({ fs }: INodeModules, path: string): Promise<Stats | undefined> =>
  fs.promises.lstat(path).catch(undefinedIfMissing);

/** Reads a file piece by piece; it is open only while the loop runs. */
export async function* readPieces({ fs }: INodeModules, path: string): AsyncGenerator<Uint8Array> {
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
export async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<void> {
  let written = 0;
  while (written < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, written, bytes.length - written, null);
    written += bytesWritten;
  }
}

/** @throws {EntryError} If `to` is the directory `from`, or inside it: the copy would never end. */
export async function assertOutside(
  { fs: { promises: fs }, path }: INodeModules,
  from: string,
  to: string,
): Promise<void> {
  const source = await fs.realpath(from);
  const target = path.resolve(to);
  const real =
    (await fs.realpath(target).catch(undefinedIfMissing)) ??
    path.join(await fs.realpath(path.dirname(target)), path.basename(target));
  const inside = source.endsWith(path.sep) ? source : `${source}${path.sep}`;
  if (`${real}${path.sep}`.startsWith(inside)) {
    throw new EntryError("other", "a directory can't go inside itself");
  }
}

/** How to copy: over existing files or not, keeping dates or not, and until when. */
export interface ICopyOptions {
  readonly replace: boolean;
  readonly keepDates: boolean;
  readonly signal: AbortSignal | undefined;
}

/** Copies the entry `stats` describes: links as links, directories with all they hold. */
export async function copyEntry(
  node: INodeModules,
  from: string,
  to: string,
  stats: Stats,
  options: ICopyOptions,
): Promise<void> {
  assertNotAborted(options.signal);
  if (stats.isSymbolicLink()) return copyLink(node, from, to, options.replace);
  if (stats.isDirectory()) await copyDirectory(node, from, to, stats, options);
  else if (stats.isFile()) await copyFile(node, from, to, stats, options);
  else throw new EntryError("notAFile", `"${from}" is neither a file nor a directory`);
  if (options.keepDates) await node.fs.promises.utimes(to, stats.atime, stats.mtime);
}

async function copyLink(
  { fs: { promises: fs } }: INodeModules,
  from: string,
  to: string,
  replace: boolean,
): Promise<void> {
  if (replace) await fs.rm(to, { force: true });
  await fs.symlink(await fs.readlink(from), to);
}

async function copyDirectory(
  node: INodeModules,
  from: string,
  to: string,
  stats: Stats,
  options: ICopyOptions,
): Promise<void> {
  const fs = node.fs.promises;
  // Listed first: the copy may add to the directory it copies.
  const names = await fs.readdir(from);
  const created = await makeDirectory(node, to, options.replace);
  for (const name of names) {
    const source = node.path.join(from, name);
    await copyEntry(node, source, node.path.join(to, name), await fs.lstat(source), options);
  }
  // Last: the permissions may forbid adding entries.
  if (created) await fs.chmod(to, stats.mode);
}

/** Creates the directory a copy fills, private until it is complete; `false` if it exists. */
async function makeDirectory(
  { fs: { promises: fs } }: INodeModules,
  path: string,
  acceptExisting: boolean,
): Promise<boolean> {
  try {
    await fs.mkdir(path, { mode: 0o700 });
    return true;
  } catch (error) {
    if (!acceptExisting || codeOf(error) !== "EEXIST") throw error;
  }
  if ((await fs.stat(path)).isDirectory()) return false;
  throw new EntryError("notADirectory", `"${path}" is in the way`);
}

async function copyFile(
  node: INodeModules,
  from: string,
  to: string,
  stats: Stats,
  { replace, signal }: ICopyOptions,
): Promise<void> {
  if (replace) return replaceFile(node, from, to, stats, signal);
  const fs = node.fs.promises;
  // Creates the file first, which fails if it exists: Deno 1 gets COPYFILE_EXCL wrong.
  await (await fs.open(to, "wx", 0o600)).close();
  try {
    await copyContent(node, from, to, stats, signal);
  } catch (error) {
    await fs.rm(to, { force: true });
    throw error;
  }
}

async function replaceFile(
  node: INodeModules,
  from: string,
  to: string,
  stats: Stats,
  signal: AbortSignal | undefined,
): Promise<void> {
  const fs = node.fs.promises;
  const existing = await fs.realpath(to).catch(undefinedIfMissing);
  // Bun 1.1 and Deno 1 empty a file copied onto itself.
  if (existing !== undefined && existing === (await fs.realpath(from))) return;
  await copyContent(node, from, to, stats, signal);
}

async function copyContent(
  node: INodeModules,
  from: string,
  to: string,
  stats: Stats,
  signal: AbortSignal | undefined,
): Promise<void> {
  try {
    await node.fs.promises.copyFile(from, to);
  } catch (error) {
    if (!isUnsupported(error)) throw error;
    await copyByPieces(node, from, to, stats, signal);
  }
}

async function copyByPieces(
  node: INodeModules,
  from: string,
  to: string,
  stats: Stats,
  signal: AbortSignal | undefined,
): Promise<void> {
  const fs = node.fs.promises;
  const handle = await fs.open(to, "w", 0o600);
  try {
    for await (const piece of readPieces(node, from)) {
      assertNotAborted(signal);
      await writeAll(handle, piece);
    }
    await fs.chmod(to, stats.mode);
  } catch (error) {
    await fs.unlink(to); // Half a file is worse than none.
    throw error;
  } finally {
    await handle.close();
  }
}

/** Moves by copying, then removing the original, for entries the system can't rename. */
export async function moveByCopy(
  node: INodeModules,
  from: string,
  to: string,
  replace: boolean,
  signal: AbortSignal | undefined,
): Promise<void> {
  const stats = await node.fs.promises.lstat(from);
  if (replace) await makeRoom(node, to, stats);
  await copyEntry(node, from, to, stats, { replace, keepDates: true, signal });
  await node.fs.promises.rm(from, { recursive: true });
}

/** Does what rename does: a file replaces a file, and a directory only an empty directory. */
async function makeRoom(node: INodeModules, path: string, moved: Stats): Promise<void> {
  const existing = await lookUp(node, path);
  if (existing === undefined) return;
  if (existing.isDirectory()) {
    if (!moved.isDirectory()) throw new EntryError("notAFile");
    await node.fs.promises.rmdir(path);
  } else if (moved.isDirectory()) {
    throw new EntryError("notADirectory");
  }
}
