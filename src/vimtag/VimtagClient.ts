/* eslint-disable @typescript-eslint/no-explicit-any -- MIPC response shapes vary by firmware and are checked at use. */
import {
  encryptPassword,
  encryptOpaqueData,
  flattenMipc,
  formatNid,
  newDiffieHellman,
  parseMipcResponse,
  sharedSecret,
} from './protocol.ts';

const APP_ID = 'com.ficam.ficama';
const GATEWAYS = [
  'http://52.8.41.82:7080',
  'http://209.133.212.170:7080',
  'http://119.23.57.95:7080',
  'http://s0.mipcgw.com:7080',
  'http://s1.mipcgw.com:7080',
  'http://s2.mipcgw.com:7080',
  'http://s3.mipcgw.com:7080',
];
const REQUEST_TIMEOUT_MS = 12_000;
export interface VimtagDevice {
  id: string;
  name: string;
  model?: string;
  online?: boolean;
  raw: Record<string, unknown>;
}

interface SessionState {
  sid: string;
  lid: string;
  secret: string;
  seq: number;
  server: URL;
}

export class VimtagMipcClient {
  private session?: SessionState;
  private readonly whiteLightSupported = new Map<string, boolean>();
  private readonly sleepSupported = new Map<string, boolean>();
  private readonly sirenSupported = new Map<string, boolean>();

  constructor(private readonly username: string, private readonly password: string) {}

  public async loginAndList(): Promise<VimtagDevice[]> {
    const server = await this.discoverServer();
    const dh = newDiffieHellman();
    const dhResponse = await this.rpc(server, 'ccm', 'cacs_dh_req', {
      bnum_prime: '791658605174853458830696113306796803',
      root_num: '5',
      key_a2b: dh.publicKey,
      tid: 0,
    });
    const dhData = dataOf(dhResponse);
    if (!dhData.key_b2a || !dhData.lid) throw new Error('El servidor no completó la negociación segura.');
    const secret = sharedSecret(String(dhData.key_b2a), dh.privateKey);
    const lid = String(dhData.lid);
    const loginSeq = 1;
    const loginResponse = await this.rpc(server, 'ccm', 'cacs_login_req', {
      lid,
      nid: formatNid(loginSeq, lid, secret, 2),
      user: this.username,
      pass: encryptPassword(this.password, secret),
      session_req: 1,
      param: [
        { name: 'spv', value: 'v1' },
        { name: 'appid', value: APP_ID },
        { name: 'uctx', value: this.makeUserContext(secret) },
      ],
    });
    const loginData = dataOf(loginResponse);
    const errorCode = String(loginData.result ?? '');
    if (errorCode) throw new Error(`Vimtag rechazó el login (${safeErrorCode(errorCode)}).`);
    if (!loginData.sid) throw new Error('Vimtag respondió sin crear una sesión.');

    const session: SessionState = {
      sid: String(loginData.sid),
      lid: String(loginData.lid ?? lid),
      secret,
      seq: Number(loginData.seq ?? loginSeq),
      server,
    };
    this.session = session;

    const response = await this.sessionRpc('ccm_devs_get', {
      sess: { nid: this.nextNid() },
      start: 0,
      counts: 512,
    });
    const devicesData = dataOf(response);
    if (String(devicesData.result ?? '')) throw new Error(`Login correcto, pero Vimtag no permitió listar dispositivos (${safeErrorCode(String(devicesData.result))}).`);
    const devices = Array.isArray(devicesData.devs) ? devicesData.devs : [];
    return devices.map((raw: Record<string, unknown>) => ({
      id: String(raw.sn ?? raw.id ?? raw.did ?? ''),
      name: String(raw.nick ?? raw.name ?? raw.sn ?? 'Cámara Vimtag'),
      model: raw.model == null ? undefined : String(raw.model),
      online: raw.online == null && raw.status == null ? undefined : Boolean(raw.online ?? raw.status),
      raw,
    })).filter((device: VimtagDevice) => device.id.length > 0);
  }

  public async hasSpeakerConfiguration(serialNumber: string): Promise<boolean> {
    const response = dataOf(await this.sessionRpc('ccm_speaker_get', {
      sess: { nid: this.nextNid(), sn: serialNumber }, token: 'ao0',
    }));
    return !rpcError(response) && firstConfig(response) !== undefined;
  }

  public async requestTalkStream(serialNumber: string): Promise<{ protocol: string; endpoint: string; publisherUrl: string }> {
    const candidates = [
      { token: 'p1' },
      { token: 'p0' },
      { token: 'p2' },
      { slient: 0 },
    ];

    let lastError: string | undefined;
    let response: Record<string, any> = {};

    for (const candidate of candidates) {
      const payload: Record<string, any> = {
        sess: { nid: this.nextNid(), sn: serialNumber },
        setup: { stream: 'RTP_Unicast', trans: { proto: 'rtdp' } },
        ...candidate,
      };
      response = dataOf(await this.sessionRpc('ccm_talk', payload));
      const err = rpcError(response);
      if (!err && typeof response.uri?.url === 'string' && response.uri.url.length > 0) {
        lastError = undefined;
        break;
      }
      lastError = err || 'URL vacía';
    }

    if (lastError) throw new Error(`Vimtag rechazó abrir el canal de voz (${lastError}).`);
    const rawUrl = response.uri?.url;
    if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
      throw new Error(`Vimtag respondió sin URL de audio (campos: ${Object.keys(response).join(', ') || 'ninguno'}).`);
    }
    let url: URL;
    try { url = new URL(rawUrl); } catch { throw new Error('Vimtag devolvió una URL de audio no reconocida.'); }
    return {
      protocol: url.protocol.replace(/:$/, ''),
      endpoint: url.hostname ? `${url.hostname}${url.port ? `:${url.port}` : ''}` : 'endpoint local/embebido',
      publisherUrl: rawUrl,
    };
  }

  private async readWhiteLight(serialNumber: string) {
    let supported = this.whiteLightSupported.get(serialNumber);
    if (supported === undefined) {
      const capabilityResponse = dataOf(await this.sessionRpc('ccm_dev_info_get', {
        sess: { nid: this.nextNid(), sn: serialNumber },
      }));
      const capabilityError = rpcError(capabilityResponse);
      if (capabilityError) throw new Error(`No se pudo comprobar la luz blanca (${capabilityError}).`);
      const properties = Array.isArray(capabilityResponse.p) ? capabilityResponse.p : [];
      const support = properties.find((item: any) => item?.n === 's.white_light')?.v;
      supported = /^(1|true|yes)$/i.test(String(support ?? ''));
      this.whiteLightSupported.set(serialNumber, supported);
    }
    if (!supported) {
      return undefined;
    }

    const currentResponse = dataOf(await this.sessionRpc('ccm_img_get', {
      sess: { nid: this.nextNid(), sn: serialNumber }, token: 'vs0',
    }));
    const currentError = rpcError(currentResponse);
    if (currentError) throw new Error(`No se pudo leer el modo de iluminación (${currentError}).`);
    const currentConf = firstConfig(currentResponse);
    if (!currentConf) throw new Error('La cámara no devolvió su configuración de imagen.');
    const previous = safeSummary(currentConf.light_mode ?? '', 24).toLowerCase();
    if (!['white', 'red', 'auto'].includes(previous)) {
      throw new Error(`Modo de iluminación actual no reconocido (${previous || 'vacío'}); no cambié la cámara.`);
    }
    return { currentConf, previous };
  }

  public async getWhiteLight(serialNumber: string): Promise<boolean | undefined> {
    const state = await this.readWhiteLight(serialNumber);
    return state ? state.previous === 'white' : undefined;
  }

  public async setWhiteLight(serialNumber: string, enabled: boolean): Promise<void> {
    const state = await this.readWhiteLight(serialNumber);
    if (!state) throw new Error('La cámara no anuncia soporte para luz blanca (s.white_light).');
    const { currentConf } = state;
    const desired = enabled ? 'white' : 'red';
    // The APK sends the existing image values along with light_mode. Preserve
    // them so this operation changes illumination without resetting the image.
    // Always send the requested mode, even when ccm_img_get already reports it:
    // some Vimtag firmwares can retain the mode value while the physical lamp
    // has not switched, and skipping the write makes the control impossible to retry.
    const conf: Record<string, unknown> = { mode: currentConf.mode ?? 'auto', light_mode: desired };
    for (const key of ['brightness', 'color_saturation', 'contrast', 'sharpness']) {
      if (currentConf[key] != null && ['string', 'number'].includes(typeof currentConf[key])) conf[key] = currentConf[key];
    }
    const setResponse = dataOf(await this.sessionRpc('ccm_img_set', {
      sess: { nid: this.nextNid(), sn: serialNumber }, token: 'vs0', conf,
    }));
    const setError = rpcError(setResponse);
    if (setError) throw new Error(`Vimtag rechazó cambiar la luz (${setError}).`);

    const verifyResponse = dataOf(await this.sessionRpc('ccm_img_get', {
      sess: { nid: this.nextNid(), sn: serialNumber }, token: 'vs0',
    }));
    const verifyError = rpcError(verifyResponse);
    if (verifyError) throw new Error(`Vimtag respondió al cambio, pero no se pudo verificar (${verifyError}).`);
    const verified = firstConfig(verifyResponse);
    const current = safeSummary(verified?.light_mode ?? '', 24).toLowerCase();
    if (current !== desired) throw new Error(`Vimtag respondió al cambio, pero la lectura sigue en modo ${current || 'desconocido'}.`);
  }

  public async getSleepMode(serialNumber: string): Promise<boolean | undefined> {
    let supported = this.sleepSupported.get(serialNumber);
    if (supported === undefined) {
      try {
        const info = dataOf(await this.sessionRpc('ccm_dev_info_get', {
          sess: { nid: this.nextNid(), sn: serialNumber },
        }));
        const props = Array.isArray(info.p) ? info.p : [];
        const support = props.find((item: any) => item?.n === 'new_sleep_support')?.v;
        supported = /^(1|true|yes)$/i.test(String(support ?? ''));
      } catch {
        supported = false;
      }
      this.sleepSupported.set(serialNumber, supported);
    }
    if (!supported) return undefined;
    const response = dataOf(await this.sessionRpc('ccm_sleep_get', {
      sess: { nid: this.nextNid(), sn: serialNumber },
    }));
    const error = rpcError(response);
    if (error) throw new Error(`No se pudo leer el modo de privacidad (${error}).`);
    if (response.sleep_enable === undefined) return undefined;
    return Number(response.sleep_enable) === 1;
  }

  public async setSleepMode(serialNumber: string, enabled: boolean): Promise<void> {
    const desired = enabled ? 1 : 0;
    const setResponse = dataOf(await this.sessionRpc('ccm_sleep_set', {
      sess: { nid: this.nextNid(), sn: serialNumber },
      sleep_enable: desired,
    }));
    const setError = rpcError(setResponse);
    if (setError) throw new Error(`Vimtag rechazó cambiar privacidad (${setError}).`);
    const verify = await this.getSleepMode(serialNumber);
    if (verify !== enabled) {
      throw new Error(`Vimtag respondió al cambio de privacidad, pero la lectura sigue en ${String(verify)}.`);
    }
  }

  public async isSirenSupported(serialNumber: string): Promise<boolean> {
    let supported = this.sirenSupported.get(serialNumber);
    if (supported === undefined) {
      try {
        const info = dataOf(await this.sessionRpc('ccm_dev_info_get', {
          sess: { nid: this.nextNid(), sn: serialNumber },
        }));
        const props = Array.isArray(info.p) ? info.p : [];
        const support = props.find((item: any) => item?.n === 's.audio_alarm_manually')?.v;
        supported = /^(1|true|yes)$/i.test(String(support ?? ''));
      } catch {
        supported = false;
      }
      this.sirenSupported.set(serialNumber, supported);
    }
    return supported;
  }

  public async setSiren(serialNumber: string, enabled: boolean): Promise<void> {
    // Send a single direct ccm_audio_ctrl call without a follow-up GET so
    // turning the siren on or off stays immediate.
    const response = dataOf(await this.sessionRpc('ccm_audio_ctrl', {
      sess: { nid: this.nextNid(), sn: serialNumber },
      cmd: enabled ? 'play' : 'stop',
    }));
    const error = rpcError(response);
    if (error) throw new Error(`Vimtag rechazó ${enabled ? 'activar' : 'detener'} la sirena (${error}).`);
  }
  private async discoverServer(): Promise<URL> {
    let lastError: unknown;
    for (const gateway of GATEWAYS) {
      try {
        const response = await this.rpc(new URL(gateway), 'cmipcgw', 'cmipcgw_get_req', {
          client: { mode: 'user', id: this.username, param: [{ name: 'appid', value: APP_ID }] },
        });
        const server = dataOf(response).server;
        const signals: string[] = Array.isArray(server?.signal) ? server.signal : [];
        const signal = signals.find((value) => /^https:\/\//i.test(value))
          ?? signals.find((value) => /^http:\/\//i.test(value));
        if (signal) return new URL(signal);
        lastError = new Error('El gateway no devolvió un servidor de señal.');
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError instanceof Error && lastError.name === 'AbortError') {
      throw new Error('No hubo respuesta de los gateways MIPC; revisa la conexión del Mac.');
    }
    throw new Error(`No se pudo localizar el servidor de Vimtag (${lastError instanceof Error ? lastError.message : 'error de red'}).`);
  }

  private nextNid(): string {
    const session = this.session;
    if (!session) throw new Error('La sesión Vimtag no está iniciada.');
    session.seq += 1;
    return formatNid(session.seq, session.sid, session.secret, 0);
  }

  private makeUserContext(secret: string): string {
    const userContext = {
      system: { name: 'macOS', ver: `${process.platform}/${process.arch}` },
      dev: { arch: process.arch, model: 'Apple Silicon', name: 'Apple' },
      app: { name: 'camera.ui Vimtag plugin', id: APP_ID, ver: '0.3.16' },
      net: { mac: '02:00:00:00:00:00', ip: '0.0.0.0' },
      user: this.username,
    };
    return `data:application/octet-stream;base64,${encryptOpaqueData(Buffer.from(JSON.stringify(userContext)), secret)}`;
  }

  private async sessionRpc(type: string, request: unknown): Promise<Record<string, any>> {
    const session = this.session;
    if (!session) throw new Error('La sesión Vimtag no está iniciada.');
    return this.rpc(session.server, 'ccm', type, request);
  }

  private async rpc(server: URL, to: string, type: string, request: unknown, hqid?: string, timeoutMs = REQUEST_TIMEOUT_MS, signal?: AbortSignal): Promise<Record<string, any>> {
    const url = new URL(`/${to}/${type}.js`, server);
    const params = flattenMipc(request);
    for (const [key, value] of params) url.searchParams.append(key, value);
    if (hqid) url.searchParams.append('hqid', hqid);
    const controller = new AbortController();
    const abortFromCaller = (): void => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abortFromCaller, { once: true });
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json, text/javascript, */*', 'user-agent': 'camera.ui-vimtag/0.3.4' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`respuesta HTTP ${response.status}`);
      const parsed = parseMipcResponse(await response.text());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Respuesta Vimtag inválida');
      const payload = parsed as Record<string, any>;
      if (payload.type && payload.data && payload.data.result === undefined && payload.result === undefined) return payload.data;
      return payload;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('tiempo de espera agotado');
      if (error instanceof Error) throw error;
      throw new Error('error de conexión');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abortFromCaller);
    }
  }
}
function firstConfig(response: Record<string, any> | undefined): Record<string, any> | undefined {
  if (!response) return undefined;
  const conf = Array.isArray(response.conf) ? response.conf[0] : response.conf;
  return conf && typeof conf === 'object' ? conf : undefined;
}

function safeSummary(value: unknown, maxLength: number): string {
  if (value == null || typeof value === 'object' || typeof value === 'function') return '';
  const text = String(value).replace(/[\r\n\t]/g, ' ').replace(/[^\x20-\x7E\u00A0-\u024F]/g, '?').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function dataOf(response: Record<string, any>): Record<string, any> {
  if (response.data && typeof response.data === 'object') return response.data;
  return response;
}

function safeErrorCode(code: string): string {
  return /^[A-Za-z0-9._-]{1,80}$/.test(code) ? code : 'respuesta de cuenta no válida';
}

function rpcError(response: Record<string, any>): string | undefined {
  if (response.result != null && String(response.result).length > 0) return safeErrorCode(String(response.result));
  const ret = response.ret;
  if (typeof ret === 'string' && ret.length > 0) return safeErrorCode(ret);
  if (ret && typeof ret === 'object') {
    // Match the APK's errAdjust(): it treats ret.reason, then ret.code, as
    // the operation result. A missing result is success; do not infer success
    // from an HTTP/MIPC response alone.
    const reason = safeSummary(ret.reason, 120);
    if (reason) return reason;
    const code = safeSummary(ret.code, 120);
    if (code) return code;
  }
  return undefined;
}
