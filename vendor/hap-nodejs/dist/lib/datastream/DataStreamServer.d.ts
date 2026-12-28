import type { Socket } from 'node:net';
import type { HAPConnection } from '../util/eventedhttp.js';
import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
/**
 * @group HomeKit Data Streams (HDS)
 */
export interface PreparedDataStreamSession {
    connection: HAPConnection;
    accessoryToControllerEncryptionKey: Buffer;
    controllerToAccessoryEncryptionKey: Buffer;
    accessoryKeySalt: Buffer;
    port?: number;
    connectTimeout?: NodeJS.Timeout;
}
/**
 * The body of a HomeKit Data Stream message, or its header: a dictionary of named values.
 *
 * @group HomeKit Data Streams (HDS)
 */
export type HDSMessage = Record<string, unknown>;
/**
 * @group HomeKit Data Streams (HDS)
 */
export type PrepareSessionCallback = (error?: Error, preparedSession?: PreparedDataStreamSession) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export type EventHandler = (message: HDSMessage) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export type RequestHandler = (id: number, message: HDSMessage) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export type ResponseHandler = (error: Error | undefined, status: HDSStatus | undefined, message: HDSMessage) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export type GlobalEventHandler = (connection: DataStreamConnection, message: HDSMessage) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export type GlobalRequestHandler = (connection: DataStreamConnection, id: number, message: HDSMessage) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export interface DataStreamProtocolHandler {
    eventHandler?: Record<string, EventHandler>;
    requestHandler?: Record<string, RequestHandler>;
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum Protocols {
    CONTROL = "control",
    TARGET_CONTROL = "targetControl",
    DATA_SEND = "dataSend"
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum Topics {
    HELLO = "hello",
    WHOAMI = "whoami",
    OPEN = "open",
    DATA = "data",
    ACK = "ack",
    CLOSE = "close"
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum HDSStatus {
    SUCCESS = 0,
    OUT_OF_MEMORY = 1,
    TIMEOUT = 2,
    HEADER_ERROR = 3,
    PAYLOAD_ERROR = 4,
    MISSING_PROTOCOL = 5,
    PROTOCOL_SPECIFIC_ERROR = 6
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum HDSProtocolSpecificErrorReason {
    NORMAL = 0,
    NOT_ALLOWED = 1,
    BUSY = 2,
    CANCELLED = 3,
    UNSUPPORTED = 4,
    UNEXPECTED_FAILURE = 5,
    TIMEOUT = 6,
    BAD_DATA = 7,
    PROTOCOL_ERROR = 8,
    INVALID_CONFIGURATION = 9
}
/**
 * An error indicating a protocol level HDS error.
 * E.g. it may be used to encode a {@link HDSStatus.PROTOCOL_SPECIFIC_ERROR} in the {@link Protocols.DATA_SEND} protocol.
 * @group HomeKit Data Streams (HDS)
 */
export declare class HDSProtocolError extends Error {
    reason: HDSProtocolSpecificErrorReason;
    /**
     * Initializes a new `HDSProtocolError`
     * @param reason - The {@link HDSProtocolSpecificErrorReason}.
     * Values MUST NOT be {@link HDSProtocolSpecificErrorReason.NORMAL}.
     */
    constructor(reason: HDSProtocolSpecificErrorReason);
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export interface HDSFrame {
    header: Buffer;
    cipheredPayload: Buffer;
    authTag: Buffer;
    plaintextPayload?: Buffer;
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum MessageType {
    EVENT = 1,
    REQUEST = 2,
    RESPONSE = 3
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export interface DataStreamMessage {
    type: MessageType;
    protocol: string;
    topic: string;
    id?: number;
    status?: HDSStatus;
    message: HDSMessage;
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum DataStreamServerEvent {
    /**
     * This event is emitted when a new client socket is received. At this point we have no idea to what
     * hap session this connection will be matched.
     */
    CONNECTION_OPENED = "connection-opened",
    /**
     * This event is emitted when the socket of a connection gets closed.
     */
    CONNECTION_CLOSED = "connection-closed"
}
export declare interface DataStreamServer {
    on(event: 'connection-opened', listener: (connection: DataStreamConnection) => void): this;
    on(event: 'connection-closed', listener: (connection: DataStreamConnection) => void): this;
    on(event: DataStreamServerEvent, listener: (connection: DataStreamConnection) => void): this;
    emit(event: 'connection-opened', connection: DataStreamConnection): boolean;
    emit(event: 'connection-closed', connection: DataStreamConnection): boolean;
}
/**
 * DataStreamServer which listens for incoming tcp connections and handles identification of new connections
 * @group HomeKit Data Streams (HDS)
 */
export declare class DataStreamServer extends EventEmitter {
    static readonly version = "1.0";
    private state;
    private static accessoryToControllerInfo;
    private static controllerToAccessoryInfo;
    private tcpServer?;
    private tcpPort?;
    /**
     * The prepared sessions which wait for a TCP server to start listening: the one that binds, or the one that starts once the closing one closed.
     */
    private readonly pendingBinds;
    preparedSessions: PreparedDataStreamSession[];
    private readonly preparedSessionStacks;
    private readonly connections;
    private readonly internalEventEmitter;
    constructor();
    /**
     * Registers a new event handler to handle incoming event messages.
     * The handler is only called for a connection if for the given protocol no ProtocolHandler
     * was registered on the connection level.
     *
     * @param protocol - name of the protocol to register the handler for
     * @param event - name of the event (also referred to as topic. See {@link Topics} for some known ones)
     * @param handler - function to be called for every occurring event
     */
    onEventMessage(protocol: string | Protocols, event: string | Topics, handler: GlobalEventHandler): this;
    /**
     * Removes a registered event handler.
     *
     * @param protocol - name of the protocol to unregister the handler for
     * @param event - name of the event (also referred to as topic. See {@link Topics} for some known ones)
     * @param handler - registered event handler
     */
    removeEventHandler(protocol: string | Protocols, event: string | Topics, handler: GlobalEventHandler): this;
    /**
     * Registers a new request handler to handle incoming request messages.
     * The handler is only called for a connection if for the given protocol no ProtocolHandler
     * was registered on the connection level.
     *
     * @param protocol - name of the protocol to register the handler for
     * @param request - name of the request (also referred to as topic. See {@link Topics} for some known ones)
     * @param handler - function to be called for every occurring request
     */
    onRequestMessage(protocol: string | Protocols, request: string | Topics, handler: GlobalRequestHandler): this;
    /**
     * Removes a registered request handler.
     *
     * @param protocol - name of the protocol to unregister the handler for
     * @param request - name of the request (also referred to as topic. See {@link Topics} for some known ones)
     * @param handler - registered request handler
     */
    removeRequestHandler(protocol: string | Protocols, request: string | Topics, handler: GlobalRequestHandler): this;
    prepareSession(connection: HAPConnection, controllerKeySalt: Buffer, callback: PrepareSessionCallback): void;
    private timeoutPreparedSession;
    private dropPreparedSession;
    private checkTCPServerEstablished;
    private startTCPServer;
    private listening;
    /**
     * Without a listener, an `error` event of the TCP server (it can't listen, or it can't accept a connection,
     * e.g. because the process ran out of file descriptors) is an uncaught exception.
     */
    private onServerError;
    /**
     * Answers everybody who waits for the TCP server to start listening with the given error, each of them once.
     */
    private failPendingBinds;
    private onConnection;
    private closeUnidentifiedConnections;
    private handleSessionIdentification;
    private handleMessageGlobally;
    private connectionClosed;
    private emitGuarded;
    private releaseListenersOnceDestroyed;
    private checkCloseable;
    /**
     * This method will fully stop the DataStreamServer.
     * A destroyed server stays destroyed: it never starts a TCP server again, and every later `prepareSession` is answered with an error.
     */
    destroy(): void;
    private closed;
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export type IdentificationCallback = (identifiedSession?: PreparedDataStreamSession) => void;
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum DataStreamConnectionEvent {
    /**
     * This event is emitted when the first HDSFrame is received from a new connection.
     * The connection expects the handler to identify the connection by trying to match the decryption keys.
     * If identification was successful the PreparedDataStreamSession should be supplied to the callback,
     * otherwise undefined should be supplied.
     */
    IDENTIFICATION = "identification",
    /**
     * This event is emitted when no handler could be found for the given protocol of an event or request message.
     */
    HANDLE_MESSAGE_GLOBALLY = "handle-message-globally",
    /**
     * This event is emitted when the socket of the connection was closed.
     */
    CLOSED = "closed"
}
export declare interface DataStreamConnection {
    on(event: 'identification', listener: (frame: HDSFrame, callback: IdentificationCallback) => void): this;
    on(event: 'handle-message-globally', listener: (message: DataStreamMessage) => void): this;
    on(event: 'closed', listener: () => void): this;
    emit(event: 'identification', frame: HDSFrame, callback: IdentificationCallback): boolean;
    emit(event: 'handle-message-globally', message: DataStreamMessage): boolean;
    emit(event: 'closed'): boolean;
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare enum HDSConnectionErrorType {
    ILLEGAL_STATE = 1,
    CLOSED_SOCKET = 2,
    MAX_PAYLOAD_LENGTH = 3
}
/**
 * @group HomeKit Data Streams (HDS)
 */
export declare class HDSConnectionError extends Error {
    readonly type: HDSConnectionErrorType;
    constructor(message: string, type: HDSConnectionErrorType);
}
/**
 * DataStream connection which holds any necessary state information, encryption and decryption keys, manages
 * protocol handlers and also handles sending and receiving of data stream frames.
 *
 * @group HomeKit Data Streams (HDS)
 */
export declare class DataStreamConnection extends EventEmitter {
    private static readonly MAX_PAYLOAD_LENGTH;
    private static readonly SOCKET_END_TIMEOUT;
    private socket;
    private connection?;
    readonly remoteAddress: string;
    private state;
    private accessoryToControllerEncryptionKey?;
    private controllerToAccessoryEncryptionKey?;
    private accessoryToControllerNonce;
    private readonly accessoryToControllerNonceBuffer;
    private controllerToAccessoryNonce;
    private readonly controllerToAccessoryNonceBuffer;
    private incompleteFrame;
    private incompleteFrameLength;
    private incompleteFrameNeeded;
    private readonly stack;
    private readonly protocolHandlers;
    private responseHandlers;
    private responseTimers;
    private readonly unansweredRequests;
    private dispatching?;
    private helloTimer?;
    constructor(socket: Socket);
    private handleHello;
    /**
     * Registers a new protocol handler to handle incoming messages.
     * The same protocol cannot be registered multiple times.
     *
     * @param protocol - name of the protocol to register the handler for
     * @param protocolHandler - object to be registered as protocol handler
     */
    addProtocolHandler(protocol: string | Protocols, protocolHandler: DataStreamProtocolHandler): boolean;
    /**
     * Removes a protocol handler if it is registered.
     *
     * @param protocol - name of the protocol to unregister the handler for
     * @param protocolHandler - object which will be unregistered
     */
    removeProtocolHandler(protocol: string | Protocols, protocolHandler: DataStreamProtocolHandler): void;
    /**
     * Sends a new event message to the connected client.
     *
     * Answers whether the socket took the frame with room to spare. A full socket still queues the frame and answers `false`, and a sender with much to
     * send waits for {@link drained} before its next frame. A connection that is not ready writes nothing and answers `true`, since there is nothing to
     * wait for.
     *
     * @param protocol - name of the protocol
     * @param event - name of the event (also referred to as topic. See {@link Topics} for some known ones)
     * @param message - message dictionary which gets sent along the event
     * @returns `false` where the socket's buffer is full, and `true` otherwise
     */
    sendEvent(protocol: string | Protocols, event: string | Topics, message?: HDSMessage): boolean;
    /**
     * Waits for the socket to take more after a send that answered `false`. The wait settles at the socket's drain, at its close or at the signal's abort,
     * whichever comes first, and at once where the signal is aborted already or the socket has closed, and it never rejects. A full socket emits no drain
     * once it is ending, which is why its close settles the wait: the end timer of {@link close} destroys a socket whose remote never closes it.
     *
     * @param signal - the sender's signal, whose abort ends the wait
     * @returns a promise that settles once the wait ends, leaving no listener on the socket or the signal
     */
    drained(signal: AbortSignal): Promise<void>;
    /**
     * Sends a new request message to the connected client.
     *
     * Throws an {@link HDSConnectionError} when the connection is closing or closed, is not identified yet, or the message is
     * too large, and the encoder's plain error for a message holding `undefined` inside a list. The callback is not called for
     * such a request.
     *
     * @param protocol - name of the protocol
     * @param request - name of the request (also referred to as topic. See {@link Topics} for some known ones)
     * @param message - message dictionary which gets sent along the request
     * @param callback - handler which gets supplied with the status and the message dictionary of the response, or with an
     * error when the response did not arrive within 10 seconds or the connection closed before it arrived
     */
    sendRequest(protocol: string | Protocols, request: string | Topics, message: HDSMessage | undefined, callback: ResponseHandler): void;
    /**
     * Send a new response message to a received request message to the client.
     *
     * @param protocol - name of the protocol
     * @param response - name of the response (also referred to as topic. See {@link Topics} for some known ones)
     * @param id - id from the request, to associate the response to the request
     * @param status - status indication if the request was successful. A status of zero indicates success.
     * @param message - message dictionary which gets sent along the response
     */
    sendResponse(protocol: string | Protocols, response: string | Topics, id: number, status?: HDSStatus, message?: HDSMessage): void;
    private onSocketData;
    private decodeHDSFrames;
    private keepIncompleteFrame;
    /**
     * Answers a request which no handler took care of, so the controller doesn't wait for a response which never comes.
     *
     * @private
     */
    respondToUnhandledRequest(message: DataStreamMessage): void;
    /**
     * Answers a request whose handler failed before any response answered it, by a throw or by the rejection of a promise it returned, with the
     * protocol-specific status of an unexpected failure, which keeps the controller from waiting for a response that never comes. A request a response
     * answered is answered nothing more. A failure during the request's synchronous dispatch is answered once that dispatch returns, and one after it at once.
     *
     * @private
     */
    respondToFailedRequest(message: DataStreamMessage): void;
    private respondWithStatus;
    private dispatchMessage;
    /**
     * @private
     */
    decryptHDSFrame(frame: HDSFrame, keyOverwrite?: Buffer): boolean;
    private decodePayloads;
    private sendHDSFrame;
    close(): void;
    isConsideredClosed(): boolean;
    /**
     * Whether the connection still waits for the first frame that identifies its prepared session.
     *
     * @private
     */
    isUnidentified(): boolean;
    private onHAPSessionClosed;
    private onSocketError;
    private onSocketClose;
    private emitGuarded;
}
