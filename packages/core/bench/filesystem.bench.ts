import { describe, test } from "vite-plus/test";
import { createFilesystemProvider, type IFilesystemProvider } from "../src/deterministic.ts";

// In memory only: on the disk, the system's own work would dominate the measurement.

// Every asynchronous benchmark is an `async` function, not one returning a promise: CodSpeed only
// awaits the former.

/** Operations per benchmark iteration: one takes too little time to measure on its own. */
const BATCH = 100;

const TEXT = "The quick brown fox jumps over the lazy dog.\n".repeat(20_000);

const create = (): IFilesystemProvider =>
  createFilesystemProvider()
    .asArranged((arrange) =>
      arrange.withInitialEntriesFor("/data", (entries) =>
        entries
          .withFile({ path: "small.txt", content: "hello" })
          .withFile({ path: "large.txt", content: TEXT })
          .withDirectory({ path: "many" }, (many) => {
            for (let index = 0; index < BATCH; index++) {
              many.withFile({ path: `file-${index}`, content: "" });
            }
            return many;
          }),
      ),
    )
    .create();

const repeat = async (run: (index: number) => Promise<unknown>): Promise<void> => {
  for (let index = 0; index < BATCH; index++) await run(index);
};

describe("arranged provider", () => {
  const { file, directory, entry } = create();

  test("small operations", async ({ bench }) => {
    await bench.compare(
      bench("read a small file", async () => repeat(() => file.read("/data/small.txt"))),
      bench("list a directory", async () => repeat(() => directory.list("/data/many"))),
      bench("write, move and remove a file", async () =>
        repeat(async () => {
          await file.write("/data/new", "hello");
          await entry.move("/data/new", "/data/moved");
          await entry.remove("/data/moved");
        })),
    );
  });

  test("large files", async ({ bench }) => {
    await bench.compare(
      bench("read a large file", async () => file.read("/data/large.txt")),
      bench("stream the lines of a large file", async () => {
        let count = 0;
        for await (const line of file.streamRead("/data/large.txt", { as: "lines" })) {
          count += line.length;
        }
        return count;
      }),
      bench("append in small pieces", async () => {
        await file.write("/data/appended", "", { whenExists: "replace" });
        await repeat(() => file.write("/data/appended", "a line of text\n"));
      }),
    );
  });

  test("create", async ({ bench }) => {
    await bench("create a provider", () =>
      createFilesystemProvider()
        .asArranged((arrange) => arrange)
        .create()).run();
    await bench("create a provider with 100 files", () => create()).run();
  });
});
