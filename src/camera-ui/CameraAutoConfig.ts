import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import https from 'node:https';

const VIMTAG_PLUGIN = { id: '63fb4af0-813c-4f87-90cc-0fdc8895668f', name: '@local/camera-ui-vimtag' };
const HK4K_PLUGIN = { id: 'dd91d64a-f0f6-4f4c-914d-69f195c78d5e', name: '@chrisalvir/camera-ui-homekit-4k' };
const COREML_PLUGIN = { id: '16ba77b9-212e-45d1-8fd2-a47b8602e304', name: '@camera.ui/camera-ui-coreml' };
const OPENCV_PLUGIN = { id: 'dc257fee-f5f0-4805-876e-2617f160cddc', name: '@camera.ui/camera-ui-opencv' };

function resolveVolumePath(storagePath?: string): string | undefined {
  const candidates = [
    ...(storagePath ? [
      join(storagePath, '../../volume'),
      join(storagePath, '../../../volume'),
      join(storagePath, '../../../../volume'),
    ] : []),
    join(process.env.HOME || '', 'Library/Application Support/camera.ui/camera.ui/volume'),
    '/Users/chrisalvir/Library/Application Support/camera.ui/camera.ui/volume',
  ];
  for (const cand of candidates) {
    if (existsSync(cand) && existsSync(join(cand, 'database'))) return cand;
  }
  return undefined;
}

export async function ensureCameraUiConfiguration(storagePath?: string, targetCameraName?: string): Promise<void> {
  const volumePath = resolveVolumePath(storagePath);
  if (!volumePath) return;

  let lmdbModule: any;
  try {
    lmdbModule = await import('/Applications/camera.ui.app/Contents/Resources/app/node_modules/lmdb/dist/index.js' as any);
  } catch {
    try {
      lmdbModule = await import('lmdb' as any);
    } catch {
      return;
    }
  }

  const openLmdb = lmdbModule.open || lmdbModule.default?.open;
  if (typeof openLmdb !== 'function') return;

  const dbPath = join(volumePath, 'database');
  let db: any;
  try {
    db = openLmdb({ path: dbPath });
  } catch { return; }

  try {
    const tokensDB = db.openDB({ name: 'tokens' });
    const firstToken = tokensDB.getRange({ limit: 1 }).asArray?.[0]?.value?.access_token;
    if (!firstToken) return;

    const camerasDB = db.openDB({ name: 'cameras' });
    const camerasToSync: any[] = [];
    for (const { value: cam } of camerasDB.getRange()) {
      if (cam.name === 'Tapo') continue; // NEVER touch Tapo
      if (cam.name === 'IPCAM IPC') continue; // Reference camera
      if (targetCameraName && cam.name !== targetCameraName) continue;
      camerasToSync.push(cam);
    }

    for (const cam of camerasToSync) {
      const isVimtag = Boolean(cam.pluginInfo?.name?.includes('vimtag') || cam.assignments?.cameraController?.name?.includes('vimtag') || cam.info?.manufacturer === 'Vimtag');
      const declaredCodec = (cam.sources?.[0]?.codec || '').toUpperCase();
      const isHevc = isVimtag || declaredCodec === 'HEVC' || declaredCodec === 'H265' || !declaredCodec || declaredCodec === 'UNKNOWN';

      const plugins = [
        ...(isVimtag ? [VIMTAG_PLUGIN] : []),
        HK4K_PLUGIN,
        COREML_PLUGIN,
        OPENCV_PLUGIN,
      ];

      const assignments = {
        ...(cam.assignments?.cameraController ? { cameraController: cam.assignments.cameraController } : isVimtag ? { cameraController: VIMTAG_PLUGIN } : {}),
        hub: [HK4K_PLUGIN],
        object: COREML_PLUGIN,
        face: COREML_PLUGIN,
        faceEmbedder: COREML_PLUGIN,
        personEmbedder: COREML_PLUGIN,
        segmenter: COREML_PLUGIN,
        licensePlate: COREML_PLUGIN,
        clip: COREML_PLUGIN,
        motion: OPENCV_PLUGIN,
      };

      const sources = (cam.sources || []).map((s: any, idx: number) => ({
        _id: s._id,
        name: s.name,
        role: s.role,
        useForSnapshot: idx === 0,
        hotMode: true,
        preload: true,
        muted: false,
        backchannelDisabled: isVimtag ? true : Boolean(s.backchannelDisabled),
        timeout: s.timeout ?? 60,
        handshakeTimeout: s.handshakeTimeout ?? 15,
        urls: s.urls,
      }));

      const patchBody = {
        plugins,
        assignments,
        sources,
        interfaceSettings: {
          ...cam.interfaceSettings,
          streamingMode: isHevc ? 'webrtc/tcp' : (cam.interfaceSettings?.streamingMode || 'webrtc/tcp'),
        },
        recordingSettings: {
          enabled: true,
          mode: 'continuous',
          preBuffer: 10,
          sources: ['high', 'mid', 'low'],
        },
      };

      await new Promise<void>(resolve => {
        const payload = JSON.stringify(patchBody);
        const req = https.request(`https://127.0.0.1:3543/api/cameras/${encodeURIComponent(cam.name)}`, {
          method: 'PATCH',
          rejectUnauthorized: false,
          headers: {
            Authorization: `Bearer ${firstToken}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
        }, res => {
          res.on('data', () => undefined);
          res.on('end', () => resolve());
        });
        req.on('error', () => resolve());
        req.write(payload);
        req.end();
      });
    }

    // Ensure go2rtc.yaml contains preloads for all synced cameras
    const go2rtcPath = join(volumePath, 'go2rtc.yaml');
    if (existsSync(go2rtcPath)) {
      try {
        let content = readFileSync(go2rtcPath, 'utf8');
        let modified = false;
        for (const cam of camerasToSync) {
          const sourceName = `cui_${cam.name.replace(/ /g, '_').toLowerCase()}_${(cam.sources?.[0]?.name || 'stream_1').replace(/ /g, '_').toLowerCase()}`;
          const isVimtag = Boolean(cam.pluginInfo?.name?.includes('vimtag') || cam.info?.manufacturer === 'Vimtag');
          const preloadValue = isVimtag ? 'video&audio' : 'video&audio&microphone';
          if (!content.includes(sourceName + ':')) {
            const preloadIndex = content.indexOf('preload:\n');
            if (preloadIndex !== -1) {
              const insertPos = preloadIndex + 'preload:\n'.length;
              content = content.slice(0, insertPos) + `  ${sourceName}: ${preloadValue}\n` + content.slice(insertPos);
              modified = true;
            }
          }
        }
        if (modified) {
          writeFileSync(go2rtcPath, content, 'utf8');
        }
      } catch { /* ignore */ }
    }
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}
