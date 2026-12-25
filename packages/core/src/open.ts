import { untilAborted } from "./abort.ts";
import type { IFileHandle } from "./filesystem.ts";
import { toBytes } from "./content.ts";
import { disposable } from "./disposable.ts";
import { EntryError } from "./errors.ts";
import type { FileContent, IDisposableStream, IOpenWritableFile } from "./types.ts";

const alreadyDisposed = (): EntryError => new EntryError("other", "it is already disposed");

/**
 * A stream of what `open` gives, which each loop calls as it starts; loops stop once `signal` is
 * aborted. `toError` names the errors.
 */
export function createStream<T>(
  open: () => AsyncGenerator<T>,
  signal: AbortSignal | undefined,
  toError: (error: unknown) => unknown,
): IDisposableStream<T> {
  const loops: AsyncGenerator<T>[] = [];
  let disposing: Promise<unknown> | undefined;
  return Object.freeze({
    [Symbol.asyncIterator]: () => {
      if (disposing !== undefined) throw toError(alreadyDisposed());
      const loop = signal === undefined ? open() : untilAborted(open(), signal);
      loops.push(loop);
      return loop;
    },
    ...disposable(async () => {
      disposing ??= Promise.all(loops.map((loop) => loop.return(undefined)));
      await disposing;
    }),
  });
}

/** What a file kept open needs from the operation that opens it. */
export interface IWritableFileSource {
  readonly open: () => Promise<IFileHandle>;
  /** Runs one step of the operation, which may be declared to fail, and names its errors. */
  readonly run: (step: () => Promise<void>) => Promise<void>;
  readonly signal: AbortSignal | undefined;
  /** Names an error met outside `run`. */
  readonly toError: (error: unknown) => unknown;
}

/** A file opened by its first use, and written to in the order of the calls. */
export function createWritableFile({
  open,
  run,
  signal,
  toError,
}: IWritableFileSource): IOpenWritableFile {
  let handle: IFileHandle | undefined;
  let used = false;
  let disposing: Promise<void> | undefined;
  let last: Promise<unknown> = Promise.resolve();

  /** Runs `step` once the ones before it are over, whether they worked or not. */
  const enqueue = (step: () => Promise<void>): Promise<void> => {
    const current = last.then(step);
    last = current.catch(() => {});
    return current;
  };

  const finish = async (): Promise<void> => {
    if (handle !== undefined) {
      await handle.dispose().catch((error: unknown) => Promise.reject(toError(error)));
    } else if (!used && !signal?.aborted) {
      // Never written to: still creates or empties the file, as writing nothing to it would.
      await run(async () => (await open()).dispose());
    }
  };

  return Object.freeze({
    write: async (content: FileContent): Promise<void> => {
      const bytes = toBytes(content, signal);
      if (disposing !== undefined) throw toError(alreadyDisposed());
      used = true;
      await enqueue(async () => {
        signal?.throwIfAborted();
        await run(async () => {
          handle ??= await open();
          await handle.write(bytes);
        });
      });
    },
    ...disposable(() => (disposing ??= enqueue(finish))),
  });
}
