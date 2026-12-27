import type { IPathRules } from "./initial-entries.ts";

/** The names leading from the root to an absolute path. */
export const namesOf = (path: string): string[] => path.split("/").filter((name) => name !== "");

/** Tells whether `path` is `directory`, or inside it; both are absolute. */
export const contains = (directory: string, path: string): boolean =>
  `${path}/`.startsWith(directory === "/" ? "/" : `${directory}/`);

const dirname = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

/** Path rules with "/" on every system, relative paths starting from `currentDirectory`. */
export const posixRules = (currentDirectory: string): IPathRules => ({
  dirname,
  resolve(...paths) {
    const start = paths.findLastIndex((path) => path.startsWith("/"));
    const parts = start === -1 ? [currentDirectory, ...paths] : paths.slice(start);
    const names: string[] = [];
    for (const name of parts.flatMap(namesOf)) {
      if (name === "..") names.pop();
      else if (name !== ".") names.push(name);
    }
    return `/${names.join("/")}`;
  },
});
