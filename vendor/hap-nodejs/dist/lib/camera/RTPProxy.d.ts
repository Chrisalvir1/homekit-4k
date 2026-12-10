import type { Socket, SocketType } from 'node:dgram';
import { Buffer } from 'node:buffer';
/**
 * @group Camera
 */
export interface RTPProxyOptions {
    disabled: boolean;
    isIPV6?: boolean;
    outgoingAddress: string;
    outgoingPort: number;
    outgoingSSRC: number;
}
/**
 * RTPProxy to proxy unencrypted RTP and RTCP
 *
 * In the early days of HomeKit camera support, HomeKit allowed for an unencrypted RTP stream.
 * The proxy was created to deal with RTCP and SSRC related stuff from external streams back in those days.
 * Later HomeKit removed support for unencrypted streams so it’s mostly no longer useful, only really for testing
 * with a custom HAP controller.
 * @group Camera
 */
export default class RTPProxy {
    options: RTPProxyOptions;
    startingPort: number;
    type: SocketType;
    outgoingAddress: string;
    outgoingPort: number;
    incomingPayloadType: number;
    outgoingSSRC: number;
    incomingSSRC: number | null;
    outgoingPayloadType: number | null;
    disabled: boolean;
    incomingRTPSocket: Socket;
    incomingRTCPSocket: Socket;
    outgoingSocket: Socket;
    serverAddress?: string;
    serverRTPPort?: number;
    serverRTCPPort?: number;
    private destroyed;
    constructor(options: RTPProxyOptions);
    setup(): Promise<void>;
    destroy(): void;
    incomingRTPPort(): number;
    incomingRTCPPort(): number;
    outgoingLocalPort(): number;
    setServerAddress(address: string): void;
    setServerRTPPort(port: number): void;
    setServerRTCPPort(port: number): void;
    setIncomingPayloadType(pt: number): void;
    setOutgoingPayloadType(pt: number): void;
    sendOut(msg: Buffer): void;
    sendBack(msg: Buffer): void;
    onBound(): void;
    rtpMessage(msg: Buffer): void;
    processRTCPMessage(msg: Buffer, transform: (pt: number, packet: Buffer) => Buffer): Buffer | null;
    rtcpMessage(msg: Buffer): void;
    rtcpReply(msg: Buffer): void;
    createSocket(type: SocketType): Promise<Socket>;
    createSocketPair(type: SocketType): Promise<Socket[]>;
}
