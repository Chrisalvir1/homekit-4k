import { Buffer } from 'node:buffer';
import http2 from 'node:http2';
import createDebug from 'debug';
import { CMAF_ENCRYPTION_METHOD, sealObject, sealTimestamp } from './CMAFEncryption.js';
import { producerTime, splitInitSegment, splitMediaSegment } from './CMAFTracks.js';
import { BufferUploadCommandType, CMAFError } from './SecureVideoTypes.js';
const debug = createDebug('HAP-NodeJS:SecureVideo:Ingest');
const FIRST_SEGMENT_NUMBER = 1001;
const DEFAULT_SEGMENT_DURATION_SECONDS = 2;
// Matter 1.6.1 Push AV Stream Transport 11.7.1.6: a session lasts at most five minutes and at least two segments
const MAX_SESSION_SECONDS = 300;
// DASH-IF ingest 5.3: a failed transfer is sent again on a new connection
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 500;
const PLAYLIST_CONTENT_TYPE = 'application/vnd.apple.mpegurl';
const INIT_CONTENT_TYPE = 'video/mp4';
const SEGMENT_CONTENT_TYPE = 'video/iso.segment';
// the playlist form of the iCloud ingest sample
const HLS_VERSION = 11;
const AUDIO_GROUP = 'aud';
const AUDIO_NAME = 'Camera Audio';
const USER_AGENT_PRODUCT = 'HKSV/3.0';
class IngestConnection {
    origin;
    options;
    userAgent;
    client;
    constructor(origin, options, userAgent) {
        this.origin = origin;
        this.options = options;
        this.userAgent = userAgent;
    }
    session() {
        if (!this.client || this.client.closed || this.client.destroyed) {
            this.client = http2.connect(this.origin, this.options);
            this.client.on('error', error => debug('http2 session error: %s', error.message));
        }
        return this.client;
    }
    /** closes the current connection once its streams are done, the next request opens a new one */
    renew() {
        this.client?.close();
        this.client = undefined;
    }
}
function put(client, path, body, contentType, headers) {
    return new Promise((resolve, reject) => {
        const request = client.request({
            ':method': 'PUT',
            ':path': path,
            'content-type': contentType,
            'content-length': body.length,
            ...headers,
        });
        let status = 0;
        let summary = '';
        const chunks = [];
        request.on('response', (responseHeaders) => {
            status = Number(responseHeaders[':status']);
            summary = Object.entries(responseHeaders)
                .filter(([name]) => !name.startsWith(':'))
                .map(([name, value]) => `${name}=${Array.isArray(value)
                ? value.join(',')
                : value}`)
                .join(' ');
        });
        request.on('data', (chunk) => {
            chunks.push(chunk);
        });
        request.on('end', () => {
            const response = Buffer.concat(chunks).toString('utf8').slice(0, 512);
            debug('PUT %s (%d bytes) -> %d %s %s', path.slice(path.indexOf('session_')), body.length, status, response, summary);
            resolve({ status, body: response, headers: summary });
        });
        request.on('error', reject);
        request.end(body);
    });
}
// appends the parts of a segment to the one before it, a CMAF segment may hold several fragments
function appendSegment(target, source) {
    for (const part of source.parts) {
        const index = target.parts.findIndex(existing => existing.track === part.track);
        if (index < 0) {
            target.parts.push(part);
            continue;
        }
        const existing = target.parts[index];
        target.parts[index] = {
            ...existing,
            data: Buffer.concat([existing.data, part.data]),
            duration: existing.duration + part.duration,
            samples: existing.samples + part.samples,
        };
    }
    target.duration = segmentDuration(target.parts);
}
// every track declares the video duration, the server pads a shorter track and leaves a gap in the clip
function segmentDuration(parts) {
    return parts.find(part => part.track.kind === 'video')?.duration
        ?? parts.reduce((longest, part) => Math.max(longest, part.duration), 0);
}
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
/**
 * Formats a segment duration for the `#EXTINF` tag and the `X-EXTINF-duration` header.
 *
 * @group Camera Secure Video
 */
export function formatDuration(seconds) {
    return seconds.toFixed(5);
}
function quote(value) {
    return `"${value}"`;
}
// RFC 8216bis 4.4.6.2: BANDWIDTH is the peak segment bit rate, AVERAGE-BANDWIDTH the average one
function bitrate(track, segments) {
    let peak = 0;
    let bytes = 0;
    let seconds = 0;
    for (const part of segments.flat()) {
        if (part.track !== track || part.duration <= 0) {
            continue;
        }
        peak = Math.max(peak, part.data.length * 8 / part.duration);
        bytes += part.data.length;
        seconds += part.duration;
    }
    return {
        peak,
        average: seconds > 0
            ? bytes * 8 / seconds
            : 0,
    };
}
// the vendor sub-fields may hold spaces, dashes and underscores, but no colons, semicolons or parentheses
function userAgentField(value) {
    return value.replace(/[^\x20-\x7E]|[:;()]/g, ' ').replace(/\s+/g, ' ').trim() || 'unknown';
}
/**
 * Formats the User-Agent the iCloud ingest requires on every request:
 * `HKSV/3.0 <software> (<vendor>; <model>; <firmware version>)`.
 *
 * @group Camera Secure Video
 */
export function formatUserAgent(agent) {
    const software = agent.software.replace(/[^\w.-]+/g, '-') || 'unknown';
    return `${USER_AGENT_PRODUCT} ${software} (${[agent.vendor, agent.model, agent.firmwareVersion].map(userAgentField).join('; ')})`;
}
/**
 * Builds the HLS multivariant playlist of a CMAF session in the form of the iCloud ingest sample: one variant per video
 * track, highest first, and the audio tracks as renditions of one group. The bit rates come from the segments at hand
 * when the session starts and include the audio of the variant.
 *
 * @group Camera Secure Video
 */
export function buildMultivariantPlaylist(tracks, segments, sessionData = {}) {
    const video = tracks.filter(track => track.kind === 'video');
    if (!video.length) {
        throw new Error('a CMAF session needs a video track');
    }
    const audio = tracks.filter(track => track.kind === 'audio');
    const audioBitrates = audio.map(track => bitrate(track, segments));
    const audioPeak = Math.max(0, ...audioBitrates.map(entry => entry.peak));
    const audioAverage = Math.max(0, ...audioBitrates.map(entry => entry.average));
    const lines = [
        '#EXTM3U',
        `#EXT-X-VERSION:${HLS_VERSION}`,
        '#EXT-X-INDEPENDENT-SEGMENTS',
        ...sessionDataLines(sessionData),
        '',
    ];
    if (audio.length) {
        audio.forEach((track, index) => {
            const attributes = [
                'TYPE=AUDIO',
                `GROUP-ID=${quote(AUDIO_GROUP)}`,
                `NAME=${quote(index === 0
                    ? AUDIO_NAME
                    : `${AUDIO_NAME} ${index + 1}`)}`,
                `DEFAULT=${index === 0
                    ? 'YES'
                    : 'NO'}`,
                ...(track.channels
                    ? [`CHANNELS=${quote(String(track.channels))}`]
                    : []),
                `URI=${quote(`${track.name}/index.m3u8`)}`,
            ];
            lines.push(`#EXT-X-MEDIA:${attributes.join(',')}`);
        });
        lines.push('');
    }
    for (const track of video) {
        const { peak, average } = bitrate(track, segments);
        const codecs = [
            track.codecs,
            ...audio.slice(0, 1).map(entry => entry.codecs),
        ];
        const attributes = [
            `BANDWIDTH=${Math.ceil(peak + audioPeak)}`,
            `AVERAGE-BANDWIDTH=${Math.ceil(average + audioAverage)}`,
            ...(track.width && track.height
                ? [`RESOLUTION=${track.width}x${track.height}`]
                : []),
            // CODECS lists every codec of the variant, it is left out when one of them is unknown
            ...(codecs.every(Boolean)
                ? [`CODECS=${quote(codecs.join(','))}`]
                : []),
            ...(audio.length
                ? [`AUDIO=${quote(AUDIO_GROUP)}`]
                : []),
        ];
        lines.push(`#EXT-X-STREAM-INF:${attributes.join(',')}`, `${track.name}/index.m3u8`, '');
    }
    return lines.join('\n');
}
/**
 * Builds the HLS media playlist of a track. Without durations it is the initial playlist that opens the track, with
 * them the final one that lists every uploaded segment and closes it (Matter 1.6.1 11.7.1.8.2).
 *
 * @group Camera Secure Video
 */
export function buildMediaPlaylist(track, targetDuration, durations, key) {
    const target = Math.max(targetDuration, ...(durations ?? []).map(Math.round));
    const lines = [
        '#EXTM3U',
        `#EXT-X-VERSION:${HLS_VERSION}`,
        `#EXT-X-TARGETDURATION:${target}`,
        // without it the server answers the track playlists with 404, although every upload got a 201
        `#EXT-X-MEDIA-SEQUENCE:${FIRST_SEGMENT_NUMBER}`,
        '#EXT-X-PLAYLIST-TYPE:EVENT',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        ...(key
            ? [`#EXT-X-KEY:${keyAttributes(key)}`]
            : []),
        `#EXT-X-MAP:URI=${quote(`${track.name}.init`)}`,
    ];
    if (durations) {
        durations.forEach((duration, index) => {
            lines.push(`#EXTINF:${formatDuration(duration)},`, `segment_${FIRST_SEGMENT_NUMBER + index}.m4s`);
        });
        lines.push('#EXT-X-ENDLIST');
    }
    lines.push('');
    return lines.join('\n');
}
function sessionDataLines({ key, sensorUUID, start }) {
    return [
        ...(key
            ? [`#EXT-X-SESSION-KEY:${keyAttributes(key)}`]
            : []),
        ...(sensorUUID
            ? [`#EXT-X-SESSION-DATA:DATA-ID="com.apple.homekit.sensor-id",VALUE=${quote(sensorUUID)}`]
            : []),
        ...(key && start
            ? [`#EXT-X-SESSION-DATA:DATA-ID="com.apple.encrypted-datetime.timestamp",VALUE=${quote(sealTimestamp(key, start))}`]
            : []),
    ];
}
function seal(key, data) {
    return key
        ? sealObject(key, data)
        : data;
}
function keyAttributes(key) {
    return `METHOD=${CMAF_ENCRYPTION_METHOD},URI=${quote(key.uri)}`;
}
function trailingSlash(pathname) {
    return pathname.endsWith('/')
        ? pathname
        : `${pathname}/`;
}
function toPem(der) {
    const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
    return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}
/**
 * Maps a publishing point HTTP status to the CMAF error reported to the HomeKit HomeHub.
 *
 * @group Camera Secure Video
 */
export function mapStatus(status) {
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
            return status >= 500
                ? CMAFError.HTTP_INTERNAL_SERVER_ERROR
                : CMAFError.UNKNOWN;
    }
}
/**
 * Uploads HomeKit Secure Video clips to the CMAF publishing point following DASH-IF ingest interface 2 for HLS with the
 * deviations of the Matter 1.6.1 Push AV Stream Transport cluster. The media is supplied by a
 * {@link CMAFRecordingDelegate} as muxed fMP4; this splits it into one CMAF track per media type and PUTs the playlists
 * and segments over HTTP/2 with the client certificate the controller manages. Once the home hub has written a Camera
 * Key, every object is sealed with the content key derived from it.
 *
 * @group Camera Secure Video
 */
export class CMAFIngest {
    delegate;
    context;
    sessions = new Map();
    constructor(delegate, context) {
        this.delegate = delegate;
        this.context = context;
    }
    handleUploadCommand(request) {
        const existing = this.sessions.get(request.sessionId);
        if (request.command === BufferUploadCommandType.STOP) {
            this.delegate.handleUploadStop?.(request);
            if (existing) {
                existing.finalize = true;
                existing.stopRequested = true;
                if (existing.finished) {
                    this.sessions.delete(request.sessionId);
                }
                return existing.clipId;
            }
            debug('stop for unknown session %s', request.sessionId);
            return 0n;
        }
        if (existing) {
            return existing.clipId;
        }
        const session = {
            clipId: this.context.nextSessionNumber(),
            abort: new AbortController(),
            finalize: request.command === BufferUploadCommandType.START_AND_STOP,
            stopRequested: false,
            finished: false,
        };
        this.sessions.set(request.sessionId, session);
        // the session ends with the hub's stop command, which may arrive after the upload itself ended
        this.upload(request, session).finally(() => {
            session.finished = true;
            if (session.finalize) {
                this.sessions.delete(request.sessionId);
            }
        });
        return session.clipId;
    }
    destroy() {
        for (const session of this.sessions.values()) {
            session.abort.abort();
        }
        this.sessions.clear();
    }
    async upload(request, session) {
        const { publishingPoint, privateKey, clientCertificate, ca } = this.context.credentials();
        if (!publishingPoint || !privateKey || !clientCertificate) {
            debug('upload ignored, ingest is not provisioned');
            this.context.reportError(session.clipId, CMAFError.INVALID_STATE);
            return;
        }
        const url = new URL(publishingPoint.url);
        const base = trailingSlash(url.pathname);
        const connection = new IngestConnection(url.origin, {
            key: privateKey,
            cert: [
                toPem(clientCertificate),
                ...(ca
                    ? [
                        toPem(ca),
                    ]
                    : []),
            ].join(''),
            ca: publishingPoint.serverCACertificates.map(toPem),
        }, this.context.userAgent());
        const key = this.context.contentKey();
        const clip = this.delegate.streamClip({ command: request, signal: session.abort.signal });
        let tracks = [];
        let targetDuration = 0;
        let current;
        try {
            const first = await clip.next();
            if (first.done || first.value.type !== 'init') {
                throw new Error('delegate did not yield an init segment first');
            }
            tracks = splitInitSegment(first.value.data);
            if (!tracks.some(track => track.kind === 'video')) {
                throw new Error('init segment without a video track');
            }
            const prepare = (segment) => {
                const fallback = segment.duration ?? DEFAULT_SEGMENT_DURATION_SECONDS;
                const parts = splitMediaSegment(segment.data, tracks).map(part => (part.duration > 0
                    ? part
                    : { ...part, duration: fallback }));
                return {
                    parts,
                    duration: segmentDuration(parts),
                };
            };
            // two segments of lookahead: whether the segment after the current one is the last decides where a session ends
            const window = [];
            let ended = false;
            const fill = async () => {
                while (!ended && window.length < 3) {
                    if (session.stopRequested) {
                        ended = true;
                        break;
                    }
                    const next = await clip.next();
                    if (next.done) {
                        ended = true;
                    }
                    else if (next.value.type === 'media') {
                        const prepared = prepare(next.value);
                        const video = prepared.parts.find(part => part.track.kind === 'video');
                        const previous = window.at(-1);
                        // every segment starts with a sync sample (CMAF, EXT-X-INDEPENDENT-SEGMENTS), a fragment that does not
                        // continues the segment before it
                        if (previous && video && !video.startsWithSync) {
                            appendSegment(previous, prepared);
                        }
                        else {
                            window.push(prepared);
                        }
                        ended = !!next.value.last;
                    }
                }
            };
            let reserved = session.clipId;
            for (;;) {
                await fill();
                const segment = window.shift();
                if (!segment) {
                    break;
                }
                const lastFollower = ended && window.length === 1
                    ? window[0]
                    : undefined;
                if (current && this.endsBefore(current, segment, lastFollower)) {
                    await this.endSession(connection, current, tracks, targetDuration);
                    if (!current.ended) {
                        return;
                    }
                    current = undefined;
                }
                if (!current) {
                    // the target duration must not change once announced, the headroom absorbs keyframe jitter
                    targetDuration ||= Math.ceil(segment.duration) + 1;
                    const known = [segment, ...window].map(entry => entry.parts);
                    current = await this.beginSessionWithCollisionRecovery(connection, base, tracks, known, targetDuration, reserved ?? this.context.nextSessionNumber(), key);
                    reserved = undefined;
                    if (current.failed) {
                        return;
                    }
                }
                const active = current;
                await Promise.all(segment.parts.map(part => this.putSegment(connection, active, part, segment.duration)));
                if (active.failed) {
                    return;
                }
                active.seconds += segment.duration;
            }
            if (current) {
                await this.endSession(connection, current, tracks, targetDuration);
            }
            debug('upload of clip %s finished', session.clipId);
        }
        catch (error) {
            const message = error instanceof Error
                ? error.message
                : String(error);
            debug('upload of clip %s failed: %s', session.clipId, message);
            if (!current?.failed) {
                this.context.reportError(current?.number ?? session.clipId, CMAFError.CONNECTION_FAILED, message);
            }
            if (current) {
                current.failed = true;
            }
        }
        finally {
            // a session the server saw begin is closed even after a failure, so it is not left half open on the server side
            if (current && !current.ended) {
                await this.closeTracks(connection, current, tracks, targetDuration).catch(() => undefined);
            }
            await clip.return?.(undefined).catch(() => undefined);
            connection.renew();
        }
    }
    // a session ends after five minutes; a last segment that would not fit takes the current one along, so no session
    // is left with a single segment
    endsBefore(session, segment, lastFollower) {
        if (Date.now() - session.startedAt >= MAX_SESSION_SECONDS * 1000 || session.seconds + segment.duration > MAX_SESSION_SECONDS) {
            return true;
        }
        return !!lastFollower && session.seconds + segment.duration + lastFollower.duration > MAX_SESSION_SECONDS;
    }
    async beginSessionWithCollisionRecovery(connection, base, tracks, known, targetDuration, initialNumber, key) {
        let number = initialNumber;
        for (let attempt = 0;; attempt++) {
            const result = await this.tryBeginSession(connection, base, tracks, known, targetDuration, number, key);
            if (!result.collision) {
                return result.session;
            }
            if (attempt >= 6) {
                this.context.reportError(result.session.number, CMAFError.HTTP_BAD_REQUEST, 'HTTP 400 session collision persisted after retries');
                return result.session;
            }
            // Jump monotonically past already-used session_<n> numbers on iCloud (1, 2, 4, 8, 16, 32).
            const step = 1 << attempt;
            for (let i = 0; i < step; i++) {
                number = this.context.nextSessionNumber();
            }
            this.context.diagnostic?.('cmaf-session-collision-retry', {
                previousSessionId: String(result.session.number),
                nextSessionId: String(number),
                attempt: attempt + 1,
            });
        }
    }
    async tryBeginSession(connection, base, tracks, known, targetDuration, number, key) {
        const session = {
            number,
            prefix: `${base}session_${number}/`,
            startedAt: Date.now(),
            seconds: 0,
            durations: new Map(tracks.map(track => [track.id, []])),
            opened: new Set(),
            key,
            failed: false,
            ended: false,
        };
        this.context.reportSessionStart(number);
        debug('session %s starting with tracks %s', number, tracks.map(track => track.name).join(', '));
        const firstVideo = known[0]?.find(part => part.track.kind === 'video');
        const start = firstVideo && producerTime(firstVideo.data);
        this.context.diagnostic?.('cmaf-session-start', {
            cmafSessionId: String(number),
            tracks: tracks.map(track => `${track.name}:${track.kind}:${track.codecs ?? 'none'}`).join(','),
            targetDuration,
            encrypted: Boolean(key),
            hasStartTimestamp: Boolean(start),
        });
        const multivariant = Buffer.from(buildMultivariantPlaylist(tracks, known, {
            key,
            sensorUUID: this.context.sensorUUID(),
            start,
        }));
        const mvResult = await this.transfer(connection, `${session.prefix}index.m3u8`, multivariant, PLAYLIST_CONTENT_TYPE, {});
        if (mvResult.status === 400) {
            return { session: { ...session, failed: true }, collision: true };
        }
        if (mvResult.status < 200 || mvResult.status >= 300) {
            this.failPut(session, `${session.prefix}index.m3u8`, multivariant.length, mvResult);
            return { session, collision: false };
        }
        this.context.diagnostic?.('cmaf-put', {
            cmafSessionId: String(session.number),
            path: `${session.prefix}index.m3u8`.slice(session.prefix.indexOf('session_')),
            bytes: multivariant.length,
            status: mvResult.status,
        });
        // Matter 1.6.1 11.7.1.8.2: tracks start after the multivariant playlist, each with its initial playlist and its
        // CMAF header, and are uploaded in parallel
        let collision = false;
        await Promise.all(tracks.map(async (track) => {
            const playlist = Buffer.from(buildMediaPlaylist(track, targetDuration, undefined, key));
            const playlistPath = `${session.prefix}${track.name}/index.m3u8`;
            const plResult = await this.transfer(connection, playlistPath, playlist, PLAYLIST_CONTENT_TYPE, {});
            if (plResult.status === 400) {
                collision = true;
                session.failed = true;
                return;
            }
            if (plResult.status < 200 || plResult.status >= 300) {
                this.failPut(session, playlistPath, playlist.length, plResult);
                return;
            }
            this.context.diagnostic?.('cmaf-put', {
                cmafSessionId: String(session.number),
                path: playlistPath.slice(playlistPath.indexOf('session_')),
                bytes: playlist.length,
                status: plResult.status,
            });
            session.opened.add(track.id);
            await this.putChecked(connection, session, `${session.prefix}${track.name}/${track.name}.init`, seal(key, track.init), INIT_CONTENT_TYPE);
        }));
        return { session, collision };
    }
    async putSegment(connection, session, part, duration) {
        const durations = session.durations.get(part.track.id);
        const path = `${session.prefix}${part.track.name}/segment_${FIRST_SEGMENT_NUMBER + durations.length}.m4s`;
        const headers = {
            'x-extinf-duration': formatDuration(duration),
        };
        if (await this.putChecked(connection, session, path, seal(session.key, part.data), SEGMENT_CONTENT_TYPE, headers)) {
            durations.push(duration);
        }
    }
    async endSession(connection, session, tracks, targetDuration) {
        await this.closeTracks(connection, session, tracks, targetDuration);
        this.context.diagnostic?.('cmaf-session-end', {
            cmafSessionId: String(session.number),
            seconds: Math.round(session.seconds * 100) / 100,
            trackCounts: tracks.map(track => `${track.name}:${session.durations.get(track.id)?.length ?? 0}`).join(','),
            ended: !session.failed,
        });
        if (!session.failed) {
            session.ended = true;
            this.context.reportSessionStop(session.number);
            debug('session %s finished after %ds', session.number, Math.round(session.seconds));
        }
    }
    async closeTracks(connection, session, tracks, targetDuration) {
        await Promise.all(tracks.filter(track => session.opened.has(track.id)).map(async (track) => {
            const playlist = Buffer.from(buildMediaPlaylist(track, targetDuration, session.durations.get(track.id), session.key));
            if (await this.putChecked(connection, session, `${session.prefix}${track.name}/index.m3u8`, playlist, PLAYLIST_CONTENT_TYPE)) {
                session.opened.delete(track.id);
            }
        }));
    }
    async putChecked(connection, session, path, body, contentType, headers = {}) {
        const result = await this.transfer(connection, path, body, contentType, headers);
        const relativePath = path.slice(path.indexOf('session_'));
        if (result.status >= 200 && result.status < 300) {
            if (relativePath.endsWith('.m3u8') || relativePath.endsWith('.init')) {
                this.context.diagnostic?.('cmaf-put', {
                    cmafSessionId: String(session.number),
                    path: relativePath,
                    bytes: body.length,
                    status: result.status,
                });
            }
            return true;
        }
        this.failPut(session, path, body.length, result);
        return false;
    }
    failPut(session, path, bodyLength, result) {
        if (!session.failed) {
            session.failed = true;
            const relativePath = path.slice(path.indexOf('session_'));
            const response = [result.body, result.headers].filter(Boolean).join(' ');
            const detail = `PUT ${relativePath} (${bodyLength} bytes) -> ${result.status} ${response}`;
            this.context.reportError(session.number, mapStatus(result.status), detail);
        }
    }
    // a 4xx refuses the request itself, sending it unchanged again cannot succeed; transport errors and 5xx are retried
    async transfer(connection, path, body, contentType, headers) {
        for (let attempt = 0;; attempt++) {
            try {
                const result = await put(connection.session(), path, body, contentType, { 'user-agent': connection.userAgent, ...headers });
                if (result.status < 500 || attempt >= MAX_RETRIES) {
                    return result;
                }
            }
            catch (error) {
                if (attempt >= MAX_RETRIES) {
                    throw error;
                }
                debug('PUT %s failed, retrying: %s', path.slice(path.indexOf('session_')), error instanceof Error
                    ? error.message
                    : error);
            }
            connection.renew();
            await sleep(RETRY_DELAY_MS);
        }
    }
}
//# sourceMappingURL=CMAFIngest.js.map