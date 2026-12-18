import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Private file storage on disk, outside anything the web server serves.
 * Paths are built only from ids we generated, never from a file's name.
 */
export interface FileStore {
  put(userId: string, id: string, data: Buffer): Promise<void>;
  get(userId: string, id: string): Promise<Buffer>;
  remove(userId: string, id: string): Promise<void>;
}

export function createDiskStore(root: string): FileStore {
  const path = (userId: string, id: string) => {
    if (!UUID_RE.test(userId) || !UUID_RE.test(id)) throw new Error("bad storage id");
    return { dir: join(root, userId.toLowerCase()), file: join(root, userId.toLowerCase(), `${id.toLowerCase()}.bin`) };
  };
  return {
    async put(userId, id, data) {
      const p = path(userId, id);
      await mkdir(p.dir, { recursive: true });
      await writeFile(p.file, data, { flag: "wx", mode: 0o600 });
    },
    async get(userId, id) {
      return readFile(path(userId, id).file);
    },
    async remove(userId, id) {
      await rm(path(userId, id).file, { force: true });
    },
  };
}
