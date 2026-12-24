import type { IAbortableOptions } from "./types.ts";

const describe = (value: unknown): string =>
  typeof value === "string" ? JSON.stringify(value) : String(value);

const list = (values: readonly string[]): string => {
  const quoted = values.map((value) => `"${value}"`);
  return `${quoted.slice(0, -1).join(", ")} or ${quoted[quoted.length - 1]}`;
};

/** @throws {TypeError} If `path` is not a string, or is empty. */
export function assertPath(what: string, path: unknown): asserts path is string {
  if (typeof path !== "string" || path === "") {
    throw new TypeError(`${what} must be a path: a string that isn't empty, not ${describe(path)}`);
  }
}

/** @throws {TypeError} If `value` is not one of `allowed`. */
export function assertOneOf<T extends string>(
  what: string,
  value: unknown,
  allowed: readonly T[],
): asserts value is T {
  if (!allowed.includes(value as T)) {
    throw new TypeError(`${what} must be ${list(allowed)}, not ${describe(value)}`);
  }
}

/** @throws {TypeError} If `value` is not an object. */
export function assertObject(what: string, value: unknown): asserts value is object {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`${what} must be an object, not ${describe(value)}`);
  }
}

/** Reads the option `name`, one of `allowed`, the first by default. */
export function readChoice<T extends string>(
  operation: string,
  options: object | undefined,
  name: string,
  allowed: readonly [T, ...T[]],
): T {
  if (options === undefined) return allowed[0];
  assertObject(`The ${operation} options`, options);
  const value = (options as Record<string, unknown>)[name];
  if (value === undefined) return allowed[0];
  assertOneOf(`The ${operation} option ${name}`, value, allowed);
  return value;
}

/** Reads the option `name`, a boolean, `false` by default. */
export function readFlag(operation: string, options: object | undefined, name: string): boolean {
  if (options === undefined) return false;
  assertObject(`The ${operation} options`, options);
  const { [name]: value = false } = options as Record<string, unknown>;
  if (typeof value !== "boolean") {
    throw new TypeError(
      `The ${operation} option ${name} must be a boolean, not ${describe(value)}`,
    );
  }
  return value;
}

/** Reads the option `signal`, whether it is already aborted or not. */
export function readSignal(
  operation: string,
  options: IAbortableOptions | undefined,
): AbortSignal | undefined {
  if (options === undefined) return undefined;
  assertObject(`The ${operation} options`, options);
  const { signal } = options;
  // Not instanceof: test environments such as jsdom bring their own AbortSignal.
  if (signal !== undefined && typeof signal?.throwIfAborted !== "function") {
    throw new TypeError(
      `The ${operation} option signal must be an AbortSignal, not ${describe(signal)}`,
    );
  }
  return signal;
}

/**
 * Runs the function given to `method` on `options`.
 * @throws {TypeError} If `configure` is not a function, or returns something other than `options`.
 */
export function configureWith<T extends object>(
  method: string,
  configure: unknown,
  options: T,
  example: string,
): T {
  if (typeof configure !== "function") {
    throw new TypeError(`${method}() takes a function, e.g. ${example}`);
  }
  if (configure(options) !== options) {
    throw new TypeError(
      `${method}() needs its function to return what it was given, e.g. ${example}`,
    );
  }
  return options;
}
