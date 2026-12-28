import type { KeyObject } from 'node:crypto';
import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import { CMAFError } from '../capabilities/cameraBuffer.js';
/**
 * How long disposal waits for the session to close before it destroys it.
 */
export declare const CLOSE_TIMEOUT: number;
/**
 * The options of an ingest session.
 */
export interface IngestSessionOptions {
    /**
     * The publishing point's URL, which must be https and end in a slash.
     */
    url: string;
    /**
     * The CA certificates the hub wrote for the publishing point, each in DER format. They are the only certificates the session trusts.
     */
    serverCAs: readonly Uint8Array[];
    /**
     * The client certificate the hub issued, in DER format.
     */
    clientCertificate: Uint8Array;
    /**
     * The CA the client certificate was issued under, in DER format, sent with it as its chain.
     */
    clientCA: Uint8Array;
    /**
     * The private key the client certificate certifies.
     */
    privateKey: KeyObject;
    /**
     * The User-Agent every request carries.
     */
    userAgent: string;
    /**
     * A signal that cancels the session at any point of its life.
     */
    signal?: AbortSignal;
    /**
     * The most objects in flight at once, 1 by default.
     */
    window?: number;
    /**
     * How long the session waits to connect, in milliseconds.
     */
    connectTimeout?: number;
    /**
     * How long a request's stream may stay idle before its answer is read, in milliseconds.
     */
    responseTimeout?: number;
    /**
     * The camera's reporter, through which the session writes its debug events.
     */
    reporter: CameraReporter;
}
/**
 * One object an ingest session sent.
 */
export interface IngestObject {
    /**
     * Resolves with the 2xx status the publishing point answered the object with, or with `undefined` once the session failed before that answer. It
     * never rejects: an answer no caller reads cannot reject unhandled.
     */
    readonly answer: Promise<number | undefined>;
}
/**
 * The one failure of an ingest session, carrying the CMAF error a camera reports for it.
 */
export declare class IngestError extends Error {
    /**
     * The CMAF error the failure maps to.
     */
    readonly cmafError: CMAFError;
    /**
     * The status the publishing point answered, when it answered.
     */
    readonly status?: number;
    /**
     * The start of the answer's body, decoded as UTF-8, when the publishing point answered.
     */
    readonly body?: string;
    constructor(message: string, { body, cause, cmafError, status }: {
        body?: string;
        cause?: unknown;
        cmafError: CMAFError;
        status?: number;
    });
}
/**
 * Reads a publishing point's URL as the spec has it: well formed, https, ending in a slash, and carrying no query, fragment or credentials. Every
 * object's path sits beneath it.
 * @param url - The URL a hub wrote.
 * @returns The parsed URL.
 */
export declare function parsePublishingPointURL(url: string): URL;
/**
 * One HTTP/2 session with mutual TLS to a publishing point, carrying the objects of one clip. It knows no playlist and no path of its own: its caller names
 * every object's path beneath the point. The hub's server CAs replace Node's bundled roots for the session, hostname verification applies as usual, a
 * redirect is never followed, and at most a window of objects is in flight. A caller that awaits each {@link put} sends no faster than the uplink
 * drains. Each put answers the object it sent, whose answer tells the caller when the publishing point accepted that object without waiting for
 * {@link finish}.
 *
 * The session holds at most one failure, set by whatever ends it first: an answer other than 2xx, a request's stream ending without one, a request idle
 * past its response bound, the session's own GOAWAY, close or error, the caller's signal, or disposal. The failure is kept as a value and handed to every
 * waiting and later {@link put} and {@link finish}, and it cancels every stream still in flight. A failure after {@link finish} resolved is a debug event
 * and nothing more.
 *
 * One failure leaves {@link finish} resolving: the session's own GOAWAY, close or error while no object is in flight and none waits. Such a session ended
 * idle, with every object it sent answered 2xx: its objects are whole at the publishing point, and only a later put fails. A cancel by the caller's
 * signal or by disposal is never idle, because the caller ended the session rather than the publishing point.
 */
export declare class IngestSession implements AsyncDisposable {
    private readonly session;
    private readonly base;
    private readonly userAgent;
    private readonly window;
    private readonly responseTimeout;
    private readonly reporter;
    private readonly stack;
    private readonly inFlight;
    private readonly waiting;
    private readonly draining;
    private held;
    private failure?;
    private endedIdle;
    private finishing;
    private finished;
    private disposed;
    private constructor();
    /**
     * Connects to a publishing point with the hub-issued credential.
     * @param options - The session's options.
     * @returns The connected session.
     */
    static open(options: IngestSessionOptions): Promise<IngestSession>;
    /**
     * Sends one object once a slot in the window is free.
     * @param path - The object's path beneath the publishing point.
     * @param contentType - The object's content type.
     * @param body - The object.
     * @param headers - Headers for this object's request alone, each a name and its value, sent beside the session's own.
     * @returns A promise that resolves with the object once its request is in flight.
     */
    put(path: string, contentType: string, body: Uint8Array, headers?: Readonly<Record<string, string>>): Promise<IngestObject>;
    /**
     * Waits for every object sent to be answered.
     * @returns A promise that resolves once every object is answered 2xx, a session that ended idle among them, and rejects with the session's failure.
     */
    finish(): Promise<void>;
    /**
     * Cancels whatever is in flight and closes the session.
     */
    [Symbol.asyncDispose](): Promise<void>;
    private acquire;
    private release;
    private send;
    private end;
    private fail;
}
