/** Bytes that grow at their end, without copying them all each time. */
export class GrowableBytes {
  #buffer: Uint8Array;
  #length: number;

  /** Starts with `bytes`, which are never modified. */
  constructor(bytes: Uint8Array = new Uint8Array()) {
    this.#buffer = bytes;
    this.#length = bytes.length;
  }

  get length(): number {
    return this.#length;
  }

  append(bytes: Uint8Array): void {
    const length = this.#length + bytes.length;
    if (length > this.#buffer.length) {
      const grown = new Uint8Array(Math.max(length, this.#length * 2));
      grown.set(this.#buffer.subarray(0, this.#length));
      this.#buffer = grown;
    }
    this.#buffer.set(bytes, this.#length);
    this.#length = length;
  }

  /** Copies the bytes from `start` to `end`, or to the end if it comes first. */
  slice(start = 0, end: number = this.#length): Uint8Array {
    return this.#buffer.slice(start, Math.min(end, this.#length));
  }
}
