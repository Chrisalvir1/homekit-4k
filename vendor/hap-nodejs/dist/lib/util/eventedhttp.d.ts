import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { PairingStates } from '../../internal-types.js';
import type { CharacteristicValue, Nullable, SessionIdentifier } from '../../types.js';
import type { SRPServer } from './srp.js';
import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
/**
 * @group HAP Accessory Server
 */
export type HAPUsername = string;
/**
 * @group HAP Accessory Server
 */
export type EventName = string;
/**
 * Simple struct to hold vars needed to support HAP encryption.
 *
 * @group Cryptography
 */
export declare class HAPEncryption {
    readonly clientPublicKey: Buffer;
    readonly secretKey: Buffer;
    readonly publicKey: Buffer;
    readonly sharedSecret: Buffer;
    readonly hkdfPairEncryptionKey: Buffer;
    accessoryToControllerCount: number;
    controllerToAccessoryCount: number;
    accessoryToControllerKey: Buffer;
    controllerToAccessoryKey: Buffer;
    incompleteFrame?: Buffer;
    constructor(clientPublicKey: Buffer, secretKey: Buffer, publicKey: Buffer, sharedSecret: Buffer, hkdfPairEncryptionKey: Buffer);
}
/**
 * @group HAP Accessory Server
 */
export declare enum EventedHTTPServerEvent {
    LISTENING = "listening",
    CONNECTION_OPENED = "connection-opened",
    REQUEST = "request",
    CONNECTION_CLOSED = "connection-closed"
}
export declare interface EventedHTTPServer {
    on(event: 'listening', listener: (port: number, address: string) => void): this;
    on(event: 'connection-opened', listener: (connection: HAPConnection) => void): this;
    on(event: 'request', listener: (connection: HAPConnection, request: IncomingMessage, response: ServerResponse) => void): this;
    on(event: 'connection-closed', listener: (connection: HAPConnection) => void): this;
    emit(event: 'listening', port: number, address: string): boolean;
    emit(event: 'connection-opened', connection: HAPConnection): boolean;
    emit(event: 'request', connection: HAPConnection, request: IncomingMessage, response: ServerResponse): boolean;
    emit(event: 'connection-closed', connection: HAPConnection): boolean;
}
/**
 * EventedHTTPServer provides an HTTP-like server that supports HAP "extensions" for security and events.
 *
 * Implementation
 * --------------
 * In order to implement the "custom HTTP" server required by the HAP protocol (see HAPServer.ts) without completely
 * reinventing the wheel, we create both a generic TCP socket server and a standard Node HTTP server.
 * The TCP socket server acts as a proxy, allowing users of this class to transform data (for encryption) as necessary
 * and passing through bytes directly to the HTTP server for processing. This way we get Node to do all
 * the "heavy lifting" of HTTP like parsing headers and formatting responses.
 *
 * Events are sent by simply waiting for current HTTP traffic to subside and then sending a custom response packet
 * directly down the wire via the socket.
 *
 * Each connection to the main TCP server gets its own internal HTTP server, so we can track ongoing requests/responses
 * for safe event insertion.
 *
 * @group HAP Accessory Server
 */
export declare class EventedHTTPServer extends EventEmitter {
    private readonly owner?;
    private static readonly CONNECTION_TIMEOUT_LIMIT;
    private static readonly MAX_CONNECTION_IDLE_TIME;
    private readonly tcpServer;
    /**
     * Set of all currently connected HAP connections.
     */
    private readonly connections;
    /**
     * Session dictionary indexed by username/identifier. The username uniquely identifies every person added to the home.
     * So there can be multiple sessions open for a single username (multiple devices connected to the same Apple ID).
     */
    private readonly connectionsByUsername;
    private connectionIdleTimeout?;
    private connectionLoggingInterval?;
    /**
     * The port {@link listen} was asked for, to name it when the server fails before it has an address.
     */
    private requestedPort?;
    /**
     * @param owner - Names who the server belongs to, like the accessory. It is put in front of an error of the server.
     */
    constructor(owner?: (() => string) | undefined);
    /**
     * An error of the server itself, like a port which is in use, ends the process: nothing can serve the accessory without it.
     * Without a listener Node.js throws the bare error, which names neither the accessory nor the server it came from.
     * This throws as well, so it reaches the same `uncaughtException` handler, but with a message which says whose server failed.
     */
    private onServerError;
    private scheduleNextConnectionIdleTimeout;
    address(): AddressInfo;
    listen(targetPort: number, hostname?: string): void;
    stop(): void;
    destroy(): void;
    /**
     * Send an event notification for given characteristic and changed value to all connected clients.
     * If `originator` is specified, the given {@link HAPConnection} will be excluded from the broadcast.
     *
     * @param aid - The accessory id of the updated characteristic.
     * @param iid - The instance id of the updated characteristic.
     * @param value - The newly set value of the characteristic.
     * @param originator - If specified, the connection will not get an event message.
     * @param immediateDelivery - The HAP spec requires some characteristics to be delivered immediately.
     * Namely, for the {@link Characteristic.ButtonEvent} and the {@link Characteristic.ProgrammableSwitchEvent} characteristics.
     */
    broadcastEvent(aid: number, iid: number, value: Nullable<CharacteristicValue>, originator?: HAPConnection, immediateDelivery?: boolean): void;
    /**
     * Removes the event registrations every connection holds for the accessory with the given aid.
     *
     * @param aid - The accessory id of the accessory.
     * @returns the instance ids of the removed registrations, once for every connection that held one.
     */
    disableEventNotificationsForAccessory(aid: number): number[];
    /**
     * Removes the event registrations every connection holds for a characteristic which does not exist anymore.
     *
     * @param exists - Tells if the characteristic with the given ids still exists.
     * @returns the removed registrations, once for every connection that held one.
     */
    disableStaleEventNotifications(exists: (aid: number, iid: number) => boolean): EventName[];
    private onConnection;
    private handleConnectionAuthenticated;
    private handleConnectionClose;
    /**
     * This method is to be called when a given {@link HAPConnection} performs a request that should result in the disconnection
     * of all other {@link HAPConnection} with the same {@link HAPUsername}.
     *
     * The initiator MUST be in the middle of a http request where the response was not served yet.
     * Otherwise, the initiator connection might reside in a state where it isn't disconnected and can't make any further requests.
     *
     * @param initiator - The connection that requested to disconnect all connections of the same username.
     * @param username - The username for which all connections shall be closed.
     */
    static destroyExistingConnectionsAfterUnpair(initiator: HAPConnection, username: HAPUsername): void;
}
/**
 * @private
 * @group HAP Accessory Server
 */
export declare enum HAPConnectionState {
    CONNECTING = 0,// initial state, setup is going on
    FULLY_SET_UP = 1,// internal http server is running and connection is established
    AUTHENTICATED = 2,// encryption is set up
    TO_BE_TEARED_DOWN = 3,// when in this state, connection should be closed down after response was sent out
    CLOSING = 4,// close was called
    CLOSED = 5
}
/**
 * @group HAP Accessory Server
 */
export declare enum HAPConnectionEvent {
    REQUEST = "request",
    AUTHENTICATED = "authenticated",
    CLOSED = "closed"
}
export declare interface HAPConnection {
    on(event: 'request', listener: (request: IncomingMessage, response: ServerResponse) => void): this;
    on(event: 'authenticated', listener: (username: HAPUsername) => void): this;
    on(event: 'closed', listener: () => void): this;
    emit(event: 'request', request: IncomingMessage, response: ServerResponse): boolean;
    emit(event: 'authenticated', username: HAPUsername): boolean;
    emit(event: 'closed'): boolean;
}
/**
 * Manages a single iOS-initiated HTTP connection during its lifetime.
 * @group HAP Accessory Server
 */
export declare class HAPConnection extends EventEmitter {
    /**
     * Delay in milliseconds before queued (non-immediate) characteristic event notifications are coalesced and flushed on
     * the connection. HAP batches regular events so a burst of value changes produces a single notification rather than one
     * per change; events flagged for immediate delivery bypass this window entirely.
     */
    static readonly EVENT_COALESCING_DELAY = 250;
    /**
     * Time in milliseconds after which data received from the controller, which did not turn into a request by then,
     * no longer holds back event notifications.
     */
    static readonly INCOMING_DATA_TIMEOUT = 500;
    /**
     * Local addresses {@link getLocalNetworkInterface} has already warned about. An address can stay unmatchable for
     * good - Node.js leaves out interfaces that are up but have no link, like an unused docker0 bridge - and then
     * every connection to it would repeat the same warning.
     */
    private static readonly unmatchedLocalAddresses;
    /**
     * @private
     */
    readonly server: EventedHTTPServer;
    readonly sessionID: SessionIdentifier;
    private state;
    readonly localAddress: string;
    readonly remoteAddress: string;
    readonly remotePort: number;
    readonly networkInterface: string;
    private readonly tcpSocket;
    private readonly internalHttpServer;
    private httpSocket?;
    private internalHttpServerPort?;
    private internalHttpServerAddress?;
    lastSocketOperation: number;
    private pendingClientSocketData?;
    private handlingRequest;
    /**
     * The number of requests which arrived at the internal http server and were not answered yet.
     */
    private pendingRequests;
    /**
     * Runs out when data arrived which did not turn into a request, see {@link onTCPSocketData}.
     */
    private incomingDataTimeout?;
    /**
     * Byte offset in the stream read by {@link httpSocket} at which the last finished HTTP response ends.
     * The internal HTTP server hands us a response in chunks of at most 64 KiB, so the first chunk is not the whole response.
     */
    private httpResponseEnd?;
    username?: HAPUsername;
    encryption?: HAPEncryption;
    /**
     * @private
     */
    srpServer?: SRPServer;
    _pairSetupState?: PairingStates;
    _pairVerifyState?: PairingStates;
    private registeredEvents;
    private eventsTimer?;
    private readonly queuedEvents;
    /**
     * If true, the above {@link queuedEvents} contains events which are set to be delivered immediately!
     */
    private eventsQueuedForImmediateDelivery;
    timedWritePid?: number;
    timedWriteTimeout?: NodeJS.Timeout;
    constructor(server: EventedHTTPServer, clientSocket: Socket);
    private debugListenerRegistration;
    addListener(event: string | symbol, listener: (...args: any[]) => void): this;
    removeListener(event: string | symbol, listener: (...args: any[]) => void): this;
    off(event: string | symbol, listener: (...args: any[]) => void): this;
    /**
     * This method is called once the connection has gone through pair-verify.
     * As any HomeKit controller will initiate a pair-verify after the pair-setup procedure, this method is
     * not called on the initial pair-setup.
     *
     * Once this method has been called, the connection is authenticated and encryption is turned on.
     */
    connectionAuthenticated(username: HAPUsername): void;
    isAuthenticated(): boolean;
    /**
     * Whether the connection is alive: connecting, set up or authenticated, and not yet to be torn down, closing or closed. It decides no access, which
     * the server's own checks decide: a connection a server in insecure mode lets through is alive and never authenticated.
     * @returns Whether the connection is alive.
     */
    isAlive(): boolean;
    close(): void;
    closeConnectionAsOfUnpair(initiator: HAPConnection): void;
    sendEvent(aid: number, iid: number, value: Nullable<CharacteristicValue>, immediateDelivery?: boolean): void;
    private handleEventsTimeout;
    private writeQueuedEventNotifications;
    /**
     * This will create an EVENT/1.0 notification header with the provided event notification.
     * It must not be called while an HTTP request is in progress: the events wait in the queue until the response went out.
     *
     * @param notification - The event which should be sent out
     */
    private writeEventNotification;
    enableEventNotifications(aid: number, iid: number): void;
    disableEventNotifications(aid: number, iid: number): void;
    /**
     * Removes all event registrations of this connection for the accessory with the given aid.
     *
     * @param aid - The accessory id of the accessory.
     * @returns the instance ids of the removed registrations.
     */
    disableEventNotificationsForAccessory(aid: number): number[];
    /**
     * Removes the event registrations of this connection for a characteristic which does not exist anymore.
     *
     * @param exists - Tells if the characteristic with the given ids still exists.
     * @returns the removed registrations.
     */
    disableStaleEventNotifications(exists: (aid: number, iid: number) => boolean): EventName[];
    hasEventNotifications(aid: number, iid: number): boolean;
    getRegisteredEvents(): Set<EventName>;
    clearRegisteredEvents(): void;
    private encrypt;
    private decrypt;
    private onHttpServerListening;
    /**
     * This event handler is called when we receive data from a HomeKit controller on our tcp socket.
     * We store the data if the internal http server is not ready yet, or forward it to the http server.
     */
    private onTCPSocketData;
    /**
     * The internal HTTP server listens on a loopback port which any local process can connect to. Only our own proxy
     * socket may use it: a request on any other socket would run with the pairing state of this connection.
     */
    private isProxySocket;
    private onHttpServerConnection;
    /**
     * This event handler is called when the internal http server receives a request.
     * Meaning we received data from the HomeKit controller in {@link onTCPSocketData}, which then sent the
     * data unencrypted to the internal http server. And now it landed here, fully parsed as a http request.
     */
    private handleHttpServerRequest;
    /**
     * This event handler is called by the socket which is connected to our internal http server.
     * It is called with the response returned from the http server.
     * In this method we have to encrypt and forward the message back to the HomeKit controller.
     */
    private handleHttpServerResponse;
    /**
     * Called when a response finished and whenever a chunk of it was forwarded to the HomeKit controller.
     * Event notifications may only be written once every byte of the response went out, otherwise they would land
     * in the middle of its body.
     */
    private handleHttpResponseCompleteIfReceived;
    /**
     * Called once no request is left to answer: the events which had to wait may be written now.
     */
    private requestHandlingFinished;
    private handleTCPSocketWriteFulfilled;
    private onTCPSocketError;
    private onTCPSocketClose;
    private onHttpServerError;
    private onHttpServerClose;
    private onHttpSocketError;
    private onHttpSocketClose;
    getLocalAddress(ipVersion: 'ipv4' | 'ipv6'): string;
    /**
     * The internal HTTP server must only ever be reachable locally. If no loopback interface could be detected,
     * we still bind to the IPv4 loopback address instead of letting Node.js listen on every interface.
     */
    private static internalHttpServerListenAddress;
    private static getLocalNetworkInterface;
}
