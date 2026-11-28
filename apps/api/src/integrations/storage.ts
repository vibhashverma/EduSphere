import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Object-storage port. LOCAL FILESYSTEM ADAPTER (sandbox) — swap for S3 in production; same interface. */
export interface Storage {
  provider: string;
  put(data: Buffer): Promise<{ key: string; sha256: string; size: number }>;
  get(key: string): Promise<Buffer>;
}

export function localStorageAdapter(dir: string): Storage {
  const root = path.resolve(dir);
  return {
    provider: 'local-fs (sandbox)',
    async put(data) {
      const key = `${new Date().toISOString().slice(0, 10)}/${randomUUID()}`;
      const full = path.join(root, key);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, data);
      return { key, sha256: createHash('sha256').update(data).digest('hex'), size: data.length };
    },
    async get(key) {
      const full = path.resolve(root, key);
      if (!full.startsWith(root + path.sep)) throw new Error('invalid storage key'); // path traversal guard
      return readFile(full);
    },
  };
}
