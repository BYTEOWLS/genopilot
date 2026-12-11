import {randomUUID} from 'node:crypto';
import {link, open, rm} from 'node:fs/promises';

/**
 * Writes `content` to `path` only when no file exists there: it is written and synced under a
 * temporary name, then hard-linked into place, which fails instead of replacing a file that
 * appeared in the meantime, for example one another GenoPilot window saved.
 */
export async function writeNewFile(path: string, content: string | Uint8Array): Promise<void> {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await link(temporaryPath, path);
  } finally {
    await rm(temporaryPath, {force: true});
  }
}
