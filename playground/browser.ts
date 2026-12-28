// Native mode with browser storage: the files stay in the browser, from one visit to the next.
import { browserStorage, createFilesystemProvider } from "@solidora/filesystem";
import { addToJournal } from "./journal.ts";

const { file } = createFilesystemProvider()
  .asNative((native) => native.withStorage(browserStorage()))
  .create();

// One more line each time the page is loaded.
document.querySelector("#output")!.textContent = await addToJournal(
  file,
  "journal.txt",
  new Date().toISOString(),
);
