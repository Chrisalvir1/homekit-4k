import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import type { CameraDevice, DeviceStorage, LoggerService, PluginAPI } from '@camera.ui/sdk';
export async function temporary() {
  const root = await mkdtemp(join(tmpdir(), 'homekit4k-test-'));
  return { root, close: () => rm(root, { recursive: true, force: true }) };
}
export function mockHost(root: string) {
  const events = new EventEmitter();
  const logs: string[] = [];
  const log = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
  const logger: LoggerService = { log, error: log, warn: log, success: log, debug: log, trace: log, attention: log };
  let downloadCount = 0;
  const api = Object.assign(events, { storagePath: root,
    downloadManager: { createDownload: async () => { downloadCount++; return { url: '/download?token=temporary-test-token' }; } },
  }) as unknown as PluginAPI;
  const storage = { values: {}, schemas: [] } as unknown as DeviceStorage;
  return { api, logger, storage, events, logs, downloads: () => downloadCount };
}
export function mockCamera(id = 'camera-1'): CameraDevice {
  return { id, name: 'Development fixture', connected: true, sources: [{ _id: 'source-main', name: 'main', videoCodec: 'H264', audioCodecs: ['PCMA'] }] } as unknown as CameraDevice;
}
