import fs from "fs/promises";
import path from "path";

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function readText(filePath: string): Promise<string> {
  return fs.readFile(filePath, "utf-8");
}

/**
 * Writes UTF-8 text, creating parent directories as needed. The file is written
 * beside the target and renamed over it, so a crash never leaves it half-written.
 */
export async function writeText(filePath: string, content: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const temp = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(temp, content, "utf-8");
  await fs.rename(temp, filePath);
}

export async function writeJson(filePath: string, data: unknown): Promise<void> {
  await writeText(filePath, JSON.stringify(data, null, 2));
}

export async function readJson<T = unknown>(filePath: string): Promise<T> {
  return JSON.parse(await readText(filePath)) as T;
}

/**
 * Saves a cache after every new entry. Writes are queued one after another
 * because they share a temp file; `flush` waits for the last one and reports its error.
 */
export function cacheSaver(filePath: string, snapshot: () => unknown) {
  let chain: Promise<void> = Promise.resolve();
  return {
    save(): void {
      chain = chain
        .catch(() => {})
        .then(() => writeText(filePath, JSON.stringify(snapshot())));
    },
    flush: () => chain,
  };
}
