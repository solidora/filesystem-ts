// Native mode, for production: the system's own files, through node:fs.
import { createFilesystemProvider } from "@solidora/filesystem";
import { addToJournal } from "./journal.ts";

const { file, directory, entry } = createFilesystemProvider()
  .asNative((native) =>
    native
      .withInitialEntriesFor("data", (entries) =>
        entries.withFile({ path: "journal.txt", content: "First line\n" }),
      )
      // What is already there from the previous run stays.
      .withExistingEntries("keep"),
  )
  .create();

// One more line on every run.
console.log(await addToJournal(file, "data/journal.txt", new Date().toISOString()));

await entry.copy("data/journal.txt", "data/backup.txt", { whenExists: "replace" });
console.log("list   ", await directory.list("data"));
console.log("getInfo", await entry.getInfo("data/backup.txt"));

let lines = 0;
for await (const _line of file.streamRead("data/journal.txt", { as: "lines" })) lines++;
console.log("stream ", lines, "lines");

await entry.remove("data/backup.txt");
