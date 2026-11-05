import { mkdir, open, readFile, rename, unlink, lstat, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ConfigurationError } from '../errors/errors.ts';
export class AtomicJsonStore<T> {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly path: string, private readonly initial: () => T,
    private readonly decode: (value: unknown) => T) {}
  read(): Promise<T> { return this.serial(async () => (await this.load()).value); }
  update(change: (value: T) => T): Promise<T> {
    return this.serial(async () => {
      const loaded = await this.load();
      const value = this.decode(change(loaded.value));
      // Existing identities/settings must remain readable when the volume cannot
      // accept writes. Compare with the raw disk schema so migrations still save.
      if (JSON.stringify(value) === loaded.serialized) return structuredClone(value);
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      await chmod(dirname(this.path), 0o700);
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        const handle = await open(temporary, 'wx', 0o600);
        try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
        finally { await handle.close(); }
        await rename(temporary, this.path);
        return structuredClone(value);
      } finally { await unlink(temporary).catch(() => undefined); }
    });
  }
  private serial<R>(task: () => Promise<R>): Promise<R> {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next;
  }
  private async load(): Promise<{ value: T; serialized?: string }> {
    try {
      const stat = await lstat(this.path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2_000_000) throw new Error('Unsafe state file');
      const raw: unknown = JSON.parse(await readFile(this.path, 'utf8'));
      const serialized = JSON.stringify(raw);
      return { value: this.decode(raw), serialized };
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { value: this.initial() };
      throw new ConfigurationError('State is invalid; refusing to reset or overwrite', {
        code: 'INVALID_STATE', component: 'persistence', stage: 'read', cause,
      });
    }
  }
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
