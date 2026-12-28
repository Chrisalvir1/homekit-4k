import crypto from "crypto";
import createDebug from "debug";
import { EventEmitter } from "events";
import { BufferEventCommandType, CAMERA_CAPABILITIES_VERSION, CameraBufferEventType, CameraSensorIntent, CameraSensorType, decodeBufferActivityCommand, decodeBufferEventCommand, decodeBufferUploadCommand, decodeCameraClientCertificate, decodeCameraClientCSRRequest, decodeCameraKey, decodeCameraRecordingPublishingPoint, decodeCameraZones, decodeRTPSetupEndpoints, decodeRTPStreamingControl, decodeWebRTCProvideAnswer, decodeWebRTCReoffer, decodeWebRTCSolicitOffer, decodeWebRTCStreamingControl, decodeWebRTCUpdateSession, encodeBufferEventCommandResponse, encodeBufferUploadCommandResponse, encodeCameraCapabilities, encodeCameraClientCertificate, encodeCameraClientCertificateStatus, encodeCameraClientCSRResponse, encodeCameraKeyID, encodeCameraRecordingPublishingPoint, encodeCameraZones, encodeContributingSensors, encodeRTPSetupEndpointsResponse, encodeSensorUUID, encodeSessionStatus, encodeSupportedAudioStreamTiers, encodeSupportedVideoStreamTiers, encodeWebRTCReofferResponse, encodeWebRTCSolicitOfferResponse, RTPStreamingCommand, RTPStreamingStatus, StreamTierAudioCodec, WebRTCSolicitOfferStatus, WebRTCStreamingCommand, WebRTCStreamingStatus, } from "../camera/SecureVideoTypes.js";
import { deriveContentKey } from "../camera/CMAFEncryption.js";
import { CMAFIngest, formatUserAgent } from "../camera/CMAFIngest.js";
import { createClientCSR, generateClientKey } from "../camera/SecureVideoCredentials.js";
import { HDSSnapshotTransport } from "../camera/HDSSnapshotTransport.js";
import { EventTriggerOption, RecordingManagement } from "../camera/RecordingManagement.js";
import { RTPStreamManagement } from "../camera/RTPStreamManagement.js";
import { Characteristic, CharacteristicEventTypes, Perms } from "../Characteristic.js";
import { DataStreamManagement } from "../datastream/index.js";
import { HAPStatus } from "../HAPServer.js";
import { Service } from "../Service.js";
import { HapStatusError } from "../util/hapStatusError.js";
import * as uuid from "../util/uuid.js";
import { ResourceRequestReason } from "./CameraController.js";
const debug = createDebug("HAP-NodeJS:SecureVideo:Controller");
const MAX_QUEUED_EVENTS = 256;
const DEFAULT_MAX_WEBRTC_SESSIONS = 6;
// same budget as the image resource request of the CameraController (8s slow warning + 17s abort)
const SNAPSHOT_TIMEOUT_MS = 25000;
function setupEndpointsError(sessionIdentifier) {
    const emptySRTP = { cryptoSuite: 0, masterKey: Buffer.alloc(0), masterSalt: Buffer.alloc(0) };
    return {
        sessionIdentifier,
        status: 2,
        accessoryAddress: { version: "ipv4", address: "0.0.0.0", videoRTPPort: 0, audioRTPPort: 0 },
        video: emptySRTP,
        audio: emptySRTP,
        videoSSRC: 0,
        audioSSRC: 0,
    };
}
/**
 * @group Camera Secure Video
 */
export var SecureVideoControllerEvents;
(function (SecureVideoControllerEvents) {
    SecureVideoControllerEvents["ZONES_CHANGED"] = "zones-changed";
    SecureVideoControllerEvents["OPERATING_MODE_CHANGED"] = "operating-mode-changed";
})(SecureVideoControllerEvents || (SecureVideoControllerEvents = {}));
/**
 * Implements the camera services of the HomeKit Secure Video Open Source Compatibility Guide (WebRTC streaming,
 * multi-tier RTP streaming and CMAF ingest recording). Media handling is left to the supplied delegates.
 *
 * @group Camera Secure Video
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class SecureVideoController extends EventEmitter {
    static CONTROLLER_ID = "secure-video";
    capabilitiesService;
    globalOperatingModeService;
    motionZonesService;
    multiTierStreamManagementService;
    webrtcStreamManagementService;
    streamManagement;
    recordingManagement;
    bufferManagementService;
    keyManagementService;
    clientCertificateManagementService;
    motionService;
    microphoneService;
    speakerService;
    options;
    stateChangeDelegate;
    deserializing = false;
    motionServiceExternallySupplied = false;
    dataStreamManagement;
    snapshotTransport;
    cmafIngest;
    externalCleanups = [];
    webrtcSessions = new Map();
    lastResponses = new Map();
    readHandlers = new Set();
    events = [];
    eventSequenceNumber = 0n;
    // last CMAF session number used for an upload, the publishing point needs it unique and increasing since pairing
    cmafSessionNumber = 0n;
    zones;
    publishingPoint;
    privateKey;
    clientCertificate;
    ca;
    keys = new Map();
    currentKeyNumber;
    constructor(options) {
        super();
        this.options = options;
    }
    controllerId() {
        return SecureVideoController.CONTROLLER_ID;
    }
    /** Whether the camera is enabled in HomeKit, mirrored from the {@link Characteristic.HomeKitCameraActive} of the global operating mode. */
    get homeKitCameraActive() {
        return !!this.globalOperatingModeService?.getCharacteristic(Characteristic.HomeKitCameraActive).value;
    }
    /** The recording management service, see {@link recordingManagement}. */
    get recordingManagementService() {
        return this.recordingManagement?.recordingManagementService;
    }
    /** Whether recording is enabled by the user, mirrored from the {@link Characteristic.Active} of the recording management. */
    get recordingActive() {
        return !!this.recordingManagementService?.getCharacteristic(Characteristic.Active).value;
    }
    /** Whether audio recording is enabled by the user. */
    get recordingAudioActive() {
        return !!this.recordingManagementService?.getCharacteristic(Characteristic.RecordingAudioActive).value;
    }
    /** The configured motion zones and whether zone based motion detection is active. */
    get motionZones() {
        return {
            active: !!this.motionZonesService?.getCharacteristic(Characteristic.Active).value,
            zones: this.zones,
        };
    }
    /** Identifiers of the currently active WebRTC streaming sessions. */
    get activeWebRTCSessions() {
        return [...this.webrtcSessions.keys()];
    }
    /**
     * Whether streaming is currently allowed, honoring the global operating mode (camera active, streaming enabled and
     * not manually disabled). Pass a stream management service to additionally require its own streaming to be enabled.
     */
    streamingAllowed(service) {
        if (!this.homeKitCameraActive) {
            return false;
        }
        if (!this.globalOperatingModeService?.getCharacteristic(Characteristic.StreamingEnabled).value) {
            return false;
        }
        if (this.globalOperatingModeService.testCharacteristic(Characteristic.ManuallyDisabled)
            && this.globalOperatingModeService.getCharacteristic(Characteristic.ManuallyDisabled).value) {
            return false;
        }
        return !service || !!service.getCharacteristic(Characteristic.StreamingEnabled).value;
    }
    /** Reports a motion state change by updating the motion sensor's {@link Characteristic.MotionDetected}. */
    setMotionDetected(active) {
        this.motionService?.updateCharacteristic(Characteristic.MotionDetected, active);
    }
    ingestCredentials() {
        return {
            publishingPoint: this.publishingPoint,
            privateKey: this.privateKey?.export({ type: "pkcs8", format: "pem" }).toString(),
            clientCertificate: this.clientCertificate,
            ca: this.ca,
            keys: [...this.keys.entries()].map(([keyNumber, key]) => ({ keyNumber, key })),
            currentKeyNumber: this.currentKeyNumber,
        };
    }
    defaultUserAgent() {
        return {
            software: "HomeKit4K",
            vendor: "HomeKit 4K",
            model: "IP Camera",
            firmwareVersion: "0.8.3",
        };
    }
    /** Signals whether the CMAF ingest client certificate needs to be (re)issued by the HomeKit HomeHub. */
    setClientCertificateNeedsUpdate(needsUpdate) {
        this.clientCertificateManagementService?.updateCharacteristic(Characteristic.CameraClientCertificateStatus, encodeCameraClientCertificateStatus(needsUpdate).toString("base64"));
    }
    /** Ends the WebRTC streaming session with the given identifier and notifies the delegate. */
    async endWebRTCSession(sessionIdentifier, origin = "controller-cleanup") {
        if (!this.webrtcSessions.delete(sessionIdentifier)) {
            return;
        }
        this.updateWebRTCSessionCount();
        await this.options.webrtc.delegate.handleEndSession(sessionIdentifier, origin);
    }
    constructServices() {
        return this.buildServiceMap({}).serviceMap;
    }
    initWithServices(serviceMap) {
        const result = this.buildServiceMap(serviceMap);
        if (result.updated) {
            return result.serviceMap;
        }
    }
    configureServices() {
        const { sensor, video, audio } = this.options;
        const sensorUUID = encodeSensorUUID(sensor.uuid).toString("base64");
        const videoTiers = encodeSupportedVideoStreamTiers({
            codec: video.codec,
            payloadType: video.payloadType ?? 99,
            tiers: video.tiers,
        }).toString("base64");
        const audioTiers = audio
            ? encodeSupportedAudioStreamTiers({ codec: StreamTierAudioCodec.OPUS, payloadType: audio.payloadType ?? 110, tiers: [audio.tier] }).toString("base64")
            : "";
        const capabilities = this.capabilitiesService;
        capabilities.setCharacteristic(Characteristic.Version, CAMERA_CAPABILITIES_VERSION);
        this.registerRead(capabilities.getCharacteristic(Characteristic.CameraCapabilitiesConfiguration), () => encodeCameraCapabilities({
            version: 1,
            sensors: [{
                    width: sensor.width,
                    height: sensor.height,
                    sensorUUID: sensor.uuid,
                    type: sensor.type ?? CameraSensorType.PRIMARY,
                    intent: sensor.intent ?? CameraSensorIntent.MAIN,
                    videoStreams: video.tiers.map(tier => ({
                        identifier: uuid.generate(`${sensor.uuid}:tier:${tier.identifier}`),
                        quality: tier.quality,
                        width: tier.width,
                        height: tier.height,
                        frameRate: tier.frameRate,
                        averageBitrate: tier.targetAverageBitrate,
                        peakBitrate: tier.peakBitrate,
                    })),
                }],
        }).toString("base64"));
        const operatingMode = this.globalOperatingModeService;
        for (const characteristic of [Characteristic.HomeKitCameraActive, Characteristic.StreamingEnabled, Characteristic.CameraOperatingModeIndicator]) {
            operatingMode.getCharacteristic(characteristic).on(CharacteristicEventTypes.CHANGE, () => {
                this.updateStatusActive();
                this.emit(SecureVideoControllerEvents.OPERATING_MODE_CHANGED);
                this.stateChangeDelegate?.();
            });
        }
        if (operatingMode.testCharacteristic(Characteristic.ManuallyDisabled)) {
            operatingMode.getCharacteristic(Characteristic.ManuallyDisabled).on(CharacteristicEventTypes.CHANGE, () => this.updateStatusActive());
        }
        const zones = this.motionZonesService;
        zones.setCharacteristic(Characteristic.Version, CAMERA_CAPABILITIES_VERSION);
        zones.getCharacteristic(Characteristic.Active).on(CharacteristicEventTypes.CHANGE, () => {
            this.emit(SecureVideoControllerEvents.ZONES_CHANGED, this.zones, this.motionZones.active);
            this.stateChangeDelegate?.();
        });
        this.registerRead(zones.getCharacteristic(Characteristic.CameraZones), () => this.zones ? encodeCameraZones(this.zones).toString("base64") : "");
        this.handleTLVWrite(zones.getCharacteristic(Characteristic.CameraZones), value => {
            this.zones = value.length ? decodeCameraZones(value) : undefined;
            this.emit(SecureVideoControllerEvents.ZONES_CHANGED, this.zones, this.motionZones.active);
            this.stateChangeDelegate?.();
            return undefined;
        });
        const rtp = this.multiTierStreamManagementService;
        rtp.setCharacteristic(Characteristic.SensorUUID, sensorUUID);
        rtp.setCharacteristic(Characteristic.SupportedVideoStreamTiers, videoTiers);
        rtp.setCharacteristic(Characteristic.SupportedAudioStreamTiers, audioTiers);
        // SRTP_CRYPTO_SUITE: AES_CM_128_HMAC_SHA1_80
        rtp.setCharacteristic(Characteristic.SupportedRTPConfiguration, Buffer.from([0x02, 0x01, 0x00]).toString("base64"));
        rtp.getCharacteristic(Characteristic.StreamingEnabled).on(CharacteristicEventTypes.CHANGE, () => this.updateStatusActive());
        this.handleTLVWrite(rtp.getCharacteristic(Characteristic.SetupEndpoints), (value, connection) => this.handleSetupEndpoints(value, connection));
        this.handleTLVWrite(rtp.getCharacteristic(Characteristic.RTPStreamingControl), value => this.handleRTPStreamingControl(value));
        const webrtc = this.webrtcStreamManagementService;
        // A HomeKit HomeHub finds one stream management service through the other's linked services when
        // setting up a remote stream; a shared sensor uuid alone does not establish the association.
        webrtc.addLinkedService(rtp);
        rtp.addLinkedService(webrtc);
        webrtc.setCharacteristic(Characteristic.SensorUUID, sensorUUID);
        webrtc.setCharacteristic(Characteristic.WebRTCSupportedVideoStreamTiers, videoTiers);
        webrtc.setCharacteristic(Characteristic.WebRTCSupportedAudioStreamTiers, audioTiers);
        webrtc.setCharacteristic(Characteristic.WebRTCNumberOfActiveSessions, 0);
        webrtc.getCharacteristic(Characteristic.StreamingEnabled).on(CharacteristicEventTypes.CHANGE, () => this.updateStatusActive());
        this.handleTLVWrite(webrtc.getCharacteristic(Characteristic.WebRTCSolicitOffer), value => this.handleSolicitOffer(value));
        this.handleTLVWrite(webrtc.getCharacteristic(Characteristic.WebRTCProvideAnswer), value => this.handleProvideAnswer(value));
        this.handleTLVWrite(webrtc.getCharacteristic(Characteristic.WebRTCReoffer), value => this.handleReoffer(value));
        this.handleTLVWrite(webrtc.getCharacteristic(Characteristic.WebRTCUpdateSession), value => this.handleUpdateSession(value));
        this.handleTLVWrite(webrtc.getCharacteristic(Characteristic.WebRTCStreamingControl), value => this.handleWebRTCStreamingControl(value));
        const recordingManagement = this.recordingManagement;
        this.dataStreamManagement = recordingManagement.dataStreamManagement;
        const dataStreamService = this.dataStreamManagement.getService();
        const recOperatingMode = recordingManagement.operatingModeService;
        // A HomeKit HomeHub locates the stream management services through the recording data stream they link to.
        rtp.addLinkedService(dataStreamService);
        webrtc.addLinkedService(dataStreamService);
        if (!this.options.ingest) {
            rtp.addLinkedService(operatingMode);
            if (recOperatingMode)
                rtp.addLinkedService(recOperatingMode);
            webrtc.addLinkedService(operatingMode);
            if (recOperatingMode)
                webrtc.addLinkedService(recOperatingMode);
            dataStreamService.addLinkedService(rtp);
            dataStreamService.addLinkedService(webrtc);
            if (this.streamManagement) {
                const legacyRtp = this.streamManagement.getService();
                legacyRtp.addLinkedService(dataStreamService);
                legacyRtp.addLinkedService(operatingMode);
                if (recOperatingMode)
                    legacyRtp.addLinkedService(recOperatingMode);
                dataStreamService.addLinkedService(legacyRtp);
                operatingMode.addLinkedService(legacyRtp);
                if (recOperatingMode)
                    recOperatingMode.addLinkedService(legacyRtp);
            }
        }
        if (this.options.snapshot) {
            // iOS 27 fetches snapshots for the secure video services over HDS instead of the legacy image resource
            this.snapshotTransport = new HDSSnapshotTransport(this.dataStreamManagement, this.options.snapshot, () => this.homeKitCameraActive);
        }
        const recording = recordingManagement.recordingManagementService;
        if (!this.options.ingest) {
            recording.addLinkedService(rtp);
            recording.addLinkedService(webrtc);
            recording.addLinkedService(dataStreamService);
            if (recOperatingMode)
                recording.addLinkedService(recOperatingMode);
            operatingMode.addLinkedService(rtp);
            operatingMode.addLinkedService(webrtc);
        }
        if (recOperatingMode) {
            if (!this.options.ingest) {
                recOperatingMode.addLinkedService(rtp);
                recOperatingMode.addLinkedService(webrtc);
                recOperatingMode.addLinkedService(recording);
            }
            this.onExternalChange(recOperatingMode.getCharacteristic(Characteristic.HomeKitCameraActive), change => {
                if (operatingMode.getCharacteristic(Characteristic.HomeKitCameraActive).value !== change.newValue) {
                    operatingMode.updateCharacteristic(Characteristic.HomeKitCameraActive, change.newValue);
                }
                this.updateStatusActive();
                this.emit(SecureVideoControllerEvents.OPERATING_MODE_CHANGED);
                this.stateChangeDelegate?.();
            });
            operatingMode.getCharacteristic(Characteristic.HomeKitCameraActive).on(CharacteristicEventTypes.CHANGE, change => {
                if (recOperatingMode.getCharacteristic(Characteristic.HomeKitCameraActive).value !== change.newValue) {
                    recOperatingMode.updateCharacteristic(Characteristic.HomeKitCameraActive, change.newValue);
                }
            });
        }
        for (const characteristic of [Characteristic.Active, Characteristic.RecordingAudioActive]) {
            this.onExternalChange(recording.getCharacteristic(characteristic), () => {
                if (this.deserializing) {
                    return;
                }
                this.options.ingest?.diagnostic?.("RecordingActive", {
                    active: this.recordingActive,
                    audioActive: this.recordingAudioActive,
                });
                this.options.ingest?.delegate.updateRecordingActive?.(this.recordingActive, this.recordingAudioActive);
                this.stateChangeDelegate?.();
            });
        }
        if (this.options.ingest) {
            this.configureCMAFIngestServices();
        }
        if (!this.motionServiceExternallySupplied && this.motionService) {
            this.motionService.setCharacteristic(Characteristic.StatusActive, true);
        }
        if (this.motionService) {
            recording.addLinkedService(this.motionService);
            recordingManagement.sensorServices.push(this.motionService);
            this.onExternalChange(this.motionService.getCharacteristic(Characteristic.MotionEnabled), () => this.stateChangeDelegate?.());
            this.onExternalChange(this.motionService.getCharacteristic(Characteristic.MotionDetected), change => {
                if (change.oldValue === change.newValue) {
                    return;
                }
                const active = !!change.newValue;
                this.motionService.updateCharacteristic(Characteristic.ContributingSensors, encodeContributingSensors(active ? [this.options.sensor.uuid] : []).toString("base64"));
                this.pushEvent({ type: CameraBufferEventType.MOTION, active });
            });
        }
        this.updateStatusActive();
    }
    onExternalChange(characteristic, listener) {
        characteristic.on(CharacteristicEventTypes.CHANGE, listener);
        this.externalCleanups.push(() => characteristic.removeListener(CharacteristicEventTypes.CHANGE, listener));
    }
    configureCMAFIngestServices() {
        const ingestOptions = this.options.ingest;
        this.cmafIngest = new CMAFIngest(ingestOptions.delegate, {
            userAgent: () => formatUserAgent(ingestOptions.userAgent?.() ?? this.defaultUserAgent()),
            credentials: () => this.ingestCredentials(),
            nextSessionNumber: () => {
                this.cmafSessionNumber += 1n;
                this.stateChangeDelegate?.();
                return this.cmafSessionNumber;
            },
            contentKey: () => {
                if (ingestOptions.encrypt === false || this.currentKeyNumber === undefined) {
                    return undefined;
                }
                const key = this.keys.get(this.currentKeyNumber);
                return key && deriveContentKey(key, this.currentKeyNumber);
            },
            sensorUUID: () => this.options.sensor.uuid,
            reportSessionStart: cmafSessionId => this.pushEvent({ type: CameraBufferEventType.CMAF_SESSION_START, cmafSessionId }),
            reportSessionStop: cmafSessionId => {
                this.pushEvent({ type: CameraBufferEventType.CMAF_SESSION_STOP, cmafSessionId });
                ingestOptions.delegate.handleUploadResult?.(cmafSessionId);
            },
            reportError: (cmafSessionId, error, detail) => {
                this.pushEvent({ type: CameraBufferEventType.CMAF_ERROR, cmafSessionId, error });
                ingestOptions.delegate.handleUploadResult?.(cmafSessionId, error, detail);
            },
            diagnostic: ingestOptions.diagnostic,
        });
        const buffer = this.bufferManagementService;
        buffer.setCharacteristic(Characteristic.BufferEventSequenceNumber, Number(this.eventSequenceNumber & 0xffffffffn));
        this.handleTLVWrite(buffer.getCharacteristic(Characteristic.BufferUploadCommand), value => this.handleBufferUpload(value));
        this.handleTLVWrite(buffer.getCharacteristic(Characteristic.BufferActivityCommand), value => {
            const request = decodeBufferActivityCommand(value);
            debug("buffer activity %o", request);
            ingestOptions.diagnostic?.("buffer-activity", {
                activity: Number(request.activity),
                durationMs: Number(request.duration),
            });
            ingestOptions.delegate.handleBufferActivity?.(request);
            return undefined;
        });
        this.handleTLVWrite(buffer.getCharacteristic(Characteristic.BufferEventCommand), value => this.handleBufferEventCommand(value));
        this.registerRead(buffer.getCharacteristic(Characteristic.CameraRecordingPublishingPoint), () => this.publishingPoint ? encodeCameraRecordingPublishingPoint(this.publishingPoint).toString("base64") : "");
        this.handleTLVWrite(buffer.getCharacteristic(Characteristic.CameraRecordingPublishingPoint), value => {
            const publishingPoint = value.length ? decodeCameraRecordingPublishingPoint(value) : undefined;
            // Never reset cmafSessionNumber when the hub updates or rotates the publishing point:
            // hub handoffs can keep the same iCloud zone while changing URL tokens, and iCloud
            // rejects reused session_<n> paths with HTTP 400.
            this.publishingPoint = publishingPoint;
            ingestOptions.diagnostic?.("publishing-point", {
                configured: Boolean(this.publishingPoint),
                caCount: this.publishingPoint?.serverCACertificates.length ?? 0,
            });
            ingestOptions.delegate.updatePublishingPoint?.(this.publishingPoint);
            this.stateChangeDelegate?.();
            return undefined;
        });
        const keys = this.keyManagementService;
        this.registerRead(keys.getCharacteristic(Characteristic.CameraKeyID), () => this.currentKeyNumber !== undefined ? encodeCameraKeyID(this.currentKeyNumber).toString("base64") : "");
        this.handleTLVWrite(keys.getCharacteristic(Characteristic.CameraKey), value => {
            if (!value.length) {
                this.keys.clear();
                this.currentKeyNumber = undefined;
                ingestOptions.diagnostic?.("key-provision", { keys: 0 });
                this.stateChangeDelegate?.();
                return undefined;
            }
            const { key, keyNumber } = decodeCameraKey(value);
            this.keys.set(keyNumber, key);
            this.currentKeyNumber = keyNumber;
            keys.getCharacteristic(Characteristic.CameraKeyID).sendEventNotification(encodeCameraKeyID(keyNumber).toString("base64"));
            ingestOptions.diagnostic?.("key-provision", { keys: this.keys.size, currentKeyNumber: String(keyNumber) });
            this.stateChangeDelegate?.();
            return undefined;
        });
        const certificates = this.clientCertificateManagementService;
        certificates.setCharacteristic(Characteristic.CameraClientCertificateStatus, encodeCameraClientCertificateStatus(!this.clientCertificate).toString("base64"));
        this.handleTLVWrite(certificates.getCharacteristic(Characteristic.CameraClientCSR), value => {
            const nonce = decodeCameraClientCSRRequest(value);
            this.privateKey ??= generateClientKey();
            const commonName = ingestOptions.certificateCommonName ?? this.options.sensor.uuid;
            const { csr, nonceSignature } = createClientCSR(this.privateKey, commonName, nonce);
            ingestOptions.diagnostic?.("csr", { csrBytes: csr.length });
            this.stateChangeDelegate?.();
            return encodeCameraClientCSRResponse(csr, nonceSignature);
        });
        this.registerRead(certificates.getCharacteristic(Characteristic.CameraClientCertificate), () => this.clientCertificate
            ? encodeCameraClientCertificate({ clientCertificate: this.clientCertificate, ca: this.ca }).toString("base64")
            : "");
        this.handleTLVWrite(certificates.getCharacteristic(Characteristic.CameraClientCertificate), value => {
            const { clientCertificate, ca } = value.length ? decodeCameraClientCertificate(value) : { clientCertificate: undefined, ca: undefined };
            this.clientCertificate = clientCertificate;
            this.ca = ca;
            this.setClientCertificateNeedsUpdate(!clientCertificate);
            ingestOptions.diagnostic?.("client-certificate", { installed: Boolean(clientCertificate) });
            ingestOptions.delegate.updateClientCertificate?.(!!clientCertificate);
            this.stateChangeDelegate?.();
            return undefined;
        });
    }
    /**
     * @private
     */
    handleSnapshotRequest(height, width, accessoryName, reason) {
        const snapshot = this.options.snapshot;
        if (!snapshot) {
            return Promise.reject(HAPStatus.RESOURCE_DOES_NOT_EXIST);
        }
        const operatingMode = this.recordingManagement?.operatingModeService;
        if (!this.homeKitCameraActive || !operatingMode?.getCharacteristic(Characteristic.HomeKitCameraActive).value) {
            debug("[%s] rejecting snapshot as the HomeKit camera is disabled", accessoryName);
            return Promise.reject(HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE);
        }
        if (!operatingMode.getCharacteristic(Characteristic.EventSnapshotsActive).value) {
            if (reason == null) {
                return Promise.reject(HAPStatus.INSUFFICIENT_PRIVILEGES);
            }
            else if (reason === ResourceRequestReason.EVENT) {
                debug("[%s] rejecting snapshot as event snapshots are disabled", accessoryName);
                return Promise.reject(HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE);
            }
        }
        if (!operatingMode.getCharacteristic(Characteristic.PeriodicSnapshotsActive).value) {
            if (reason == null) {
                return Promise.reject(HAPStatus.INSUFFICIENT_PRIVILEGES);
            }
            else if (reason === ResourceRequestReason.PERIODIC) {
                debug("[%s] rejecting snapshot as periodic snapshots are disabled", accessoryName);
                return Promise.reject(HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE);
            }
        }
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                debug("[%s] the snapshot handler did not respond within %dms", accessoryName, SNAPSHOT_TIMEOUT_MS);
                reject(HAPStatus.OPERATION_TIMED_OUT);
            }, SNAPSHOT_TIMEOUT_MS);
            timeout.unref();
            snapshot({ height, width, reason }).then(buffer => {
                clearTimeout(timeout);
                resolve(buffer);
            }, error => {
                clearTimeout(timeout);
                debug("[%s] error getting snapshot: %s", accessoryName, error instanceof Error ? error.message : error);
                reject(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
            });
        });
    }
    handleControllerRemoved() {
        this.handleFactoryReset();
        this.snapshotTransport?.destroy();
        this.snapshotTransport = undefined;
        this.cmafIngest?.destroy();
        this.cmafIngest = undefined;
        this.recordingManagement?.destroy();
        this.recordingManagement = undefined;
        for (const cleanup of this.externalCleanups) {
            cleanup();
        }
        this.externalCleanups.length = 0;
        this.removeAllListeners();
    }
    handleFactoryReset() {
        for (const sessionIdentifier of [...this.webrtcSessions.keys()]) {
            this.endWebRTCSession(sessionIdentifier).catch(error => debug("failed to end session %s: %s", sessionIdentifier, error));
        }
        this.recordingManagement?.handleFactoryReset();
        this.events = [];
        this.eventSequenceNumber = 0n;
        this.cmafSessionNumber = 0n;
        this.zones = undefined;
        this.publishingPoint = undefined;
        this.privateKey = undefined;
        this.clientCertificate = undefined;
        this.ca = undefined;
        this.keys.clear();
        this.currentKeyNumber = undefined;
        this.lastResponses.clear();
    }
    serialize() {
        const operatingMode = this.globalOperatingModeService;
        return {
            homeKitCameraActive: Number(operatingMode?.getCharacteristic(Characteristic.HomeKitCameraActive).value ?? 1),
            operatingModeIndicator: Number(operatingMode?.getCharacteristic(Characteristic.CameraOperatingModeIndicator).value ?? 1),
            globalStreamingEnabled: !!operatingMode?.getCharacteristic(Characteristic.StreamingEnabled).value,
            webrtcStreamingEnabled: !!this.webrtcStreamManagementService?.getCharacteristic(Characteristic.StreamingEnabled).value,
            rtpStreamingEnabled: !!this.multiTierStreamManagementService?.getCharacteristic(Characteristic.StreamingEnabled).value,
            motionEnabled: !!this.motionService?.getCharacteristic(Characteristic.MotionEnabled).value,
            motionZonesActive: Number(this.motionZonesService?.getCharacteristic(Characteristic.Active).value ?? 0),
            zones: this.zones ? encodeCameraZones(this.zones).toString("base64") : undefined,
            recordingManagement: (() => {
                const rec = this.recordingManagement?.serialize();
                if (!rec)
                    return undefined;
                return {
                    ...rec,
                    recordingActive: !!this.recordingManagementService?.getCharacteristic(Characteristic.Active).value,
                    recordingAudioActive: !!this.recordingManagementService?.getCharacteristic(Characteristic.RecordingAudioActive).value,
                    eventSnapshotsActive: !!this.operatingModeService?.getCharacteristic(Characteristic.EventSnapshotsActive).value,
                    homeKitCameraActive: !!this.operatingModeService?.getCharacteristic(Characteristic.HomeKitCameraActive).value,
                    periodicSnapshotsActive: !!this.operatingModeService?.getCharacteristic(Characteristic.PeriodicSnapshotsActive).value,
                };
            })(),
            publishingPoint: this.publishingPoint ? encodeCameraRecordingPublishingPoint(this.publishingPoint).toString("base64") : undefined,
            privateKey: this.privateKey?.export({ type: "pkcs8", format: "pem" }).toString(),
            clientCertificate: this.clientCertificate?.toString("base64"),
            ca: this.ca?.toString("base64"),
            keys: [...this.keys.entries()].map(([keyNumber, key]) => ({ keyNumber: keyNumber.toString(), key: key.toString("base64") })),
            currentKeyNumber: this.currentKeyNumber?.toString(),
            eventSequenceNumber: this.eventSequenceNumber.toString(),
            cmafSessionNumber: this.cmafSessionNumber.toString(),
        };
    }
    deserialize(serialized) {
        this.deserializing = true;
        try {
            const operatingMode = this.globalOperatingModeService;
            if (serialized.homeKitCameraActive !== undefined) {
                operatingMode?.updateCharacteristic(Characteristic.HomeKitCameraActive, serialized.homeKitCameraActive);
            }
            // HAP 2.2.3 normalized the BOOL characteristic to true/false. HAP 2.3.0
            // preserves numeric enum input, so normalize explicitly to keep v0.6.31
            // observable state and persisted configuration behavior unchanged.
            if (serialized.operatingModeIndicator !== undefined) {
                operatingMode?.updateCharacteristic(Characteristic.CameraOperatingModeIndicator, !!serialized.operatingModeIndicator);
            }
            if (serialized.globalStreamingEnabled !== undefined) {
                operatingMode?.updateCharacteristic(Characteristic.StreamingEnabled, serialized.globalStreamingEnabled);
            }
            if (serialized.webrtcStreamingEnabled !== undefined) {
                this.webrtcStreamManagementService?.updateCharacteristic(Characteristic.StreamingEnabled, serialized.webrtcStreamingEnabled);
            }
            if (serialized.rtpStreamingEnabled !== undefined) {
                this.multiTierStreamManagementService?.updateCharacteristic(Characteristic.StreamingEnabled, serialized.rtpStreamingEnabled);
            }
            if (serialized.motionEnabled !== undefined) {
                this.motionService?.updateCharacteristic(Characteristic.MotionEnabled, serialized.motionEnabled);
            }
            if (serialized.motionZonesActive !== undefined) {
                this.motionZonesService?.updateCharacteristic(Characteristic.Active, serialized.motionZonesActive);
            }
            if (serialized.recordingManagement) {
                try {
                    this.recordingManagement?.deserialize(serialized.recordingManagement);
                }
                catch (error) {
                    debug("ignoring malformed recordingManagement state during deserialize: %s", error instanceof Error ? error.message : error);
                }
                const rm = serialized.recordingManagement;
                if (rm.recordingActive !== undefined) {
                    this.recordingManagementService?.updateCharacteristic(Characteristic.Active, rm.recordingActive);
                }
                if (rm.recordingAudioActive !== undefined) {
                    this.recordingManagementService?.updateCharacteristic(Characteristic.RecordingAudioActive, rm.recordingAudioActive);
                }
                if (rm.eventSnapshotsActive !== undefined) {
                    this.operatingModeService?.updateCharacteristic(Characteristic.EventSnapshotsActive, rm.eventSnapshotsActive);
                }
                if (rm.homeKitCameraActive !== undefined && serialized.homeKitCameraActive === undefined) {
                    this.operatingModeService?.updateCharacteristic(Characteristic.HomeKitCameraActive, rm.homeKitCameraActive);
                }
                if (rm.periodicSnapshotsActive !== undefined) {
                    this.operatingModeService?.updateCharacteristic(Characteristic.PeriodicSnapshotsActive, rm.periodicSnapshotsActive);
                }
                if (serialized.homeKitCameraActive !== undefined) {
                    operatingMode?.updateCharacteristic(Characteristic.HomeKitCameraActive, serialized.homeKitCameraActive);
                }
            }
            this.zones = serialized.zones ? decodeCameraZones(Buffer.from(serialized.zones, "base64")) : undefined;
            this.publishingPoint = serialized.publishingPoint
                ? decodeCameraRecordingPublishingPoint(Buffer.from(serialized.publishingPoint, "base64"))
                : undefined;
            this.privateKey = serialized.privateKey ? crypto.createPrivateKey(serialized.privateKey) : undefined;
            this.clientCertificate = serialized.clientCertificate ? Buffer.from(serialized.clientCertificate, "base64") : undefined;
            this.ca = serialized.ca ? Buffer.from(serialized.ca, "base64") : undefined;
            this.keys.clear();
            for (const { keyNumber, key } of serialized.keys ?? []) {
                this.keys.set(BigInt(keyNumber), Buffer.from(key, "base64"));
            }
            this.currentKeyNumber = serialized.currentKeyNumber !== undefined ? BigInt(serialized.currentKeyNumber) : undefined;
            this.eventSequenceNumber = BigInt(serialized.eventSequenceNumber ?? "0");
            this.cmafSessionNumber = BigInt(serialized.cmafSessionNumber ?? "0");
            this.bufferManagementService?.updateCharacteristic(Characteristic.BufferEventSequenceNumber, Number(this.eventSequenceNumber & 0xffffffffn));
            this.setClientCertificateNeedsUpdate(!this.clientCertificate);
            this.updateStatusActive();
        }
        finally {
            this.deserializing = false;
        }
        this.options.ingest?.diagnostic?.("cmaf-credentials-state", {
            recordingActive: this.recordingActive,
            recordingAudioActive: this.recordingAudioActive,
            hasPublishingPoint: Boolean(this.publishingPoint),
            hasClientCert: Boolean(this.clientCertificate),
            hasPrivateKey: Boolean(this.privateKey),
            keysCount: this.keys.size,
            cmafSessionNumber: String(this.cmafSessionNumber),
            seq: Number(this.eventSequenceNumber & 0xffffffffn),
        });
        if (this.options.ingest) {
            this.options.ingest.delegate.updatePublishingPoint?.(this.publishingPoint);
            this.options.ingest.delegate.updateClientCertificate?.(Boolean(this.clientCertificate));
            this.options.ingest.diagnostic?.("RecordingActive", {
                active: this.recordingActive,
                audioActive: this.recordingAudioActive,
            });
            this.options.ingest.delegate.updateRecordingActive?.(this.recordingActive, this.recordingAudioActive);
        }
    }
    setupStateChangeDelegate(delegate) {
        const guarded = delegate
            ? () => {
                if (!this.deserializing) {
                    delegate();
                }
            }
            : undefined;
        this.stateChangeDelegate = guarded;
        this.recordingManagement?.setupStateChangeDelegate(guarded);
    }
    buildServiceMap(existing) {
        const serviceMap = { ...existing };
        let updated = false;
        function ensure(key, create) {
            if (!serviceMap[key]) {
                serviceMap[key] = create();
                updated = true;
            }
            return serviceMap[key];
        }
        this.capabilitiesService = ensure("capabilities", () => new Service.CameraCapabilities("", ""));
        this.globalOperatingModeService = ensure("globalOperatingMode", () => {
            const service = new Service.CameraGlobalOperatingMode("", "");
            service.setCharacteristic(Characteristic.HomeKitCameraActive, Characteristic.HomeKitCameraActive.ON);
            service.setCharacteristic(Characteristic.StreamingEnabled, true);
            service.setCharacteristic(Characteristic.CameraOperatingModeIndicator, Characteristic.CameraOperatingModeIndicator.ENABLE);
            service.setCharacteristic(Characteristic.ThirdPartyCameraActive, Characteristic.ThirdPartyCameraActive.OFF);
            return service;
        });
        this.motionZonesService = ensure("motionZones", () => new Service.CameraMotionZones("", ""));
        this.multiTierStreamManagementService = ensure("multiTierStreamManagement", () => {
            const service = new Service.CameraMultiTierRTPStreamManagement("", "");
            service.setCharacteristic(Characteristic.StreamingEnabled, true);
            return service;
        });
        this.webrtcStreamManagementService = ensure("webrtcStreamManagement", () => {
            const service = new Service.CameraWebRTCStreamManagement("", "");
            service.setCharacteristic(Characteristic.StreamingEnabled, true);
            return service;
        });
        const streamingDelegate = this.options.ingest
            ? undefined
            : (this.options.streamingDelegate || this.options.rtp?.delegate);
        if (streamingDelegate) {
            const streamingOptions = this.options.streamingOptions || {
                supportedCryptoSuites: [0],
                video: {
                    codec: { profiles: [0, 1, 2], levels: [0, 1, 2] },
                    resolutions: [
                        [this.options.sensor.width, this.options.sensor.height, 30],
                        [1920, 1080, 30],
                        [1280, 720, 30],
                        [640, 360, 30],
                    ],
                },
                audio: {
                    codecs: [
                        { type: "OPUS", audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
                        { type: "AAC-eld", audioChannels: 1, bitrate: 0, samplerate: [24] },
                    ],
                    comfort_noise: false,
                },
            };
            this.streamManagement = new RTPStreamManagement(0, streamingOptions, streamingDelegate, serviceMap.streamManagement0, () => !this.homeKitCameraActive);
            if (!serviceMap.streamManagement0) {
                serviceMap.streamManagement0 = this.streamManagement.getService();
                updated = true;
            }
        }
        else if (serviceMap.streamManagement0) {
            // Controlled HAP graph migration when enabling CMAF: drop legacy CameraRTPStreamManagement
            // while preserving all remaining service IIDs, accessory identity, and pairings.
            delete serviceMap.streamManagement0;
            this.streamManagement = undefined;
            updated = true;
        }
        const { recording } = this.options;
        const eventTriggers = new Set([EventTriggerOption.MOTION, ...(recording.options.overrideEventTriggerOptions ?? [])]);
        if (serviceMap.recordingManagement && serviceMap.cameraOperatingMode && serviceMap.dataStreamTransportManagement) {
            this.recordingManagement = new RecordingManagement(recording.options, recording.delegate, eventTriggers, {
                recordingManagement: serviceMap.recordingManagement,
                operatingMode: serviceMap.cameraOperatingMode,
                dataStreamManagement: new DataStreamManagement(serviceMap.dataStreamTransportManagement),
            });
        }
        else {
            this.recordingManagement = new RecordingManagement(recording.options, recording.delegate, eventTriggers);
            serviceMap.recordingManagement = this.recordingManagement.recordingManagementService;
            serviceMap.cameraOperatingMode = this.recordingManagement.operatingModeService;
            serviceMap.dataStreamTransportManagement = this.recordingManagement.dataStreamManagement.getService();
            updated = true;
        }
        const recordingService = this.recordingManagement.recordingManagementService;
        if (!recordingService.testCharacteristic(Characteristic.RecordingAudioActive)) {
            recordingService.addCharacteristic(Characteristic.RecordingAudioActive);
        }
        // the buffer, key and certificate management services signal a CMAF accessory-direct-upload camera to the
        // HomeKit HomeHub. They are only added when an ingest delegate is supplied; without them the hub records
        // over the classic HDS bulk-send path.
        if (this.options.ingest) {
            this.bufferManagementService = ensure("bufferManagement", () => new Service.CameraBufferManagement("", ""));
            this.keyManagementService = ensure("keyManagement", () => new Service.CameraKeyManagement("", ""));
            this.clientCertificateManagementService = ensure("clientCertificateManagement", () => new Service.CameraClientCertificateManagement("", ""));
        }
        else {
            for (const key of ["bufferManagement", "keyManagement", "clientCertificateManagement"]) {
                if (serviceMap[key]) {
                    delete serviceMap[key];
                    updated = true;
                }
            }
        }
        if (this.options.audio) {
            this.microphoneService = ensure("microphone", () => {
                const service = new Service.Microphone("", "");
                service.setCharacteristic(Characteristic.Volume, 100);
                return service;
            });
        }
        else if (serviceMap.microphone) {
            delete serviceMap.microphone;
            updated = true;
        }
        if (this.options.audio?.twoWayAudio) {
            this.speakerService = ensure("speaker", () => {
                const service = new Service.Speaker("", "");
                service.setCharacteristic(Characteristic.Volume, 100);
                return service;
            });
        }
        else if (serviceMap.speaker) {
            delete serviceMap.speaker;
            updated = true;
        }
        if (this.options.motionService) {
            this.motionService = this.options.motionService;
            this.motionServiceExternallySupplied = true;
            if (serviceMap.motionSensor) {
                delete serviceMap.motionSensor;
                updated = true;
            }
        }
        else {
            this.motionService = ensure("motionSensor", () => new Service.MotionSensor("", ""));
        }
        for (const characteristic of [Characteristic.ContributingSensors, Characteristic.MotionEnabled]) {
            if (!this.motionService.testCharacteristic(characteristic)) {
                this.motionService.addCharacteristic(characteristic);
            }
        }
        if (!serviceMap.motionSensor || this.motionServiceExternallySupplied) {
            this.motionService.setCharacteristic(Characteristic.MotionEnabled, true);
        }
        return { serviceMap, updated };
    }
    updateStatusActive() {
        const rtp = this.multiTierStreamManagementService;
        rtp?.updateCharacteristic(Characteristic.StatusActive, this.streamingAllowed(rtp));
        const webrtc = this.webrtcStreamManagementService;
        if (webrtc) {
            if (!webrtc.testCharacteristic(Characteristic.StatusActive)) {
                webrtc.addOptionalCharacteristic(Characteristic.StatusActive);
            }
            webrtc.updateCharacteristic(Characteristic.StatusActive, this.streamingAllowed(webrtc));
        }
        if (this.streamManagement) {
            // StreamingStatus is intentionally private in HAP-NodeJS; retain the exact v0.6.31 values.
            this.streamManagement._updateStreamStatus(this.homeKitCameraActive ? 0 : 2);
        }
    }
    updateWebRTCSessionCount() {
        this.webrtcStreamManagementService?.updateCharacteristic(Characteristic.WebRTCNumberOfActiveSessions, Math.min(255, this.webrtcSessions.size));
    }
    pushEvent(event) {
        this.eventSequenceNumber += 1n;
        const queued = { ...event, sequenceNumber: this.eventSequenceNumber };
        this.events.push(queued);
        if (this.events.length > MAX_QUEUED_EVENTS) {
            this.events.splice(0, this.events.length - MAX_QUEUED_EVENTS);
        }
        debug("queued buffer event %o", queued);
        this.bufferManagementService?.updateCharacteristic(Characteristic.BufferEventSequenceNumber, Number(this.eventSequenceNumber & 0xffffffffn));
        this.stateChangeDelegate?.();
    }
    handleBufferEventCommand(value) {
        const request = decodeBufferEventCommand(value);
        debug("buffer event command %o", request);
        this.options.ingest?.diagnostic?.("buffer-event", {
            command: Number(request.command),
            seq: request.sequenceNumber !== undefined ? Number(request.sequenceNumber) : -1,
            limit: request.limit !== undefined ? Number(request.limit) : -1,
        });
        if (request.command === BufferEventCommandType.ACKNOWLEDGE) {
            const acknowledged = request.sequenceNumber ?? this.eventSequenceNumber;
            this.events = this.events.filter(event => event.sequenceNumber > acknowledged);
            return encodeBufferEventCommandResponse([]);
        }
        const from = request.sequenceNumber ?? 0n;
        const limit = request.limit && request.limit > 0n ? Number(request.limit) : this.events.length;
        return encodeBufferEventCommandResponse(this.events.filter(event => event.sequenceNumber >= from).slice(0, limit));
    }
    handleBufferUpload(value) {
        const request = decodeBufferUploadCommand(value);
        debug("buffer upload command %o", request);
        if (!this.cmafIngest) {
            throw new HapStatusError(HAPStatus.RESOURCE_DOES_NOT_EXIST);
        }
        const clipId = this.cmafIngest.handleUploadCommand(request);
        this.options.ingest?.diagnostic?.("buffer-upload", {
            sessionId: String(request.sessionId),
            clipId: String(clipId),
            command: Number(request.command),
            hasStart: request.start !== undefined,
            hasStop: request.stop !== undefined,
            stopAction: request.stopAction ?? 0,
        });
        return encodeBufferUploadCommandResponse(clipId);
    }
    async handleSetupEndpoints(value, connection) {
        const request = decodeRTPSetupEndpoints(value);
        debug("setup endpoints %o", request);
        const delegate = this.options.rtp.delegate;
        if (!connection) {
            return encodeRTPSetupEndpointsResponse(setupEndpointsError(request.sessionIdentifier));
        }
        const version = request.controllerAddress.version;
        const sourceAddress = connection.getLocalAddress(version);
        try {
            const response = await delegate.prepareStream({
                sessionIdentifier: request.sessionIdentifier,
                addressVersion: version,
                targetAddress: request.controllerAddress.address,
                sourceAddress,
                controllerVideoPort: request.controllerAddress.videoRTPPort,
                controllerAudioPort: request.controllerAddress.audioRTPPort,
                video: request.video,
                audio: request.audio,
            });
            return encodeRTPSetupEndpointsResponse({
                sessionIdentifier: request.sessionIdentifier,
                status: 0,
                accessoryAddress: {
                    version,
                    address: response.addressOverride ?? sourceAddress,
                    videoRTPPort: response.videoPort,
                    audioRTPPort: response.audioPort,
                },
                video: response.video,
                audio: response.audio,
                videoSSRC: response.videoSSRC,
                audioSSRC: response.audioSSRC,
            });
        }
        catch (error) {
            debug("setup endpoints failed: %s", error);
            return encodeRTPSetupEndpointsResponse(setupEndpointsError(request.sessionIdentifier));
        }
    }
    async handleRTPStreamingControl(value) {
        const request = decodeRTPStreamingControl(value);
        debug("rtp streaming control %o", request);
        const delegate = this.options.rtp.delegate;
        try {
            if (request.command === RTPStreamingCommand.START) {
                if (!this.streamingAllowed(this.multiTierStreamManagementService)) {
                    return encodeSessionStatus(request.sessionIdentifier, RTPStreamingStatus.ERROR);
                }
                await delegate.startStream({
                    sessionIdentifier: request.sessionIdentifier,
                    videoTier: request.videoTier ?? 0,
                    videoSSRC: request.videoSSRC ?? 0,
                    audioTier: request.audioTier,
                    audioSSRC: request.audioSSRC,
                });
            }
            else {
                await delegate.stopStream(request.sessionIdentifier);
            }
            return encodeSessionStatus(request.sessionIdentifier, RTPStreamingStatus.SUCCESS);
        }
        catch (error) {
            debug("rtp streaming control failed: %s", error);
            return encodeSessionStatus(request.sessionIdentifier, RTPStreamingStatus.ERROR);
        }
    }
    async handleSolicitOffer(value) {
        const options = decodeWebRTCSolicitOffer(value);
        const delegate = this.options.webrtc.delegate;
        if (!this.streamingAllowed(this.webrtcStreamManagementService)) {
            const status = !this.homeKitCameraActive ? WebRTCSolicitOfferStatus.PRIVACY_MODE_ACTIVE : WebRTCSolicitOfferStatus.ERROR;
            return encodeWebRTCSolicitOfferResponse({ status });
        }
        if (this.webrtcSessions.size >= (this.options.webrtc.maxSessions ?? DEFAULT_MAX_WEBRTC_SESSIONS)) {
            return encodeWebRTCSolicitOfferResponse({ status: WebRTCSolicitOfferStatus.ERROR });
        }
        const sessionIdentifier = uuid.unparse(crypto.randomBytes(16));
        this.webrtcSessions.set(sessionIdentifier, { sessionIdentifier, answered: false });
        this.updateWebRTCSessionCount();
        try {
            const offer = await delegate.handleSolicitOffer({ sessionIdentifier, options });
            return encodeWebRTCSolicitOfferResponse({
                sessionIdentifier,
                sdpOffer: offer.sdpOffer,
                candidates: offer.candidates,
                status: WebRTCSolicitOfferStatus.SUCCESS,
                sframe: offer.sframe,
            });
        }
        catch (error) {
            debug("solicit offer failed: %s", error);
            this.webrtcSessions.delete(sessionIdentifier);
            this.updateWebRTCSessionCount();
            return encodeWebRTCSolicitOfferResponse({ status: WebRTCSolicitOfferStatus.ERROR });
        }
    }
    async handleProvideAnswer(value) {
        const request = decodeWebRTCProvideAnswer(value);
        const session = this.webrtcSessions.get(request.sessionIdentifier);
        if (!session) {
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.UNKNOWN_SESSION_IDENTIFIER);
        }
        try {
            await this.options.webrtc.delegate.handleProvideAnswer(request);
            session.answered = true;
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.SUCCESS);
        }
        catch (error) {
            debug("provide answer failed: %s", error);
            await this.endWebRTCSession(request.sessionIdentifier, "answer-error").catch(() => undefined);
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.ERROR);
        }
    }
    async handleReoffer(value) {
        const request = decodeWebRTCReoffer(value);
        if (!this.webrtcSessions.has(request.sessionIdentifier)) {
            return encodeWebRTCReofferResponse({ sessionIdentifier: request.sessionIdentifier, status: WebRTCStreamingStatus.UNKNOWN_SESSION_IDENTIFIER });
        }
        try {
            const answer = await this.options.webrtc.delegate.handleReoffer(request);
            return encodeWebRTCReofferResponse({
                sessionIdentifier: request.sessionIdentifier,
                sdpAnswer: answer.sdpAnswer,
                status: WebRTCStreamingStatus.SUCCESS,
                sframe: answer.sframe,
            });
        }
        catch (error) {
            debug("reoffer failed: %s", error);
            return encodeWebRTCReofferResponse({ sessionIdentifier: request.sessionIdentifier, status: WebRTCStreamingStatus.ERROR });
        }
    }
    async handleUpdateSession(value) {
        const request = decodeWebRTCUpdateSession(value);
        if (!this.webrtcSessions.has(request.sessionIdentifier)) {
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.UNKNOWN_SESSION_IDENTIFIER);
        }
        try {
            await this.options.webrtc.delegate.handleUpdateSession(request);
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.SUCCESS);
        }
        catch (error) {
            debug("update session failed: %s", error);
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.ERROR);
        }
    }
    async handleWebRTCStreamingControl(value) {
        const request = decodeWebRTCStreamingControl(value);
        if (!this.webrtcSessions.has(request.sessionIdentifier)) {
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.UNKNOWN_SESSION_IDENTIFIER);
        }
        try {
            if (request.command !== WebRTCStreamingCommand.END) {
                debug("unknown WebRTC control command: %d", request.command);
                return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.ERROR);
            }
            await this.endWebRTCSession(request.sessionIdentifier, "control-end");
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.SUCCESS);
        }
        catch (error) {
            debug("end session failed: %s", error);
            return encodeSessionStatus(request.sessionIdentifier, WebRTCStreamingStatus.ERROR);
        }
    }
    registerRead(characteristic, read) {
        this.readHandlers.add(characteristic.UUID);
        characteristic.onGet(() => this.lastResponses.get(characteristic.UUID) ?? read());
    }
    handleTLVWrite(characteristic, handler) {
        const name = characteristic.displayName;
        if (!this.readHandlers.has(characteristic.UUID)) {
            characteristic.onGet(() => this.lastResponses.get(characteristic.UUID) ?? "");
        }
        characteristic.onSet(async (value, _context, connection) => {
            let response;
            try {
                response = await handler(Buffer.from(String(value), "base64"), connection);
            }
            catch (error) {
                if (error instanceof HapStatusError) {
                    throw error;
                }
                debug("%s write failed: %s", name, error);
                throw new HapStatusError(HAPStatus.INVALID_VALUE_IN_REQUEST);
            }
            if (response === undefined) {
                return;
            }
            const encoded = response.toString("base64");
            this.lastResponses.set(characteristic.UUID, encoded);
            // Setup Endpoints has no write-response permission, the controller reads the result back instead
            if (!characteristic.props.perms.includes(Perms.WRITE_RESPONSE)) {
                return;
            }
            return encoded;
        });
    }
}
//# sourceMappingURL=SecureVideoController.js.map