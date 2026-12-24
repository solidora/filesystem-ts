import { FilesystemError, type IFileReader, type IFileWriter } from "./filesystem/index.mjs";

// Your application code: it receives a provider and never knows which mode is behind it.
export async function addToJournal(
  files: IFileReader<"text"> & IFileWriter,
  path: string,
  line: string,
) {
  try {
    await files.write(path, `${line}\n`); // added to the end
  } catch (error) {
    if (error instanceof FilesystemError && error.reason === "noSpace") return "The disk is full.";
    throw error;
  }
  return files.read(path);
}
