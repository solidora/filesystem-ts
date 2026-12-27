import { vi } from "vite-plus/test";
import type {
  BrowserHandle,
  IBrowserDirectoryHandle,
  IBrowserFile,
  IBrowserFileHandle,
  IBrowserWritable,
} from "../src/browser-handles.ts";

/*
 * A browser's private file system in memory, behaving as Chrome 137 and Firefox 141 were seen to:
 * the end-to-end scenarios run on the real ones.
 */

interface IFileNode {
  kind: "file";
  content: Uint8Array<ArrayBuffer>;
  lastModified: number;
}
interface IDirectoryNode {
  kind: "directory";
  entries: Map<string, IFileNode | IDirectoryNode>;
}

const fail = (name: string): never => {
  throw new DOMException(`${name}, says the browser`, name);
};

/** What a test can change in the browser. */
export interface IFakeBrowser {
  /** Which entries can be moved in one step: none, files as in Chrome, or all as in Firefox. */
  movable: "none" | "files" | "all";
  /** How many bytes the storage can hold in one write. */
  quota: number;
  /** Called each time a file's content is read, before it is. */
  onRead: () => void;
  /** Opens the root of the storage. */
  getDirectory: () => Promise<IBrowserDirectoryHandle>;
}

/** Replaces the globals of the runtime by those of a browser whose storage is empty. */
export function startBrowser(): IFakeBrowser {
  const root: IDirectoryNode = { kind: "directory", entries: new Map() };
  const browser: IFakeBrowser = {
    movable: "files",
    quota: Infinity,
    onRead: () => {},
    getDirectory: async () => openDirectory(root, ""),
  };
  const contents = new WeakMap<object, Uint8Array>();

  const snapshot = (node: IFileNode): IBrowserFile => {
    const { content, lastModified } = node;
    const file: IBrowserFile = {
      size: content.length,
      lastModified,
      slice: (start, end) => ({
        arrayBuffer: async () => {
          browser.onRead();
          if (node.content !== content) fail("NotReadableError");
          return content.slice(start, end).buffer;
        },
      }),
    };
    contents.set(file, content);
    return file;
  };

  const write = (node: IFileNode, keep: boolean, close: () => void): IBrowserWritable => {
    let content = keep ? node.content : new Uint8Array();
    let position = 0;
    return {
      write: async (data) => {
        const bytes = data instanceof Uint8Array ? data : contents.get(data)!;
        if (bytes.length > browser.quota) {
          close();
          fail("QuotaExceededError");
        }
        const grown = new Uint8Array(Math.max(content.length, position + bytes.length));
        grown.set(content);
        grown.set(bytes, position);
        content = grown;
        position += bytes.length;
      },
      seek: async (to) => {
        position = to;
      },
      close: async () => {
        node.content = content;
        node.lastModified = Date.now();
        close();
      },
    };
  };

  const find = (directory: IDirectoryNode, name: string): IFileNode | IDirectoryNode =>
    directory.entries.get(name) ?? fail("NotFoundError");

  const move =
    (parent: IDirectoryNode, name: string, node: IFileNode | IDirectoryNode) =>
    async (target: IBrowserDirectoryHandle, to: string): Promise<void> => {
      const { entries } = nodes.get(target)!;
      if ((entries.get(to)?.kind ?? "file") === "directory") fail("InvalidModificationError");
      parent.entries.delete(name);
      entries.set(to, node);
    };

  const nodes = new WeakMap<object, IDirectoryNode>();

  const openFile = (parent: IDirectoryNode, name: string, node: IFileNode): IBrowserFileHandle => ({
    kind: "file",
    name,
    getFile: async () => snapshot(node),
    createWritable: async ({ keepExistingData }) => {
      const swap = `${name}.crswap`;
      parent.entries.set(swap, { kind: "file", content: new Uint8Array(), lastModified: 0 });
      return write(node, keepExistingData, () => parent.entries.delete(swap));
    },
    ...(browser.movable !== "none" && { move: move(parent, name, node) }),
  });

  const openDirectory = (
    node: IDirectoryNode,
    name: string,
    parent?: IDirectoryNode,
  ): IBrowserDirectoryHandle => {
    const get = <T extends BrowserHandle["kind"]>(
      child: string,
      kind: T,
      empty: () => IFileNode | IDirectoryNode,
      create = false,
    ): BrowserHandle & { kind: T } => {
      if (create && !node.entries.has(child)) node.entries.set(child, empty());
      const found = find(node, child);
      if (found.kind !== kind) fail("TypeMismatchError");
      return open(child, found) as BrowserHandle & { kind: T };
    };
    const open = (child: string, found: IFileNode | IDirectoryNode): BrowserHandle =>
      found.kind === "file" ? openFile(node, child, found) : openDirectory(found, child, node);

    const handle: IBrowserDirectoryHandle = {
      kind: "directory",
      name,
      getFileHandle: async (child, options) =>
        get(
          child,
          "file",
          () => ({ kind: "file", content: new Uint8Array(), lastModified: Date.now() }),
          options?.create,
        ),
      getDirectoryHandle: async (child, options) =>
        get(child, "directory", () => ({ kind: "directory", entries: new Map() }), options?.create),
      removeEntry: async (child, options) => {
        const found = find(node, child);
        if (found.kind === "directory" && found.entries.size > 0 && !options?.recursive) {
          fail("InvalidModificationError");
        }
        node.entries.delete(child);
      },
      values: async function* () {
        for (const [child, found] of node.entries) yield open(child, found);
      },
      ...(browser.movable === "all" && parent && { move: move(parent, name, node) }),
    };
    nodes.set(handle, node);
    return handle;
  };

  const locks = new Map<string, Promise<unknown>>();
  vi.stubGlobal("navigator", {
    storage: { getDirectory: () => browser.getDirectory() },
    locks: {
      request: (name: string, action: () => Promise<unknown>) => {
        const result = (locks.get(name) ?? Promise.resolve()).then(action);
        locks.set(
          name,
          result.catch(() => {}),
        );
        return result;
      },
    },
  });
  vi.stubGlobal("FileSystemFileHandle", { prototype: { createWritable: () => {} } });
  return browser;
}
