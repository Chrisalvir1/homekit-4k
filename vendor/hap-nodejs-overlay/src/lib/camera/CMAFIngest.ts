import crypto from "crypto";
import createDebug from "debug";
import http2 from "http2";

import { BufferUploadCommandType, CMAFError } from "./SecureVideoTypes";

import type { BufferUploadCommandRequest } from "./SecureVideoTypes";
import type { CMAFRecordingDelegate, SecureVideoIngestCredentials } from "../controller/SecureVideoController";

const debug = createDebug("HAP-NodeJS:SecureVideo:Ingest");

const TRACK_NAME = "video";
const FIRST_SEGMENT_NUMBER = 1001;
const SEGMENT_DURATION_SECONDS = 2;
const PLAYLIST_CONTENT_TYPE = "application/vnd.apple.mpegurl";

// the HomeKit HomeHub derives the clip content key from the camera key with HKDF-SHA256, empty salt, and
// expects every segment as AES-256-GCM with a 16-byte IV in front and the tag behind
const CONTENT_KEY_INFO = "HomeKit 1.0 CMAF Content";
const CONTENT_KEY_LENGTH = 32;
const KEY_TYPE_CMAF = 1n;
const IV_LENGTH = 16;
const TAG_LENGTH = 16;
const NTP_EPOCH_OFFSET_SECONDS = 2_208_988_800;

/**
 * Media description the controller advertises in the HLS multivariant playlist.
 *
 * @group Camera Secure Video
 */
export interface CMAFMediaDescription {
  /** HLS codecs attribute, e.g. `hvc1.1.6.L120.B0` */
  codecs: string;
  width: number;
  height: number;
  /** bits per second */
  bitrate: number;
}

/**
 * Everything the ingest needs from the controller: the negotiated credentials, the advertised media description and
 * the event reporters. Keeps the credential and event handling internal to the controller.
 *
 * @group Camera Secure Video
 */
export interface CMAFIngestContext {
  diagnostic?: (stage: string, details: Record<string, string | number | boolean>) => void;
  sensorUUID: string;
  media: CMAFMediaDescription;
  credentials(): SecureVideoIngestCredentials;
  reportSessionStart(cmafSessionId: bigint): void;
  /** `detail` summarizes the optional playlist requests, for logging only */
  reportSessionStop(cmafSessionId: bigint, detail?: string): void;
  /** `detail` names the failed request or the transport error, for logging only */
  reportError(cmafSessionId: bigint, error: CMAFError, detail?: string): void;
}

/**
 * Content key of one clip, derived from the camera key the HomeKit HomeHub provisioned.
 *
 * @group Camera Secure Video
 */
export interface ClipKey {
  /** key id as it appears in the HLS key URIs */
  keyIdString: string;
  contentKey: Buffer;
}

interface UploadSession {
  clipId: bigint;
  startedAt: Date;
  abort: AbortController;
  /** no further hub command is expected, the session is dropped once the upload ends */
  finalize: boolean;
  /** the hub sent stop, the upload ends with the next fragment */
  stopRequested: boolean;
  finished: boolean;
}

interface PutResult {
  status: number;
  /** first bytes of the response body, the ingest edge explains rejections there */
  body: string;
}

function put(client: http2.ClientHttp2Session, path: string, body: Buffer, contentType: string, duration?: number): Promise<PutResult> {
  return new Promise((resolve, reject) => {
    const request = client.request({
      ":method": "PUT",
      ":path": path,
      "content-type": contentType,
      "content-length": body.length,
      "user-agent": "HKSV/3.0 HomeKit4K (Camera.UI; HEVC; 0.8.1)",
      ...(duration === undefined ? {} : { "x-extinf-duration": duration.toFixed(5) }),
    });

    let status = 0;
    let prefix = Buffer.alloc(0);
    request.on("response", headers => { status = Number(headers[":status"]); });
    request.on("data", (chunk: Buffer) => {
      if (prefix.length < 512) prefix = Buffer.concat([prefix, chunk.subarray(0, 512 - prefix.length)]);
    });
    request.on("end", () => {
      // Only retain known protocol error descriptions. Arbitrary edge responses can echo credentials.
      const response = prefix.toString("utf8").match(/unsupported media type|invalid init segment|bad request|unauthorized|forbidden|not found|invalid playlist/i)?.[0] ?? (prefix.length ? "[redacted]" : "");
      resolve({ status, body: response });
    });
    request.on("error", reject);
    request.on("aborted", () => reject(new Error("CMAF request aborted")));
    request.setTimeout?.(30_000, () => request.destroy(new Error("CMAF request timed out")));
    request.end(body);
  });
}

/**
 * Derives the clip content key and key id from a provisioned camera key.
 *
 * @group Camera Secure Video
 */
export function deriveClipKey(keyNumber: bigint, cameraKey: Buffer): ClipKey {
  const keyId = (keyNumber << 16n) | (KEY_TYPE_CMAF << 14n);
  return {
    keyIdString: keyId.toString(16).toUpperCase(),
    contentKey: Buffer.from(crypto.hkdfSync("sha256", cameraKey, Buffer.alloc(0), CONTENT_KEY_INFO, CONTENT_KEY_LENGTH)),
  };
}

function seal(key: ClipKey, plaintext: Buffer): { iv: Buffer, ciphertext: Buffer, tag: Buffer } {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key.contentKey, iv, { authTagLength: TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, ciphertext, tag: cipher.getAuthTag() };
}

/**
 * Seals an fMP4 segment for upload: 16-byte IV, AES-256-GCM ciphertext, 16-byte tag.
 *
 * @group Camera Secure Video
 */
export function sealSegment(key: ClipKey, plaintext: Buffer): Buffer {
  const { iv, ciphertext, tag } = seal(key, plaintext);
  return Buffer.concat([iv, ciphertext, tag]);
}

/**
 * Seals a playlist session data value: JSON with base64 fields, itself base64 inside the VALUE attribute.
 *
 * @group Camera Secure Video
 */
export function sealSessionValue(key: ClipKey, plaintext: string): string {
  const { iv, ciphertext, tag } = seal(key, Buffer.from(plaintext, "utf8"));
  const value = {
    method: "AES-256-GCM",
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: tag.toString("base64"),
    kid: key.keyIdString,
  };
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

/**
 * Builds the HLS multivariant playlist of a clip.
 *
 * @group Camera Secure Video
 */
export function buildMultivariantPlaylist(key: ClipKey | undefined, startedAt: Date, sensorUUID: string, media: CMAFMediaDescription): string {
  const timestamp = startedAt.toISOString().replace(/\.\d{3}Z$/, "Z");
  const { codecs, width, height, bitrate } = media;
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    ...(key ? [
      `#EXT-X-SESSION-KEY:METHOD=AES-256-GCM,URI="hksv3:${key.keyIdString}.key"`,
    `#EXT-X-SESSION-DATA:DATA-ID="com.apple.encrypted-datetime.timestamp",VALUE="${sealSessionValue(key, timestamp)}"`,
    ] : []),
    `#EXT-X-SESSION-DATA:DATA-ID="com.apple.homekit.sensor-id",VALUE="${sensorUUID}"`,
    `#EXT-X-STREAM-INF:BANDWIDTH=${bitrate},CODECS="${codecs}",RESOLUTION=${width}x${height}`,
    `${TRACK_NAME}/index.m3u8`,
    "",
  ].join("\n");
}

/**
 * Builds the HLS media playlist of a clip from the uploaded segment durations in seconds.
 *
 * @group Camera Secure Video
 */
export function buildMediaPlaylist(key: ClipKey | undefined, durations: number[], ended: boolean): string {
  const targetDuration = Math.ceil(Math.max(SEGMENT_DURATION_SECONDS, ...durations));
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-TARGETDURATION:${targetDuration}`,
    `#EXT-X-MEDIA-SEQUENCE:${FIRST_SEGMENT_NUMBER}`,
    "#EXT-X-PLAYLIST-TYPE:EVENT",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    ...(key ? [`#EXT-X-KEY:METHOD=AES-256-GCM,URI="hksv3:${key.keyIdString}.key"`] : []),
    `#EXT-X-MAP:URI="${TRACK_NAME}.init"`,
  ];
  durations.forEach((duration, index) => {
    lines.push(`#EXTINF:${duration.toFixed(5)},`, `segment_${FIRST_SEGMENT_NUMBER + index}.m4s`);
  });
  if (ended) {
    lines.push("#EXT-X-ENDLIST");
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Converts an NTP timestamp of the buffer upload command to a date, falling back to now.
 *
 * @group Camera Secure Video
 */
export function ntpToDate(ntp: bigint | undefined): Date {
  if (ntp === undefined || ntp < 1n << 32n) {
    return new Date();
  }
  const seconds = Number(ntp >> 32n) - NTP_EPOCH_OFFSET_SECONDS;
  const fraction = Number(ntp & 0xffffffffn) / 0x100000000;
  return new Date((seconds + fraction) * 1000);
}

function trailingSlash(pathname: string): string {
  return pathname.endsWith("/") ? pathname : `${pathname}/`;
}

function toPem(der: Buffer): string {
  const lines = der.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`;
}

/**
 * Maps a publishing point HTTP status to the CMAF error reported to the HomeKit HomeHub.
 *
 * @group Camera Secure Video
 */
export function mapStatus(status: number): CMAFError {
  switch (status) {
  case 400:
    return CMAFError.HTTP_BAD_REQUEST;
  case 401:
  case 403:
    return CMAFError.HTTP_INVALID_TOKEN;
  case 404:
    return CMAFError.HTTP_NOT_FOUND;
  case 412:
    return CMAFError.HTTP_INIT_MISSING;
  case 415:
    return CMAFError.HTTP_UNSUPPORTED_MEDIA_TYPE;
  case 503:
    return CMAFError.HTTP_SERVICE_UNAVAILABLE;
  default:
    return status >= 500 ? CMAFError.HTTP_INTERNAL_SERVER_ERROR : CMAFError.UNKNOWN;
  }
}

/**
 * Uploads HomeKit Secure Video clips to the CMAF publishing point. The media is supplied by a {@link CMAFRecordingDelegate}\n * as raw fMP4 segments and is optionally sealed before HTTP/2 upload with the client
 * certificate the controller manages.
 *
 * @group Camera Secure Video
 */
export class CMAFIngest {
  private readonly sessions = new Map<bigint, UploadSession>();

  constructor(private readonly delegate: CMAFRecordingDelegate, private readonly context: CMAFIngestContext) {}

  handleUploadCommand(request: BufferUploadCommandRequest): bigint {
    const existing = this.sessions.get(request.sessionId);

    if (request.command === BufferUploadCommandType.STOP) {
      if (existing) {
        existing.finalize = true;
        existing.stopRequested = true;
        if (existing.finished) {
          this.sessions.delete(request.sessionId);
        }
        return existing.clipId;
      }
      debug("stop for unknown session %s", request.sessionId);
      return 0n;
    }

    if (existing) {
      return existing.clipId;
    }

    const session: UploadSession = {
      clipId: crypto.randomBytes(8).readBigUInt64LE(),
      startedAt: ntpToDate(request.start),
      abort: new AbortController(),
      finalize: request.command === BufferUploadCommandType.START_AND_STOP,
      stopRequested: false,
      finished: false,
    };
    this.sessions.set(request.sessionId, session);

    // the session ends with the hub's stop command, which may arrive after the upload itself ended
    this.upload(request, session).catch(() => {
      this.context.reportError(request.sessionId, CMAFError.CONNECTION_FAILED, "CMAF transport setup failed");
    }).finally(() => {
      session.finished = true;
      if (session.finalize) {
        this.sessions.delete(request.sessionId);
      }
    });
    return session.clipId;
  }

  destroy(): void {
    for (const session of this.sessions.values()) {
      session.abort.abort();
    }
    this.sessions.clear();
  }

  private async upload(request: BufferUploadCommandRequest, session: UploadSession): Promise<void> {
    const cmafSessionId = request.sessionId;
    const credentials = this.context.credentials();
    const { publishingPoint, privateKey, clientCertificate, ca } = credentials;
    const cameraKey = credentials.keys.find(entry => entry.keyNumber === credentials.currentKeyNumber) ?? credentials.keys.at(-1);
    if (!publishingPoint || !privateKey || !clientCertificate || !cameraKey) {
      debug("upload ignored, ingest is not provisioned");
      this.context.reportError(cmafSessionId, CMAFError.INVALID_STATE);
      return;
    }

    const clipKey = process.env.HOMEKIT4K_CMAF_ENCRYPT === "0" ? undefined : deriveClipKey(cameraKey.keyNumber, cameraKey.key);
    const url = new URL(publishingPoint.url);
    const client = http2.connect(url.origin, {
      key: privateKey,
      cert: [toPem(clientCertificate), ...(ca ? [toPem(ca)] : [])].join(""),
      ca: publishingPoint.serverCACertificates.map(toPem),
    });
    client.on("error", () => debug("http2 session failed"));
    const abort = () => client.destroy();
    session.abort.signal.addEventListener("abort", abort, { once: true });

    // the ingest edge routes exactly session_<N>/index.m3u8, session_<N>/<track>/index.m3u8,
    // session_<N>/<track>/<track>.init and session_<N>/<track>/segment_<n>.m4s
    const base = trailingSlash(url.pathname) + `session_${cmafSessionId}/`;
    const initPath = `${base}${TRACK_NAME}/${TRACK_NAME}.init`;

    this.context.reportSessionStart(cmafSessionId);
    debug("session %s starting (clip %s, key %s)", cmafSessionId, session.clipId, cameraKey.keyNumber);

    const clip = this.delegate.streamClip({ cmafSessionId, command: request, signal: session.abort.signal });
    let index = 0;
    try {
      const first = await clip.next();
      if (first.done || first.value.type !== "init") {
        throw new Error("delegate did not yield an init segment first");
      }

      const durations: number[] = [];
      let order = 0;
      const upload = async (kind: string, path: string, data: Buffer, mime: string, duration?: number) => {
        const details = { kind, order: ++order, bytes: data.length, session: String(cmafSessionId), encrypted: !!clipKey,
          ...(duration === undefined ? {} : { duration }) };
        let result: PutResult;
        try {
          result = await put(client, path + url.search, data, mime, duration);
        } catch (error) {
          this.context.diagnostic?.("cmaf-put", { ...details, status: 0, error: "transport failed" });
          throw error;
        }
        this.context.diagnostic?.("cmaf-put", { ...details, status: result.status, error: result.status >= 300 ? result.body : "" });
        if (result.status >= 200 && result.status < 300) return true;
        this.context.reportError(cmafSessionId, mapStatus(result.status), `PUT ${kind}: HTTP ${result.status} ${result.body}`);
        return false;
      };
      const playlistPath = `${base}${TRACK_NAME}/index.m3u8`;
      const mediaPlaylist = (ended: boolean) => upload("media", playlistPath,
        Buffer.from(buildMediaPlaylist(clipKey, durations, ended)), PLAYLIST_CONTENT_TYPE);
      const master = buildMultivariantPlaylist(clipKey, first.value.startedAt ?? ntpToDate(request.start),
        this.context.sensorUUID, first.value.media ?? this.context.media);
      const seal = (data: Buffer) => clipKey ? sealSegment(clipKey, data) : data;
      if (!await upload("master", base + "index.m3u8", Buffer.from(master), PLAYLIST_CONTENT_TYPE)
        || !await mediaPlaylist(false)
        || !await upload("init", initPath, seal(first.value.data), "video/mp4")) return;

      let finished = false;
      for await (const segment of clip) {
        if (segment.type !== "media") {
          continue;
        }
        const segmentPath = `${base}${TRACK_NAME}/segment_${FIRST_SEGMENT_NUMBER + index}.m4s`;
        const duration = segment.duration ?? SEGMENT_DURATION_SECONDS;
        if (!Number.isFinite(duration) || duration <= 0) throw new Error("Invalid CMAF duration");
        if (!await upload("segment", segmentPath, seal(segment.data), "video/iso.segment", duration)) {
          return;
        }
        durations.push(duration);
        index++;
        finished = session.stopRequested || !!segment.last;
        if (finished) {
          break;
        }
      }

      if (!index || session.abort.signal.aborted) throw new Error("Incomplete CMAF clip");
      if (!await mediaPlaylist(true)) return;
      this.context.reportSessionStop(cmafSessionId);
      debug("session %s finished after %d segments", cmafSessionId, index);
    } catch (error) {
      const message = "CMAF stream or transport failed";
      debug("session %s failed: %s", cmafSessionId, message);
      this.context.reportError(cmafSessionId, CMAFError.CONNECTION_FAILED, message);
    } finally {
      await clip.return?.(undefined).catch(() => undefined);
      session.abort.signal.removeEventListener("abort", abort);
      client.close();
    }
  }

}
