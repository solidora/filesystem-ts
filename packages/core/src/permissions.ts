import type { IAccessRights, IEntryPermissions } from "./types.ts";

const rights = (bits: number): IAccessRights =>
  Object.freeze({
    read: (bits & 4) !== 0,
    write: (bits & 2) !== 0,
    execute: (bits & 1) !== 0,
  });

/** Reads a file mode's permissions, e.g. `0o644`. */
export const permissionsOf = (mode: number): IEntryPermissions =>
  Object.freeze({
    owner: rights(mode >> 6),
    group: rights(mode >> 3),
    others: rights(mode),
  });
