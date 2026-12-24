import { ForeignError } from "./errors.ts";

/**
 * Stops an operation between two steps once `signal` is aborted.
 * @throws {ForeignError} The signal's reason, which the provider throws as is.
 */
export function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ForeignError(signal.reason);
}

/** The next step of `iterator`, unless `signal` is aborted first: a step may never come. */
const nextUntilAborted = <T>(
  iterator: AsyncIterator<T>,
  signal: AbortSignal,
): Promise<IteratorResult<T>> =>
  new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    const step = Promise.resolve(iterator.next());
    signal.addEventListener("abort", abort, { once: true });
    void step.then(resolve, reject).then(() => signal.removeEventListener("abort", abort));
  });

/** Closes `iterator`. While a step is pending, not awaited: it may hold the closing back forever. */
async function close(iterator: AsyncIterator<unknown>, idle: boolean): Promise<void> {
  const closed = Promise.resolve(iterator.return?.());
  if (idle) await closed;
  else closed.catch(() => {});
}

/** Gives `items` until `signal` is aborted: the loop then throws its reason, and closes `items`. */
export async function* untilAborted<T>(
  items: AsyncIterable<T>,
  signal: AbortSignal,
): AsyncGenerator<T> {
  const iterator = items[Symbol.asyncIterator]();
  let idle = true;
  try {
    for (;;) {
      signal.throwIfAborted();
      idle = false;
      const step = await nextUntilAborted(iterator, signal);
      if (step.done) return;
      idle = true;
      yield step.value;
    }
  } finally {
    if (idle || signal.aborted) await close(iterator, idle);
  }
}
