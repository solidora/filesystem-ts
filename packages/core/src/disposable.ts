import type { IAsyncDisposable } from "./types.ts";

/** Both ways to call `dispose`: by its name, and with `await using`. */
export const disposable = (dispose: () => Promise<void>): IAsyncDisposable => ({
  dispose,
  [Symbol.asyncDispose]: dispose,
});
