import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';
import { exec } from 'node:child_process';

const VIMTAG_PLUGIN = { id: '63fb4af0-813c-4f87-90cc-0fdc8895668f', name: '@local/camera-ui-vimtag' };
const HK4K_PLUGIN = { id: 'dd91d64a-f0f6-4f4c-914d-69f195c78d5e', name: '@chrisalvir/camera-ui-homekit-4k' };
const COREML_PLUGIN = { id: '16ba77b9-212e-45d1-8fd2-a47b8602e304', name: '@camera.ui/camera-ui-coreml' };
const OPENCV_PLUGIN = { id: 'dc257fee-f5f0-4805-876e-2617f160cddc', name: '@camera.ui/camera-ui-opencv' };

export const VIMTAG_LAN_MAPPING: Record<string, string> = {
  '1jfiegbsbxrtq': '192.168.110.113', // SALA
  '1jfiegbsdipka': '192.168.110.164', // JARDIN
  '1jfiegbsdipjq': '192.168.110.96',  // COCHERA
  '1jfiegbshjmna': '192.168.110.66',  // AREA DE CAFE
  '1jfiegbshjk3a': '192.168.110.59',  // RECAMARA
  '1jfiegbsbxruq': '192.168.110.51',  // OFICINA / IPCAM IPC
};

export const CAMERA_NAME_TO_LAN_IP: Record<string, string> = {
  sala: '192.168.110.113',
  jardin: '192.168.110.164',
  cochera: '192.168.110.96',
  area_de_cafe: '192.168.110.66',
  recamara: '192.168.110.59',
  oficina: '192.168.110.51',
  ipcam_ipc: '192.168.110.51',
};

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

/** Check if port is open on IP with a tight timeout */
function checkPortOpen(ip: string, port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise(resolve => {
    const s = new net.Socket();
    s.setTimeout(timeoutMs);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('timeout', () => { s.destroy(); resolve(false); });
    s.once('error', () => { s.destroy(); resolve(false); });
    s.connect(port, ip);
  });
}

/** Probe HTTP server header for MWS 0.01 (Mining Web Server) */
function checkMwsServer(ip: string, timeoutMs = 1200): Promise<boolean> {
  return new Promise(resolve => {
    const req = http.get(`http://${ip}:80/`, { timeout: timeoutMs }, res => {
      resolve(res.headers.server === 'MWS 0.01');
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

/** Dynamic subnet discovery for any new or future Vimtag / ONVIF camera */
export async function discoverLanCameraIp(serial: string): Promise<string | undefined> {
  if (VIMTAG_LAN_MAPPING[serial]) return VIMTAG_LAN_MAPPING[serial];
  if (!serial) return undefined;

  // Read ARP table to find active LAN devices
  const arpIps = await new Promise<string[]>(resolve => {
    exec('arp -a', (err, stdout) => {
      if (err || !stdout) { resolve([]); return; }
      const matches = [...stdout.matchAll(/\((192\.168\.\d+\.\d+)\)/g)].map(m => m[1]).filter((ip): ip is string => Boolean(ip));
      resolve([...new Set(matches)]);
    });
  });

  // Filter for devices with port 80 and MWS server header
  for (const ip of arpIps) {
    if (await checkPortOpen(ip, 80)) {
      if (await checkMwsServer(ip)) {
        // Probe ONVIF via Go2RTC temporary probe stream
        try {
          const matched = await new Promise<boolean>(resProbe => {
            const probeName = `_probe_${serial}_${Date.now()}`;
            const putReq = https.request(`https://127.0.0.1:2100/api/streams?name=${probeName}&src=onvif://admin:admin@${ip}:80/onvif/devices`, {
              method: 'PUT', rejectUnauthorized: false,
            }, putRes => {
              putRes.on('data', () => undefined);
              putRes.on('end', () => {
                https.get(`https://127.0.0.1:2100/api/frame.jpeg?src=${probeName}`, { rejectUnauthorized: false }, fRes => {
                  fRes.on('data', () => undefined);
                  fRes.on('end', () => {
                    https.get(`https://127.0.0.1:2100/api/streams?src=${probeName}`, { rejectUnauthorized: false }, sRes => {
                      let data = '';
                      sRes.on('data', c => data += c);
                      sRes.on('end', () => {
                        // Delete probe stream
                        https.request(`https://127.0.0.1:2100/api/streams?name=${probeName}`, { method: 'DELETE', rejectUnauthorized: false }).end();
                        const sdp = JSON.parse(data || '{}').offers?.sdp || '';
                        if (sdp.includes(serial)) resProbe(true);
                        else resProbe(false);
                      });
                    }).on('error', () => resProbe(false));
                  });
                }).on('error', () => resProbe(false));
              });
            });
            putReq.on('error', () => resProbe(false));
            putReq.end();
          });
          if (matched) {
            VIMTAG_LAN_MAPPING[serial] = ip;
            return ip;
          }
        } catch { /* ignore probe failure */ }
      }
    }
  }
  return undefined;
}

export async function ensureCameraUiConfiguration(storagePath?: string, targetCameraName?: string): Promise<void> {
  const volumePath = resolveVolumePath(storagePath);
  if (!volumePath) return;

  let lmdbModule: any;
  try {
    lmdbModule = await import('/Applications/camera.ui.app/Contents/Resources/app/node_modules/lmdb/dist/index.cjs' as any);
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

    const go2rtcPath = join(volumePath, 'go2rtc.yaml');
    let go2rtcContent = existsSync(go2rtcPath) ? readFileSync(go2rtcPath, 'utf8') : '';
    let go2rtcModified = false;

    for (const cam of camerasToSync) {
      const serial = cam.nativeId || cam.info?.serialNumber || '';
      const isVimtag = Boolean(
        cam.pluginInfo?.name?.includes('vimtag') ||
        cam.assignments?.cameraController?.name?.includes('vimtag') ||
        cam.info?.manufacturer === 'Vimtag' ||
        serial.startsWith('1jfiegbs'),
      );
      const declaredCodec = (cam.sources?.[0]?.codec || '').toUpperCase();
      const isHevc = isVimtag || declaredCodec === 'HEVC' || declaredCodec === 'H265' || !declaredCodec || declaredCodec === 'UNKNOWN';

      // Resolve local LAN IP for Vimtag cameras to match IPCAM IPC's exact onvif configuration
      const lanIp = VIMTAG_LAN_MAPPING[serial] || (isVimtag ? await discoverLanCameraIp(serial) : undefined);
      const onvifUrl = lanIp ? `onvif://admin:admin@${lanIp}:80/onvif/devices?subtype=MainProfileToken#gop=1#backchannel=1` : undefined;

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
        backchannelDisabled: false, // Local ONVIF supports bidirectional backchannel properly like IPCAM IPC
        timeout: s.timeout ?? 60,
        handshakeTimeout: s.handshakeTimeout ?? 15,
        urls: onvifUrl ? [onvifUrl] : s.urls,
      }));

      const patchBody = {
        isCloud: onvifUrl ? false : Boolean(cam.isCloud),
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

      // Update go2rtc.yaml stream definition and preload for this camera
      if (go2rtcContent && onvifUrl) {
        const sourceName = `cui_${cam.name.replace(/ /g, '_').toLowerCase()}_${(cam.sources?.[0]?.name || 'stream_1').replace(/ /g, '_').toLowerCase()}`;
        
        // 1. Update streams section
        const streamRegex = new RegExp(`(\\n\\s{2}${sourceName}:\\s*\\n)([\\s\\S]*?)(?=\\n\\s{2}[a-zA-Z0-9_-]+:|$)`);
        if (streamRegex.test(go2rtcContent)) {
          const updated = go2rtcContent.replace(streamRegex, (_, p1) => `${p1}    - ${onvifUrl}\n    - ffmpeg:${sourceName}#cameraui#audio=pcma#audio=opus#audio=aac#noVideo#noBackchannel#requirePrevAudio\n`);
          if (updated !== go2rtcContent) {
            go2rtcContent = updated;
            go2rtcModified = true;
          }
        }

        // 2. Update preload section
        const preloadRegex = new RegExp(`(\\n\\s{2}${sourceName}:\\s*).*`);
        if (preloadRegex.test(go2rtcContent)) {
          const updated = go2rtcContent.replace(preloadRegex, `$1video&audio&microphone`);
          if (updated !== go2rtcContent) {
            go2rtcContent = updated;
            go2rtcModified = true;
          }
        } else {
          const preloadIndex = go2rtcContent.indexOf('preload:\n');
          if (preloadIndex !== -1) {
            const insertPos = preloadIndex + 'preload:\n'.length;
            go2rtcContent = go2rtcContent.slice(0, insertPos) + `  ${sourceName}: video&audio&microphone\n` + go2rtcContent.slice(insertPos);
            go2rtcModified = true;
          }
        }
      }
    }

    if (go2rtcModified && existsSync(go2rtcPath)) {
      writeFileSync(go2rtcPath, go2rtcContent, 'utf8');
      // Instruct Go2RTC to reload cleanly
      await new Promise<void>(resolve => {
        const req = https.request('https://127.0.0.1:2100/api/restart', { method: 'POST', rejectUnauthorized: false }, () => resolve());
        req.on('error', () => resolve());
        req.end();
      });
    }
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}
