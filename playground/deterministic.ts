// Arranged mode, for tests: files in memory, the same on every run. Nothing touches the disk.
import { createFilesystemProvider } from "@solidora/filesystem/deterministic";
import { addToJournal } from "./journal.ts";

const { file, directory } = createFilesystemProvider()
  .asArranged((arrange) =>
    arrange.withInitialEntriesFor("/data", (entries) =>
      entries.withFile({ path: "journal.txt", content: "First line\n" }),
    ),
  )
  .create();

console.log(await addToJournal(file, "/data/journal.txt", "Second line"));
console.log("list     ", await directory.list("/data"));

// Failures: the first write finds a full disk, and the next one works.
const { file: fullDisk } = createFilesystemProvider()
  .asArranged((arrange) =>
    arrange.withFailure({ operation: "file.write", reason: "noSpace", times: 1 }),
  )
  .create();

console.log("full disk", await addToJournal(fullDisk, "/journal.txt", "First line"));
console.log("retry    ", await addToJournal(fullDisk, "/journal.txt", "First line"));
