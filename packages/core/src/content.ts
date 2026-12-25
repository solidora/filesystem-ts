import { untilAborted } from "./abort.ts";
import { ForeignError } from "./errors.ts";
import type { FileContent, FileStreamFormat } from "./types.ts";

/** How much of a file `streamRead` reads at once, in bytes. */
export const PIECE_LENGTH = 65_536;

/** Decodes a whole UTF-8 content, keeping a byte order mark as Node does. */
export const decode = (bytes: Uint8Array): string =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

/** The bytes of `content`: text encoded as UTF-8, or the bytes themselves. */
export function encode(content: unknown): Uint8Array {
  if (typeof content === "string") return new TextEncoder().encode(content);
  if (content instanceof Uint8Array) return content;
  throw new TypeError("A file's content must be a string or a Uint8Array");
}

const isPieces = (content: unknown): content is AsyncIterable<unknown> =>
  typeof (content as Partial<AsyncIterable<unknown>> | null)?.[Symbol.asyncIterator] === "function";

async function* encodePieces(pieces: AsyncIterable<unknown>): AsyncGenerator<Uint8Array> {
  try {
    for await (const piece of pieces) yield encode(piece);
  } catch (error) {
    throw new ForeignError(error);
  }
}

/** What a filesystem writes for `content`: all its bytes, or its pieces until `signal` is aborted. */
export function toBytes(
  content: FileContent,
  signal: AbortSignal | undefined,
): Uint8Array | AsyncIterable<Uint8Array> {
  if (!isPieces(content)) return encode(content);
  return encodePieces(signal === undefined ? content : untilAborted(content, signal));
}

async function* textPieces(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  for await (const piece of pieces) {
    const text = decoder.decode(piece, { stream: true });
    if (text !== "") yield text;
  }
  const end = decoder.decode();
  if (end !== "") yield end;
}

const withoutReturn = (line: string): string => (line.endsWith("\r") ? line.slice(0, -1) : line);

async function* lines(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  // Pieces of the current line, joined once: one line may span many pieces.
  let started: string[] = [];
  for await (const text of textPieces(pieces)) {
    const [first, ...others] = text.split("\n");
    started.push(first);
    for (const next of others) {
      yield withoutReturn(started.join(""));
      started = [next];
    }
  }
  const last = started.join("");
  if (last !== "") yield withoutReturn(last);
}

/** Turns a file's bytes into the pieces each format streams. */
export const streamAs: Readonly<
  Record<
    FileStreamFormat,
    (pieces: AsyncGenerator<Uint8Array>) => AsyncGenerator<string | Uint8Array>
  >
> = {
  text: textPieces,
  bytes: (pieces) => pieces,
  lines,
};
