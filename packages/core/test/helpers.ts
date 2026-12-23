import { expect } from "vite-plus/test";
import {
  FilesystemError,
  type FilesystemErrorReason,
  type FilesystemOperation,
} from "../src/index.ts";

/** Collects everything an async iterable gives. */
export async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = [];
  for await (const item of items) collected.push(item);
  return collected;
}

/** Gives `pieces` one at a time, as a stream would. */
export async function* piecesOf<T>(...pieces: T[]): AsyncGenerator<T> {
  yield* pieces;
}

/** The error `action` throws or rejects with: fails the test if there is none. */
export async function errorOf(action: () => unknown): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected an error");
}

/** Checks `action` fails with a `FilesystemError` for `reason`, and returns the error. */
export async function expectFailure(
  action: () => unknown,
  reason: FilesystemErrorReason,
  operation: FilesystemOperation,
): Promise<FilesystemError> {
  const error = await errorOf(action);
  expect(error).toBeInstanceOf(FilesystemError);
  expect(error).toMatchObject({ reason, operation });
  return error as FilesystemError;
}
