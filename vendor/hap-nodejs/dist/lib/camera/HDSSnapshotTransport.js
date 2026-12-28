import { EventEmitter } from "node:events";
import createDebug from "debug";
import { HDSProtocolSpecificErrorReason, HDSStatus, Protocols, Topics, } from "../datastream/index.js";
const debug = createDebug("HAP-NodeJS:SecureVideo:Snapshot");
const CHUNK_SIZE = 0x40000;
const TIMEOUT_MS = 25000;
/**
 * Serves camera snapshots over the HDS `ipcamera.snapshot` data stream. iOS 27 fetches snapshots for the
 * secure video camera services through this relay instead of the legacy image resource request, so the
 * controller installs it on the recording data stream. The actual image is produced by the supplied handler.
 *
 * @group Camera Secure Video
 */
export class HDSSnapshotTransport {
    dataStreamManagement;
    snapshot;
    isActive;
    routed;
    diagnostic;
    transfers = new Set();
    captureInFlight;
    constructor(dataStreamManagement, snapshot, isActive, routed = false, diagnostic) {
        this.dataStreamManagement = dataStreamManagement;
        this.snapshot = snapshot;
        this.isActive = isActive;
        this.routed = routed;
        this.diagnostic = diagnostic;
        if (routed)
            return;
        dataStreamManagement.onRequestMessage(Protocols.DATA_SEND, Topics.OPEN, this.onOpen);
        dataStreamManagement.onEventMessage(Protocols.DATA_SEND, Topics.ACK, this.onAck);
        dataStreamManagement.onEventMessage(Protocols.DATA_SEND, Topics.CLOSE, this.onCloseEvent);
    }
    /** Removes the data stream handlers and cancels any in-flight transfers. Call when the controller is removed. */
    destroy() {
        this.dataStreamManagement.removeRequestHandler(Protocols.DATA_SEND, Topics.OPEN, this.onOpen);
        this.dataStreamManagement.removeEventHandler(Protocols.DATA_SEND, Topics.ACK, this.onAck);
        this.dataStreamManagement.removeEventHandler(Protocols.DATA_SEND, Topics.CLOSE, this.onCloseEvent);
        this.closeAll();
    }
    closeAll() {
        for (const transfer of [...this.transfers]) {
            this.finish(transfer, HDSProtocolSpecificErrorReason.CANCELLED);
        }
    }
    onOpen = (connection, id, message) => {
        if (message?.type === "ipcamera.snapshot") {
            this.open(connection, id, message);
        }
    };
    onAck = (connection, message) => {
        const transfer = this.find(connection, message?.streamId);
        if (transfer && transfer.sent && message?.endOfStream === true) {
            this.diagnostic?.("ack", { streamId: transfer.streamId });
            this.finish(transfer);
        }
    };
    onCloseEvent = (connection, message) => {
        const transfer = this.find(connection, message?.streamId);
        if (transfer) {
            this.diagnostic?.("peer-close", { streamId: transfer.streamId, reason: typeof message.reason === "number" ? message.reason : -1 });
            this.finish(transfer);
        }
    };
    find(connection, streamId) {
        return [...this.transfers].find(transfer => transfer.connection === connection && (streamId === undefined || transfer.streamId === streamId));
    }
    reject(connection, id, reason) {
        connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, { status: reason });
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    open(connection, id, message, register) {
        if (message.target !== "controller" || !Number.isSafeInteger(message.streamId) || message.streamId < 0) {
            this.reject(connection, id, HDSProtocolSpecificErrorReason.UNEXPECTED_FAILURE);
            return;
        }
        if (!this.isActive()) {
            this.reject(connection, id, HDSProtocolSpecificErrorReason.NOT_ALLOWED);
            return;
        }
        if (this.find(connection, message.streamId)) {
            this.reject(connection, id, HDSProtocolSpecificErrorReason.BUSY);
            return;
        }
        const transfer = { connection, streamId: message.streamId, sent: false, routedEvents: new EventEmitter(), onClose: () => this.finish(transfer) };
        this.transfers.add(transfer);
        if (register) {
            register({
                streamId: transfer.streamId,
                on: transfer.routedEvents.on.bind(transfer.routedEvents),
                acknowledge: event => this.onAck(connection, event),
                hubClose: event => this.onCloseEvent(connection, event),
                connectionClosed: transfer.onClose,
            });
        }
        else {
            connection.once("closed", transfer.onClose);
        }
        this.armTimeout(transfer);
        try {
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.SUCCESS, { status: 0 });
        }
        catch {
            this.finish(transfer);
            return;
        }
        this.diagnostic?.("open", { streamId: transfer.streamId });
        void this.sendImage(transfer);
    }
    captureSnapshot() {
        if (!this.captureInFlight) {
            this.captureInFlight = this.snapshot().finally(() => {
                this.captureInFlight = undefined;
            });
        }
        return this.captureInFlight;
    }
    async sendImage(transfer) {
        try {
            const jpeg = await this.captureSnapshot();
            if (!this.transfers.has(transfer)) {
                return;
            }
            if (!this.isActive()) {
                this.finish(transfer, HDSProtocolSpecificErrorReason.NOT_ALLOWED);
                return;
            }
            if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
                throw new Error("snapshot is empty or not JPEG");
            }
            for (let offset = 0, sequence = 1; offset < jpeg.length; offset += CHUNK_SIZE, sequence++) {
                if (!this.transfers.has(transfer)) {
                    return;
                }
                const data = jpeg.subarray(offset, offset + CHUNK_SIZE);
                const last = offset + data.length === jpeg.length;
                transfer.sent = last;
                transfer.connection.sendEvent(Protocols.DATA_SEND, Topics.DATA, {
                    streamId: transfer.streamId,
                    packets: [{
                            data,
                            metadata: {
                                dataType: "image",
                                dataSequenceNumber: 1,
                                dataChunkSequenceNumber: sequence,
                                isLastDataChunk: last,
                                ...(sequence === 1 ? { dataTotalSize: jpeg.length } : {}),
                            },
                        }],
                    endOfStream: last,
                });
                if (!last) {
                    await new Promise(resolve => setImmediate(resolve));
                }
            }
            this.diagnostic?.("sent", { streamId: transfer.streamId, bytes: jpeg.length, chunks: Math.ceil(jpeg.length / CHUNK_SIZE) });
            debug("sent %d bytes (stream %d)", jpeg.length, transfer.streamId);
            if (this.transfers.has(transfer)) {
                this.armTimeout(transfer);
            }
        }
        catch (error) {
            if (!this.transfers.has(transfer)) {
                return;
            }
            debug("snapshot failed: %s", error instanceof Error ? error.message : error);
            this.finish(transfer, HDSProtocolSpecificErrorReason.UNEXPECTED_FAILURE);
        }
    }
    armTimeout(transfer) {
        clearTimeout(transfer.timer);
        transfer.timer = setTimeout(() => this.finish(transfer, HDSProtocolSpecificErrorReason.TIMEOUT), TIMEOUT_MS);
        transfer.timer.unref?.();
    }
    finish(transfer, reason) {
        if (!this.transfers.delete(transfer)) {
            return;
        }
        this.diagnostic?.(reason === HDSProtocolSpecificErrorReason.TIMEOUT ? "timeout" : "close", { streamId: transfer.streamId, reason: reason ?? -1 });
        transfer.routedEvents.emit("closed");
        clearTimeout(transfer.timer);
        transfer.connection.removeListener("closed", transfer.onClose);
        if (reason !== undefined) {
            try {
                transfer.connection.sendEvent(Protocols.DATA_SEND, Topics.CLOSE, { streamId: transfer.streamId, reason });
            }
            catch {
                // connection already gone
            }
        }
    }
}
//# sourceMappingURL=HDSSnapshotTransport.js.map