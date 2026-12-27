/* global NodeJS */
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import createDebug from 'debug';
import { Access, Characteristic, CharacteristicEventTypes } from '../Characteristic.js';
import { DataStreamConnectionEvent, DataStreamManagement, HDSConnectionError, HDSConnectionErrorType, HDSProtocolError, HDSProtocolSpecificErrorReason, HDSStatus, Protocols, Topics, } from '../datastream/index.js';
import { HAPStatus } from '../HAPServer.js';
import { Service } from '../Service.js';
import { errorMessage, errorStack } from '../util/errors.js';
import { HapStatusError } from '../util/hapStatusError.js';
import * as tlv from '../util/tlv.js';
import { AudioBitrate } from './index.js';
const debug = createDebug('HAP-NodeJS:Camera:RecordingManagement');
const hksvDebug = createDebug('HAP-NodeJS:HKSV');
/**
 * Describes the Event trigger.
 *
 * @group Camera
 */
export var EventTriggerOption;
(function (EventTriggerOption) {
    /**
     * The Motion trigger. If enabled motion should trigger the start of a recording.
     */
    EventTriggerOption[EventTriggerOption["MOTION"] = 1] = "MOTION";
    /**
     * The Doorbell trigger. If enabled a doorbell button press should trigger the start of a recording.
     *
     * Note: While the doorbell is defined by the HomeKit specification and HAP-NodeJS supports (and the
     * {@link RecordingManagement} advertises support for it), HomeKit HomeHubs will (as of now, iOS 15-16)
     * never enable Doorbell triggers. Seemingly this is currently unsupported by Apple.
     * See https://github.com/homebridge/HAP-NodeJS/issues/976#issuecomment-1280301989.
     */
    EventTriggerOption[EventTriggerOption["DOORBELL"] = 2] = "DOORBELL";
})(EventTriggerOption || (EventTriggerOption = {}));
/**
 * @group Camera
 */
export var MediaContainerType;
(function (MediaContainerType) {
    MediaContainerType[MediaContainerType["FRAGMENTED_MP4"] = 0] = "FRAGMENTED_MP4";
})(MediaContainerType || (MediaContainerType = {}));
var VideoCodecConfigurationTypes;
(function (VideoCodecConfigurationTypes) {
    VideoCodecConfigurationTypes[VideoCodecConfigurationTypes["CODEC_TYPE"] = 1] = "CODEC_TYPE";
    VideoCodecConfigurationTypes[VideoCodecConfigurationTypes["CODEC_PARAMETERS"] = 2] = "CODEC_PARAMETERS";
    VideoCodecConfigurationTypes[VideoCodecConfigurationTypes["ATTRIBUTES"] = 3] = "ATTRIBUTES";
})(VideoCodecConfigurationTypes || (VideoCodecConfigurationTypes = {}));
var VideoCodecParametersTypes;
(function (VideoCodecParametersTypes) {
    VideoCodecParametersTypes[VideoCodecParametersTypes["PROFILE_ID"] = 1] = "PROFILE_ID";
    VideoCodecParametersTypes[VideoCodecParametersTypes["LEVEL"] = 2] = "LEVEL";
    VideoCodecParametersTypes[VideoCodecParametersTypes["BITRATE"] = 3] = "BITRATE";
    VideoCodecParametersTypes[VideoCodecParametersTypes["IFRAME_INTERVAL"] = 4] = "IFRAME_INTERVAL";
})(VideoCodecParametersTypes || (VideoCodecParametersTypes = {}));
var VideoAttributesTypes;
(function (VideoAttributesTypes) {
    VideoAttributesTypes[VideoAttributesTypes["IMAGE_WIDTH"] = 1] = "IMAGE_WIDTH";
    VideoAttributesTypes[VideoAttributesTypes["IMAGE_HEIGHT"] = 2] = "IMAGE_HEIGHT";
    VideoAttributesTypes[VideoAttributesTypes["FRAME_RATE"] = 3] = "FRAME_RATE";
})(VideoAttributesTypes || (VideoAttributesTypes = {}));
var SelectedCameraRecordingConfigurationTypes;
(function (SelectedCameraRecordingConfigurationTypes) {
    SelectedCameraRecordingConfigurationTypes[SelectedCameraRecordingConfigurationTypes["SELECTED_RECORDING_CONFIGURATION"] = 1] = "SELECTED_RECORDING_CONFIGURATION";
    SelectedCameraRecordingConfigurationTypes[SelectedCameraRecordingConfigurationTypes["SELECTED_VIDEO_CONFIGURATION"] = 2] = "SELECTED_VIDEO_CONFIGURATION";
    SelectedCameraRecordingConfigurationTypes[SelectedCameraRecordingConfigurationTypes["SELECTED_AUDIO_CONFIGURATION"] = 3] = "SELECTED_AUDIO_CONFIGURATION";
})(SelectedCameraRecordingConfigurationTypes || (SelectedCameraRecordingConfigurationTypes = {}));
/**
 * @group Camera
 */
export var AudioRecordingCodecType;
(function (AudioRecordingCodecType) {
    AudioRecordingCodecType[AudioRecordingCodecType["AAC_LC"] = 0] = "AAC_LC";
    AudioRecordingCodecType[AudioRecordingCodecType["AAC_ELD"] = 1] = "AAC_ELD";
})(AudioRecordingCodecType || (AudioRecordingCodecType = {}));
/**
 * @group Camera
 */
export var AudioRecordingSamplerate;
(function (AudioRecordingSamplerate) {
    AudioRecordingSamplerate[AudioRecordingSamplerate["KHZ_8"] = 0] = "KHZ_8";
    AudioRecordingSamplerate[AudioRecordingSamplerate["KHZ_16"] = 1] = "KHZ_16";
    AudioRecordingSamplerate[AudioRecordingSamplerate["KHZ_24"] = 2] = "KHZ_24";
    AudioRecordingSamplerate[AudioRecordingSamplerate["KHZ_32"] = 3] = "KHZ_32";
    AudioRecordingSamplerate[AudioRecordingSamplerate["KHZ_44_1"] = 4] = "KHZ_44_1";
    AudioRecordingSamplerate[AudioRecordingSamplerate["KHZ_48"] = 5] = "KHZ_48";
})(AudioRecordingSamplerate || (AudioRecordingSamplerate = {}));
var SupportedVideoRecordingConfigurationTypes;
(function (SupportedVideoRecordingConfigurationTypes) {
    SupportedVideoRecordingConfigurationTypes[SupportedVideoRecordingConfigurationTypes["VIDEO_CODEC_CONFIGURATION"] = 1] = "VIDEO_CODEC_CONFIGURATION";
})(SupportedVideoRecordingConfigurationTypes || (SupportedVideoRecordingConfigurationTypes = {}));
var SupportedCameraRecordingConfigurationTypes;
(function (SupportedCameraRecordingConfigurationTypes) {
    SupportedCameraRecordingConfigurationTypes[SupportedCameraRecordingConfigurationTypes["PREBUFFER_LENGTH"] = 1] = "PREBUFFER_LENGTH";
    SupportedCameraRecordingConfigurationTypes[SupportedCameraRecordingConfigurationTypes["EVENT_TRIGGER_OPTIONS"] = 2] = "EVENT_TRIGGER_OPTIONS";
    SupportedCameraRecordingConfigurationTypes[SupportedCameraRecordingConfigurationTypes["MEDIA_CONTAINER_CONFIGURATIONS"] = 3] = "MEDIA_CONTAINER_CONFIGURATIONS";
})(SupportedCameraRecordingConfigurationTypes || (SupportedCameraRecordingConfigurationTypes = {}));
var MediaContainerConfigurationTypes;
(function (MediaContainerConfigurationTypes) {
    MediaContainerConfigurationTypes[MediaContainerConfigurationTypes["MEDIA_CONTAINER_TYPE"] = 1] = "MEDIA_CONTAINER_TYPE";
    MediaContainerConfigurationTypes[MediaContainerConfigurationTypes["MEDIA_CONTAINER_PARAMETERS"] = 2] = "MEDIA_CONTAINER_PARAMETERS";
})(MediaContainerConfigurationTypes || (MediaContainerConfigurationTypes = {}));
var MediaContainerParameterTypes;
(function (MediaContainerParameterTypes) {
    MediaContainerParameterTypes[MediaContainerParameterTypes["FRAGMENT_LENGTH"] = 1] = "FRAGMENT_LENGTH";
})(MediaContainerParameterTypes || (MediaContainerParameterTypes = {}));
var AudioCodecParametersTypes;
(function (AudioCodecParametersTypes) {
    AudioCodecParametersTypes[AudioCodecParametersTypes["CHANNEL"] = 1] = "CHANNEL";
    AudioCodecParametersTypes[AudioCodecParametersTypes["BIT_RATE"] = 2] = "BIT_RATE";
    AudioCodecParametersTypes[AudioCodecParametersTypes["SAMPLE_RATE"] = 3] = "SAMPLE_RATE";
    AudioCodecParametersTypes[AudioCodecParametersTypes["MAX_AUDIO_BITRATE"] = 4] = "MAX_AUDIO_BITRATE";
})(AudioCodecParametersTypes || (AudioCodecParametersTypes = {}));
var AudioCodecConfigurationTypes;
(function (AudioCodecConfigurationTypes) {
    AudioCodecConfigurationTypes[AudioCodecConfigurationTypes["CODEC_TYPE"] = 1] = "CODEC_TYPE";
    AudioCodecConfigurationTypes[AudioCodecConfigurationTypes["CODEC_PARAMETERS"] = 2] = "CODEC_PARAMETERS";
})(AudioCodecConfigurationTypes || (AudioCodecConfigurationTypes = {}));
var SupportedAudioRecordingConfigurationTypes;
(function (SupportedAudioRecordingConfigurationTypes) {
    SupportedAudioRecordingConfigurationTypes[SupportedAudioRecordingConfigurationTypes["AUDIO_CODEC_CONFIGURATION"] = 1] = "AUDIO_CODEC_CONFIGURATION";
})(SupportedAudioRecordingConfigurationTypes || (SupportedAudioRecordingConfigurationTypes = {}));
/**
 * @group Camera
 */
export var PacketDataType;
(function (PacketDataType) {
    /**
     * mp4 moov box
     */
    PacketDataType["MEDIA_INITIALIZATION"] = "mediaInitialization";
    /**
     * mp4 moof + mdat boxes
     */
    PacketDataType["MEDIA_FRAGMENT"] = "mediaFragment";
})(PacketDataType || (PacketDataType = {}));
/**
 * @group Camera
 */
export class RecordingManagement {
    options;
    delegate;
    stateChangeDelegate;
    supportedCameraRecordingConfiguration;
    supportedVideoRecordingConfiguration;
    supportedAudioRecordingConfiguration;
    /**
     * 32 bit mask of enabled {@link EventTriggerOption}s.
     */
    eventTriggerOptions;
    recordingManagementService;
    operatingModeService;
    dataStreamManagement;
    /**
     * The currently active recording stream.
     * Any camera only supports one stream at a time.
     */
    recordingStream;
    selectedConfiguration;
    /**
     * Array of sensor services (e.g. {@link Service.MotionSensor} or {@link Service.OccupancySensor}).
     * Any service in this array owns a {@link Characteristic.StatusActive} characteristic.
     * The value of the {@link Characteristic.HomeKitCameraActive} is mirrored towards the {@link Characteristic.StatusActive} characteristic.
     * The array is initialized by the caller shortly after calling the constructor.
     */
    sensorServices = [];
    /**
     * Defines if recording is enabled for this recording management.
     */
    recordingActive = false;
    deserializing = false;
    constructor(options, delegate, eventTriggerOptions, services) {
        this.options = options;
        this.delegate = delegate;
        const recordingServices = services || this.constructService();
        this.recordingManagementService = recordingServices.recordingManagement;
        this.operatingModeService = recordingServices.operatingMode;
        this.dataStreamManagement = recordingServices.dataStreamManagement;
        this.eventTriggerOptions = 0;
        for (const option of eventTriggerOptions) {
            this.eventTriggerOptions |= option; // OR
        }
        this.supportedCameraRecordingConfiguration = this._supportedCameraRecordingConfiguration(options);
        this.supportedVideoRecordingConfiguration = this._supportedVideoRecordingConfiguration(options.video);
        this.supportedAudioRecordingConfiguration = this._supportedAudioStreamConfiguration(options.audio);
        this.setupServiceHandlers();
        hksvDebug('RecordingManagement created (eventTriggers=0x%s)', this.eventTriggerOptions.toString(16));
    }
    constructService() {
        const recordingManagement = new Service.CameraRecordingManagement('', '');
        recordingManagement.setCharacteristic(Characteristic.Active, false);
        recordingManagement.setCharacteristic(Characteristic.RecordingAudioActive, false);
        const operatingMode = new Service.CameraOperatingMode('', '');
        operatingMode.setCharacteristic(Characteristic.EventSnapshotsActive, true);
        operatingMode.setCharacteristic(Characteristic.HomeKitCameraActive, true);
        operatingMode.setCharacteristic(Characteristic.PeriodicSnapshotsActive, true);
        const dataStreamManagement = new DataStreamManagement();
        recordingManagement.addLinkedService(dataStreamManagement.getService());
        return {
            recordingManagement,
            operatingMode,
            dataStreamManagement,
        };
    }
    setupServiceHandlers() {
        // update the current configuration values to the current state.
        this.recordingManagementService.setCharacteristic(Characteristic.SupportedCameraRecordingConfiguration, this.supportedCameraRecordingConfiguration);
        this.recordingManagementService.setCharacteristic(Characteristic.SupportedVideoRecordingConfiguration, this.supportedVideoRecordingConfiguration);
        this.recordingManagementService.setCharacteristic(Characteristic.SupportedAudioRecordingConfiguration, this.supportedAudioRecordingConfiguration);
        this.recordingManagementService.getCharacteristic(Characteristic.SelectedCameraRecordingConfiguration)
            .onGet(this.handleSelectedCameraRecordingConfigurationRead.bind(this))
            .onSet(this.handleSelectedCameraRecordingConfigurationWrite.bind(this))
            .setProps({
            adminOnlyAccess: [Access.WRITE],
        });
        this.recordingManagementService.getCharacteristic(Characteristic.Active)
            .onSet((value) => {
            if (!!value === this.recordingActive) {
                return; // skip delegate call if state didn't change!
            }
            this.recordingActive = !!value;
            hksvDebug('Active onSet: recordingActive -> %s', this.recordingActive);
            this.delegate.updateRecordingActive(this.recordingActive);
        })
            .on(CharacteristicEventTypes.CHANGE, () => {
            if (!this.deserializing)
                this.stateChangeDelegate?.();
        })
            .setProps({
            adminOnlyAccess: [Access.WRITE],
        });
        this.recordingManagementService.getCharacteristic(Characteristic.RecordingAudioActive)
            .on(CharacteristicEventTypes.CHANGE, () => {
            if (!this.deserializing)
                this.stateChangeDelegate?.();
        });
        this.operatingModeService.getCharacteristic(Characteristic.HomeKitCameraActive)
            .on(CharacteristicEventTypes.CHANGE, (change) => {
            for (const service of this.sensorServices) {
                service.setCharacteristic(Characteristic.StatusActive, !!change.newValue);
            }
            if (!change.newValue && this.recordingStream) {
                this.recordingStream.close(HDSProtocolSpecificErrorReason.NOT_ALLOWED);
            }
            if (!this.deserializing)
                this.stateChangeDelegate?.();
        })
            .setProps({
            adminOnlyAccess: [Access.WRITE],
        });
        this.operatingModeService.getCharacteristic(Characteristic.EventSnapshotsActive)
            .on(CharacteristicEventTypes.CHANGE, () => {
            if (!this.deserializing)
                this.stateChangeDelegate?.();
        })
            .setProps({
            adminOnlyAccess: [Access.WRITE],
        });
        this.operatingModeService.getCharacteristic(Characteristic.PeriodicSnapshotsActive)
            .on(CharacteristicEventTypes.CHANGE, () => {
            if (!this.deserializing)
                this.stateChangeDelegate?.();
        })
            .setProps({
            adminOnlyAccess: [Access.WRITE],
        });
        this.dataStreamManagement
            .onRequestMessage(Protocols.DATA_SEND, Topics.OPEN, this.handleDataSendOpen.bind(this));
    }
    handleDataSendOpen(connection, id, message) {
        // for message fields see https://github.com/Supereg/secure-video-specification#41-start
        // the message is sent by the controller, so no field is known to have the expected type before it is checked
        const streamId = message.streamId;
        const type = message.type;
        const target = message.target;
        const reason = message.reason;
        if (typeof streamId !== 'number') {
            debug('[HDS %s] Received data send without a numeric streamId: %o. Rejecting...', connection.remoteAddress, streamId);
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                status: HDSProtocolSpecificErrorReason.UNEXPECTED_FAILURE,
            });
            return;
        }
        // only the recording data stream is ours; other types (e.g. the secure video "ipcamera.snapshot" relay) are
        // owned by other handlers registered on the same data stream, so leave them alone instead of rejecting
        if (type !== 'ipcamera.recording') {
            return;
        }
        if (target !== 'controller') {
            debug('[HDS %s] Received data send with unexpected target: %s. Rejecting...', connection.remoteAddress, target);
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                status: HDSProtocolSpecificErrorReason.UNEXPECTED_FAILURE,
            });
            return;
        }
        if (!this.recordingActive) {
            hksvDebug('[HDS %s] rejecting DATA_SEND OPEN: recordingActive=false', connection.remoteAddress);
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                status: HDSProtocolSpecificErrorReason.NOT_ALLOWED,
            });
            return;
        }
        if (!this.operatingModeService.getCharacteristic(Characteristic.HomeKitCameraActive).value) {
            hksvDebug('[HDS %s] rejecting DATA_SEND OPEN: HomeKitCameraActive=false', connection.remoteAddress);
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                status: HDSProtocolSpecificErrorReason.NOT_ALLOWED,
            });
            return;
        }
        if (this.recordingStream) {
            debug('[HDS %s] Rejecting DATA_SEND OPEN as another stream (%s) is already recording with streamId %d!', connection.remoteAddress, this.recordingStream.connection.remoteAddress, this.recordingStream.streamId);
            // there is already a recording stream running.
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                status: HDSProtocolSpecificErrorReason.BUSY,
            });
            return;
        }
        if (!this.selectedConfiguration) {
            hksvDebug('[HDS %s] rejecting DATA_SEND OPEN: no selectedConfiguration (homebridge#3928)', connection.remoteAddress);
            connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                status: HDSProtocolSpecificErrorReason.INVALID_CONFIGURATION,
            });
            return;
        }
        debug('[HDS %s] HDS DATA_SEND Open with reason \'%s\'.', connection.remoteAddress, reason);
        // eslint-disable-next-line ts/no-use-before-define
        this.recordingStream = new CameraRecordingStream(connection, this.delegate, id, streamId);
        this.recordingStream.on(CameraRecordingStreamEvents.CLOSED, () => {
            debug('[HDS %s] Removing active recording session from recording management!', connection.remoteAddress);
            this.recordingStream = undefined;
        });
        this.recordingStream.startStreaming();
    }
    handleSelectedCameraRecordingConfigurationRead() {
        if (!this.selectedConfiguration) {
            throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
        }
        return this.selectedConfiguration.base64;
    }
    handleSelectedCameraRecordingConfigurationWrite(value) {
        if (typeof value !== 'string') {
            throw new HapStatusError(HAPStatus.INVALID_VALUE_IN_REQUEST);
        }
        const configuration = this.parseSelectedConfiguration(value);
        const changed = this.selectedConfiguration?.base64 !== value;
        hksvDebug('SelectedRecordingConfiguration write: changed=%s hasStateChangeDelegate=%s base64Len=%d', changed, !!this.stateChangeDelegate, value.length);
        this.selectedConfiguration = {
            parsed: configuration,
            base64: value,
        };
        if (changed) {
            this.delegate.updateRecordingConfiguration(this.selectedConfiguration.parsed);
            // notify controller storage about updated values!
            this.stateChangeDelegate?.();
        }
    }
    parseSelectedConfiguration(value) {
        const decoded = tlv.decode(Buffer.from(value, 'base64'));
        const recording = tlv.decode(decoded[SelectedCameraRecordingConfigurationTypes.SELECTED_RECORDING_CONFIGURATION]);
        const video = tlv.decode(decoded[SelectedCameraRecordingConfigurationTypes.SELECTED_VIDEO_CONFIGURATION]);
        const audio = tlv.decode(decoded[SelectedCameraRecordingConfigurationTypes.SELECTED_AUDIO_CONFIGURATION]);
        const prebufferLength = recording[SupportedCameraRecordingConfigurationTypes.PREBUFFER_LENGTH].readInt32LE(0);
        let eventTriggerOptions = recording[SupportedCameraRecordingConfigurationTypes.EVENT_TRIGGER_OPTIONS].readInt32LE(0);
        const mediaContainerConfiguration = tlv.decode(recording[SupportedCameraRecordingConfigurationTypes.MEDIA_CONTAINER_CONFIGURATIONS]);
        const containerType = mediaContainerConfiguration[MediaContainerConfigurationTypes.MEDIA_CONTAINER_TYPE][0];
        const mediaContainerParameters = tlv.decode(mediaContainerConfiguration[MediaContainerConfigurationTypes.MEDIA_CONTAINER_PARAMETERS]);
        const fragmentLength = mediaContainerParameters[MediaContainerParameterTypes.FRAGMENT_LENGTH].readInt32LE(0);
        const videoCodec = video[VideoCodecConfigurationTypes.CODEC_TYPE][0];
        const videoParameters = tlv.decode(video[VideoCodecConfigurationTypes.CODEC_PARAMETERS]);
        const videoAttributes = tlv.decode(video[VideoCodecConfigurationTypes.ATTRIBUTES]);
        const profile = videoParameters[VideoCodecParametersTypes.PROFILE_ID][0];
        const level = videoParameters[VideoCodecParametersTypes.LEVEL][0];
        const videoBitrate = videoParameters[VideoCodecParametersTypes.BITRATE].readInt32LE(0);
        const iFrameInterval = videoParameters[VideoCodecParametersTypes.IFRAME_INTERVAL].readInt32LE(0);
        const width = videoAttributes[VideoAttributesTypes.IMAGE_WIDTH].readInt16LE(0);
        const height = videoAttributes[VideoAttributesTypes.IMAGE_HEIGHT].readInt16LE(0);
        const framerate = videoAttributes[VideoAttributesTypes.FRAME_RATE][0];
        const audioCodec = audio[AudioCodecConfigurationTypes.CODEC_TYPE][0];
        const audioParameters = tlv.decode(audio[AudioCodecConfigurationTypes.CODEC_PARAMETERS]);
        const audioChannels = audioParameters[AudioCodecParametersTypes.CHANNEL][0];
        const samplerate = audioParameters[AudioCodecParametersTypes.SAMPLE_RATE][0];
        const audioBitrateMode = audioParameters[AudioCodecParametersTypes.BIT_RATE][0];
        const audioBitrate = audioParameters[AudioCodecParametersTypes.MAX_AUDIO_BITRATE].readUInt32LE(0);
        const typedEventTriggers = [];
        let bit_index = 0;
        while (eventTriggerOptions > 0) {
            if (eventTriggerOptions & 0x01) { // if the lowest bit is set, add the next event trigger option
                typedEventTriggers.push(1 << bit_index);
            }
            eventTriggerOptions = eventTriggerOptions >> 1; // shift to right till we reach zero.
            bit_index += 1; // count our current bit index
        }
        return {
            prebufferLength,
            eventTriggerTypes: typedEventTriggers,
            mediaContainerConfiguration: {
                type: containerType,
                fragmentLength,
            },
            videoCodec: {
                type: videoCodec,
                parameters: {
                    profile,
                    level,
                    bitRate: videoBitrate,
                    iFrameInterval,
                },
                resolution: [width, height, framerate],
            },
            audioCodec: {
                audioChannels,
                type: audioCodec,
                samplerate,
                bitrateMode: audioBitrateMode,
                bitrate: audioBitrate,
            },
        };
    }
    _supportedCameraRecordingConfiguration(options) {
        const mediaContainers = Array.isArray(options.mediaContainerConfiguration)
            ? options.mediaContainerConfiguration
            : [options.mediaContainerConfiguration];
        const prebufferLength = Buffer.alloc(4);
        const eventTriggerOptions = Buffer.alloc(8);
        prebufferLength.writeInt32LE(options.prebufferLength, 0);
        eventTriggerOptions.writeInt32LE(this.eventTriggerOptions, 0);
        return tlv.encode(SupportedCameraRecordingConfigurationTypes.PREBUFFER_LENGTH, prebufferLength, SupportedCameraRecordingConfigurationTypes.EVENT_TRIGGER_OPTIONS, eventTriggerOptions, SupportedCameraRecordingConfigurationTypes.MEDIA_CONTAINER_CONFIGURATIONS, mediaContainers.map((config) => {
            const fragmentLength = Buffer.alloc(4);
            fragmentLength.writeInt32LE(config.fragmentLength, 0);
            return tlv.encode(MediaContainerConfigurationTypes.MEDIA_CONTAINER_TYPE, config.type, MediaContainerConfigurationTypes.MEDIA_CONTAINER_PARAMETERS, tlv.encode(MediaContainerParameterTypes.FRAGMENT_LENGTH, fragmentLength));
        })).toString('base64');
    }
    _supportedVideoRecordingConfiguration(videoOptions) {
        if (!videoOptions.parameters) {
            throw new Error('Video parameters cannot be undefined');
        }
        if (!videoOptions.resolutions) {
            throw new Error('Video resolutions cannot be undefined');
        }
        const codecParameters = tlv.encode(VideoCodecParametersTypes.PROFILE_ID, videoOptions.parameters.profiles, VideoCodecParametersTypes.LEVEL, videoOptions.parameters.levels);
        const videoStreamConfiguration = tlv.encode(VideoCodecConfigurationTypes.CODEC_TYPE, videoOptions.type, VideoCodecConfigurationTypes.CODEC_PARAMETERS, codecParameters, VideoCodecConfigurationTypes.ATTRIBUTES, videoOptions.resolutions.map((resolution) => {
            if (resolution.length !== 3) {
                throw new Error('Unexpected video resolution');
            }
            const width = Buffer.alloc(2);
            const height = Buffer.alloc(2);
            const frameRate = Buffer.alloc(1);
            width.writeUInt16LE(resolution[0], 0);
            height.writeUInt16LE(resolution[1], 0);
            frameRate.writeUInt8(resolution[2], 0);
            return tlv.encode(VideoAttributesTypes.IMAGE_WIDTH, width, VideoAttributesTypes.IMAGE_HEIGHT, height, VideoAttributesTypes.FRAME_RATE, frameRate);
        }));
        return tlv.encode(SupportedVideoRecordingConfigurationTypes.VIDEO_CODEC_CONFIGURATION, videoStreamConfiguration).toString('base64');
    }
    _supportedAudioStreamConfiguration(audioOptions) {
        const audioCodecs = Array.isArray(audioOptions.codecs)
            ? audioOptions.codecs
            : [audioOptions.codecs];
        if (audioCodecs.length === 0) {
            throw new Error('CameraRecordingOptions.audio: At least one audio codec configuration must be specified!');
        }
        const codecConfigurations = audioCodecs.map((codec) => {
            const providedSamplerates = Array.isArray(codec.samplerate)
                ? codec.samplerate
                : [codec.samplerate];
            if (providedSamplerates.length === 0) {
                throw new Error('CameraRecordingOptions.audio.codecs: Audio samplerate cannot be empty!');
            }
            const audioParameters = tlv.encode(AudioCodecParametersTypes.CHANNEL, Math.max(1, codec.audioChannels || 1), AudioCodecParametersTypes.BIT_RATE, codec.bitrateMode || AudioBitrate.VARIABLE, AudioCodecParametersTypes.SAMPLE_RATE, providedSamplerates);
            return tlv.encode(AudioCodecConfigurationTypes.CODEC_TYPE, codec.type, AudioCodecConfigurationTypes.CODEC_PARAMETERS, audioParameters);
        });
        return tlv.encode(SupportedAudioRecordingConfigurationTypes.AUDIO_CODEC_CONFIGURATION, codecConfigurations).toString('base64');
    }
    computeConfigurationHash(algorithm = 'sha256') {
        const configurationHash = crypto.createHash(algorithm);
        configurationHash.update(this.supportedCameraRecordingConfiguration);
        configurationHash.update(this.supportedVideoRecordingConfiguration);
        configurationHash.update(this.supportedAudioRecordingConfiguration);
        return configurationHash.digest().toString('hex');
    }
    /**
     * @private
     */
    serialize() {
        return {
            configurationHash: {
                algorithm: 'sha256',
                hash: this.computeConfigurationHash('sha256'),
            },
            selectedConfiguration: this.selectedConfiguration?.base64,
            recordingActive: this.recordingActive,
            recordingAudioActive: !!this.recordingManagementService.getCharacteristic(Characteristic.RecordingAudioActive).value,
            eventSnapshotsActive: !!this.operatingModeService.getCharacteristic(Characteristic.EventSnapshotsActive).value,
            homeKitCameraActive: !!this.operatingModeService.getCharacteristic(Characteristic.HomeKitCameraActive).value,
            periodicSnapshotsActive: !!this.operatingModeService.getCharacteristic(Characteristic.PeriodicSnapshotsActive).value,
        };
    }
    /**
     * @private
     */
    deserialize(serialized) {
        let changedState = false;
        // we only restore the `selectedConfiguration` if our supported configuration hasn't changed.
        const currentConfigurationHash = this.computeConfigurationHash(serialized.configurationHash.algorithm);
        hksvDebug('deserialize: hasSavedSelectedConfig=%s savedHash=%s currentHash=%s hashMatch=%s recordingActive=%s', !!serialized.selectedConfiguration, serialized.configurationHash?.hash?.slice(0, 12), currentConfigurationHash.slice(0, 12), currentConfigurationHash === serialized.configurationHash?.hash, serialized.recordingActive);
        if (serialized.selectedConfiguration) {
            if (currentConfigurationHash === serialized.configurationHash.hash) {
                this.selectedConfiguration = {
                    base64: serialized.selectedConfiguration,
                    parsed: this.parseSelectedConfiguration(serialized.selectedConfiguration),
                };
            }
            else {
                hksvDebug('deserialize: discarding saved selectedConfiguration — supportedConfiguration hash changed since last run');
                changedState = true;
            }
        }
        this.deserializing = true;
        try {
            this.recordingActive = serialized.recordingActive;
            this.recordingManagementService.updateCharacteristic(Characteristic.Active, serialized.recordingActive);
            this.recordingManagementService.updateCharacteristic(Characteristic.RecordingAudioActive, serialized.recordingAudioActive);
            this.operatingModeService.updateCharacteristic(Characteristic.EventSnapshotsActive, serialized.eventSnapshotsActive);
            this.operatingModeService.updateCharacteristic(Characteristic.PeriodicSnapshotsActive, serialized.periodicSnapshotsActive);
            this.operatingModeService.updateCharacteristic(Characteristic.HomeKitCameraActive, serialized.homeKitCameraActive);
            for (const service of this.sensorServices) {
                service.setCharacteristic(Characteristic.StatusActive, serialized.homeKitCameraActive);
            }
        }
        finally {
            this.deserializing = false;
        }
        try {
            if (this.selectedConfiguration) {
                hksvDebug('deserialize: replaying updateRecordingConfiguration to delegate');
                this.delegate.updateRecordingConfiguration(this.selectedConfiguration.parsed);
            }
            else {
                hksvDebug('deserialize: no selectedConfiguration to restore');
            }
            if (serialized.recordingActive) {
                this.delegate.updateRecordingActive(serialized.recordingActive);
            }
        }
        catch (error) {
            console.error(`Failed to properly initialize CameraRecordingDelegate from persistent storage: ${errorStack(error) ?? errorMessage(error)}`);
        }
        if (changedState) {
            this.stateChangeDelegate?.();
        }
    }
    /**
     * @private
     */
    setupStateChangeDelegate(delegate) {
        this.stateChangeDelegate = delegate;
    }
    destroy() {
        this.dataStreamManagement.destroy();
    }
    handleFactoryReset() {
        hksvDebug('handleFactoryReset: clearing selectedConfiguration and resetting recording state');
        this.selectedConfiguration = undefined;
        this.recordingActive = false; // updateCharacteristic below does not run the set handler which keeps this in step
        this.recordingManagementService.updateCharacteristic(Characteristic.Active, false);
        this.recordingManagementService.updateCharacteristic(Characteristic.RecordingAudioActive, false);
        this.operatingModeService.updateCharacteristic(Characteristic.EventSnapshotsActive, true);
        this.operatingModeService.updateCharacteristic(Characteristic.PeriodicSnapshotsActive, true);
        this.operatingModeService.updateCharacteristic(Characteristic.HomeKitCameraActive, true);
        for (const service of this.sensorServices) {
            service.setCharacteristic(Characteristic.StatusActive, true);
        }
        try {
            // notifying the delegate about the updated state
            this.delegate.updateRecordingActive(false);
            this.delegate.updateRecordingConfiguration(undefined);
        }
        catch (error) {
            console.error(`CameraRecordingDelegate failed to update state after handleFactoryReset: ${errorStack(error) ?? errorMessage(error)}`);
        }
    }
}
/**
 * @group Camera
 */
var CameraRecordingStreamEvents;
(function (CameraRecordingStreamEvents) {
    /**
     * This event is fired when the recording stream is closed.
     * Either due to a normal exit (e.g. the HomeKit Controller acknowledging the stream)
     * or due to an erroneous exit (e.g. HDS connection getting closed).
     */
    CameraRecordingStreamEvents["CLOSED"] = "closed";
})(CameraRecordingStreamEvents || (CameraRecordingStreamEvents = {}));
/**
 * A `CameraRecordingStream` represents an ongoing stream request for a HomeKit Secure Video recording.
 * A single camera can only support one ongoing recording at a time.
 *
 * @group Camera
 */
class CameraRecordingStream extends EventEmitter {
    connection;
    delegate;
    hdsRequestId;
    streamId;
    abortController;
    closed = false;
    eventHandler = {
        [Topics.CLOSE]: this.handleDataSendClose.bind(this),
        [Topics.ACK]: this.handleDataSendAck.bind(this),
    };
    requestHandler = undefined;
    closeListener;
    generator;
    /**
     * This timeout is used to detect non-returning generators.
     * When we signal the delegate that it is being closed its generator must return within 10s.
     */
    generatorTimeout;
    /**
     * This timer is used to check if the stream is properly closed when we expect it to do so.
     * When we expect a close signal from the remote, we wait 12s for it. Otherwise, we abort and close it ourselves.
     * This ensures memory is freed, and that we recover fast from erroneous states.
     */
    closingTimeout;
    constructor(connection, delegate, requestId, streamId) {
        super();
        this.connection = connection;
        this.delegate = delegate;
        this.hdsRequestId = requestId;
        this.streamId = streamId;
        this.connection.on(DataStreamConnectionEvent.CLOSED, this.closeListener = this.handleDataStreamConnectionClosed.bind(this));
        this.connection.addProtocolHandler(Protocols.DATA_SEND, this);
    }
    startStreaming() {
        // noinspection JSIgnoredPromiseFromCall
        this._startStreaming();
    }
    async _startStreaming() {
        // 256 KiB (1KiB to 900 KiB)
        const maxChunk = 0x40000;
        // The first buffer which we receive from the generator is always the `mediaInitialization` packet (mp4 `moov` box).
        let initialization = true;
        let dataSequenceNumber = 1;
        // tracks if the last received RecordingPacket was yielded with `isLast=true`.
        let lastFragmentWasMarkedLast = false;
        try {
            // Inside the try: nobody waits for this method, so an error thrown here (e.g. the connection is
            // closing already) would be an unhandled rejection, and the stream would be left marked as recording.
            debug('[HDS %s] Sending DATA_SEND OPEN response for streamId %d', this.connection.remoteAddress, this.streamId);
            this.connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, this.hdsRequestId, HDSStatus.SUCCESS, {
                status: HDSStatus.SUCCESS,
            });
            this.abortController = new AbortController();
            this.generator = this.delegate.handleRecordingStreamRequest(this.streamId, this.abortController.signal);
            for await (const packet of this.generator) {
                if (this.closed) {
                    debug('[HDS %s] Delegate yielded fragment after stream %d was already closed.', this.connection.remoteAddress, this.streamId);
                    break;
                }
                const fragment = packet.data;
                if (fragment.length === 0 && !packet.isLast) {
                    continue; // nothing to send, and no sequence number is used up
                }
                let offset = 0;
                let dataChunkSequenceNumber = 1;
                // at least once: a last packet without data still has to tell the controller that the stream has ended
                do {
                    if (this.closed) {
                        break;
                    }
                    const data = fragment.subarray(offset, offset + maxChunk);
                    offset += data.length;
                    // see https://github.com/Supereg/secure-video-specification#42-binary-data
                    const event = {
                        streamId: this.streamId,
                        packets: [
                            {
                                data,
                                metadata: {
                                    dataType: initialization ? PacketDataType.MEDIA_INITIALIZATION : PacketDataType.MEDIA_FRAGMENT,
                                    dataSequenceNumber,
                                    dataChunkSequenceNumber,
                                    isLastDataChunk: offset >= fragment.length,
                                    dataTotalSize: dataChunkSequenceNumber === 1
                                        ? fragment.length
                                        : undefined,
                                },
                            },
                        ],
                        endOfStream: offset >= fragment.length
                            ? Boolean(packet.isLast).valueOf()
                            : undefined,
                    };
                    debug('[HDS %s] Sending DATA_SEND DATA for stream %d with metadata: %o and length %d; EoS: %s', this.connection.remoteAddress, this.streamId, event.packets[0].metadata, data.length, event.endOfStream);
                    this.connection.sendEvent(Protocols.DATA_SEND, Topics.DATA, event);
                    dataChunkSequenceNumber++;
                    initialization = false;
                } while (offset < fragment.length);
                lastFragmentWasMarkedLast = packet.isLast;
                if (packet.isLast) {
                    break;
                }
                dataSequenceNumber++;
            }
            if (!lastFragmentWasMarkedLast && !this.closed) {
                // Delegate violates the contract. Exited normally on a non-closed stream without properly setting `isLast`.
                console.warn(`[HDS ${this.connection.remoteAddress}] Delegate finished streaming for ${this.streamId} without setting RecordingPacket.isLast. `
                    + 'Can\'t notify Controller about endOfStream!');
            }
        }
        catch (error) {
            if (this.closed) {
                console.warn(`[HDS ${this.connection.remoteAddress}] Encountered unexpected error on already closed recording stream ${this.streamId}: ${errorStack(error) ?? errorMessage(error)}`);
            }
            else {
                let closeReason = HDSProtocolSpecificErrorReason.UNEXPECTED_FAILURE;
                if (error instanceof HDSProtocolError) {
                    closeReason = error.reason;
                    debug('[HDS %s] Delegate signaled to close the recording stream %d.', this.connection.remoteAddress, this.streamId);
                }
                else if (error instanceof HDSConnectionError && error.type === HDSConnectionErrorType.CLOSED_SOCKET) {
                    // we are probably on a shutdown or just late. Connection is dead. End the stream!
                    debug('[HDS %s] Exited recording stream due to closed HDS socket: stream id %d.', this.connection.remoteAddress, this.streamId);
                    return; // execute finally and then exit (we want to skip the `sendEvent` below)
                }
                else {
                    console.error(`[HDS ${this.connection.remoteAddress}] Encountered unexpected error for recording stream ${this.streamId}: ${errorStack(error) ?? errorMessage(error)}`);
                }
                // call close to go through standard close routine!
                this.close(closeReason);
            }
            return;
        }
        finally {
            this.abortController = undefined;
            this.generator = undefined;
            if (this.generatorTimeout) {
                clearTimeout(this.generatorTimeout);
            }
            if (!this.closed) {
                // e.g. when returning with `endOfStream` we rely on the HomeHub to send an ACK event to close the recording.
                // With this timer we ensure that the HomeHub has the chance to close the stream gracefully but at the same time
                // ensure that if something fails the recording stream is freed nonetheless.
                this.kickOffCloseTimeout();
            }
        }
        debug('[HDS %s] Finished DATA_SEND transmission for stream %d!', this.connection.remoteAddress, this.streamId);
    }
    handleDataSendAck(message) {
        const streamId = message.streamId;
        const endOfStream = message.endOfStream;
        if (streamId !== this.streamId) {
            return; // an acknowledgment for another stream, like handleDataSendClose checks
        }
        // The HomeKit Controller will send a DATA_SEND ACK if we set the `endOfStream` flag in the last packet
        // of our DATA_SEND DATA packet.
        // In my testing the session is then considered complete and the HomeKit controller will close the HDS Connection after 5 seconds.
        debug('[HDS %s] Received DATA_SEND ACK packet for streamId %s. Acknowledged %s.', this.connection.remoteAddress, streamId, endOfStream);
        this.handleClosed(() => this.delegate.acknowledgeStream?.(this.streamId));
    }
    handleDataSendClose(message) {
        // see https://github.com/Supereg/secure-video-specification#43-close
        const streamId = message.streamId;
        // a reason which is not a number is handled like a missing one
        const reason = typeof message.reason === 'number'
            ? message.reason
            : undefined;
        if (streamId !== this.streamId) {
            return;
        }
        debug('[HDS %s] Received DATA_SEND CLOSE for streamId %d with reason %s', this.connection.remoteAddress, streamId, reason !== undefined
            ? HDSProtocolSpecificErrorReason[reason]
            : reason);
        this.handleClosed(() => this.delegate.closeRecordingStream(streamId, reason));
    }
    handleDataStreamConnectionClosed() {
        debug('[HDS %s] The HDS connection of the stream %d closed.', this.connection.remoteAddress, this.streamId);
        this.handleClosed(() => this.delegate.closeRecordingStream(this.streamId, undefined));
    }
    handleClosed(closure) {
        if (this.closed) {
            return;
        }
        this.closed = true;
        // Signal the delegate's generator to stop immediately. This allows delegates with abortable async operations (e.g. pacing delays) to interrupt them and
        // return without yielding to a closed stream.
        this.abortController?.abort();
        if (this.closingTimeout) {
            clearTimeout(this.closingTimeout);
            this.closingTimeout = undefined;
        }
        this.connection.removeProtocolHandler(Protocols.DATA_SEND, this);
        this.connection.removeListener(DataStreamConnectionEvent.CLOSED, this.closeListener);
        if (this.generator) {
            // Signal the generator to terminate via the async generator protocol. The return is queued and takes effect
            // after the generator's current await completes. Combined with the AbortSignal above, this ensures the
            // generator terminates promptly even if the delegate doesn't check the signal. We catch rejections
            // to prevent unhandled promise warnings if the generator's cleanup throws.
            void this.generator.return(undefined).catch((error) => debug('[HDS %s] Error while closing recording generator for stream %d: %s', this.connection.remoteAddress, this.streamId, error.stack ?? String(error)));
            // when this variable is defined, the generator hasn't returned yet.
            // we start a timeout to uncover potential programming mistakes where we await forever and can't free resources.
            this.generatorTimeout = setTimeout(() => {
                console.error('[HDS %s] Recording download stream %d is still awaiting generator although stream was closed 10s ago! '
                    + 'This is a programming mistake by the camera implementation which prevents freeing up resources.', this.connection.remoteAddress, this.streamId);
            }, 10000);
            this.generatorTimeout.unref(); // only reports a mistake, so it must not keep the process alive
        }
        try {
            closure();
        }
        catch (error) {
            console.error(`[HDS ${this.connection.remoteAddress}] CameraRecordingDelegate failed to handle closing the stream ${this.streamId}: ${errorStack(error) ?? errorMessage(error)}`);
        }
        this.emit(CameraRecordingStreamEvents.CLOSED);
    }
    /**
     * This method can be used to close a recording session from the outside.
     * @param reason - The reason to close the stream with.
     */
    close(reason) {
        if (this.closed) {
            return;
        }
        debug('[HDS %s] Recording stream %d was closed manually with reason %s.', this.connection.remoteAddress, this.streamId, reason ? HDSProtocolSpecificErrorReason[reason] : 'CLOSED');
        // the `isConsideredClosed` check just ensures that we won't ever throw here and that `handledClosed` is always executed.
        if (!this.connection.isConsideredClosed()) {
            this.connection.sendEvent(Protocols.DATA_SEND, Topics.CLOSE, {
                streamId: this.streamId,
                reason,
            });
        }
        this.handleClosed(() => this.delegate.closeRecordingStream(this.streamId, reason));
    }
    kickOffCloseTimeout() {
        if (this.closingTimeout) {
            clearTimeout(this.closingTimeout);
        }
        this.closingTimeout = setTimeout(() => {
            if (this.closed) {
                return;
            }
            debug('[HDS %s] Recording stream %d took longer than expected to fully close. Force closing now!', this.connection.remoteAddress, this.streamId);
            this.close(HDSProtocolSpecificErrorReason.CANCELLED);
        }, 30000);
        this.closingTimeout.unref();
    }
}
//# sourceMappingURL=RecordingManagement.js.map