// The arranged provider, from the package's deterministic entry: it works on every runtime.
import { createFilesystemProvider } from "@solidora/filesystem/deterministic";
import { check, checkRejects, checkSteps, scenario } from "./scenario.ts";

const { file, directory, entry } = createFilesystemProvider()
  .asArranged((arrange) =>
    arrange
      .withInitialEntriesFor("/home/ana", (entries) =>
        entries
          .withFile({ path: "hello.txt", content: "héllo" })
          .withDirectory({ path: "pictures" }),
      )
      .withFailure({ operation: "file.write", path: "/full", reason: "noSpace" }),
  )
  .create();

export const done: Promise<void> = scenario({
  "declared entries are there": async () => {
    check((await file.read("/home/ana/hello.txt")) === "héllo", "content");
    const names = (await directory.list("/home/ana")).map(({ name }) => name);
    check(names.join() === "hello.txt,pictures", `names: got ${names.join()}`);
    const info = await entry.getInfo("/home/ana/hello.txt");
    check(info.kind === "file" && info.size === 6, "info");
  },
  "every operation works": () => checkSteps({ file, directory, entry }, "/work"),
  "declared failures happen": () =>
    checkRejects(() => file.write("/full", "x"), "noSpace", "declared failure"),
});
