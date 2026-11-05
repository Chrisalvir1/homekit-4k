// HomeKit 4K Secure Video extension for HAP-NodeJS 2.3.0.
// Sourced from seydx/HAP-NodeJS secure-video commit f844d293d62d843d7c7d5e9363bb606fd841ee00; only definitions absent from upstream 2.3.0 are retained.
import { Access, Characteristic, Formats, Perms } from "../Characteristic.js";
/**
 * Characteristic "Buffer Activity Command"
 * @since iOS 27
 */
export class BufferActivityCommand extends Characteristic {
    static UUID = "00008017-0000-1000-8000-0026BB765291";
    constructor() {
        super("Buffer Activity Command", BufferActivityCommand.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.BufferActivityCommand = BufferActivityCommand;
/**
 * Characteristic "Buffer Event Command"
 * @since iOS 27
 */
export class BufferEventCommand extends Characteristic {
    static UUID = "00008014-0000-1000-8000-0026BB765291";
    constructor() {
        super("Buffer Event Command", BufferEventCommand.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.BufferEventCommand = BufferEventCommand;
/**
 * Characteristic "Buffer Event Sequence Number"
 * @since iOS 27
 */
export class BufferEventSequenceNumber extends Characteristic {
    static UUID = "00008015-0000-1000-8000-0026BB765291";
    constructor() {
        super("Buffer Event Sequence Number", BufferEventSequenceNumber.UUID, {
            format: Formats.UINT32,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.BufferEventSequenceNumber = BufferEventSequenceNumber;
/**
 * Characteristic "Buffer Upload Command"
 * @since iOS 27
 */
export class BufferUploadCommand extends Characteristic {
    static UUID = "00008013-0000-1000-8000-0026BB765291";
    constructor() {
        super("Buffer Upload Command", BufferUploadCommand.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.BufferUploadCommand = BufferUploadCommand;
/**
 * Characteristic "Camera Capabilities"
 * @since iOS 27
 */
export class CameraCapabilitiesConfiguration extends Characteristic {
    static UUID = "00008011-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Capabilities", CameraCapabilitiesConfiguration.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraCapabilitiesConfiguration = CameraCapabilitiesConfiguration;
/**
 * Characteristic "Camera Client Certificate"
 * @since iOS 27
 */
export class CameraClientCertificate extends Characteristic {
    static UUID = "00008082-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Client Certificate", CameraClientCertificate.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.TIMED_WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraClientCertificate = CameraClientCertificate;
/**
 * Characteristic "Camera Client Certificate Status"
 * @since iOS 27
 */
export class CameraClientCertificateStatus extends Characteristic {
    static UUID = "00008083-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Client Certificate Status", CameraClientCertificateStatus.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraClientCertificateStatus = CameraClientCertificateStatus;
/**
 * Characteristic "Camera Client CSR"
 * @since iOS 27
 */
export class CameraClientCSR extends Characteristic {
    static UUID = "00008081-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Client CSR", CameraClientCSR.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraClientCSR = CameraClientCSR;
/**
 * Characteristic "Camera Key"
 * @since iOS 27
 */
export class CameraKey extends Characteristic {
    static UUID = "00008051-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Key", CameraKey.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_WRITE, Perms.TIMED_WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraKey = CameraKey;
/**
 * Characteristic "Camera Key ID"
 * @since iOS 27
 */
export class CameraKeyID extends Characteristic {
    static UUID = "00008052-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Key ID", CameraKeyID.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraKeyID = CameraKeyID;
/**
 * Characteristic "Camera Recording Publishing Point"
 * @since iOS 27
 */
export class CameraRecordingPublishingPoint extends Characteristic {
    static UUID = "00008016-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Recording Publishing Point", CameraRecordingPublishingPoint.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraRecordingPublishingPoint = CameraRecordingPublishingPoint;
/**
 * Characteristic "Camera Zones"
 * @since iOS 27
 */
export class CameraZones extends Characteristic {
    static UUID = "00008022-0000-1000-8000-0026BB765291";
    constructor() {
        super("Camera Zones", CameraZones.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.CameraZones = CameraZones;
/**
 * Characteristic "Contributing Sensors"
 * @since iOS 27
 */
export class ContributingSensors extends Characteristic {
    static UUID = "00008086-0000-1000-8000-0026BB765291";
    constructor() {
        super("Contributing Sensors", ContributingSensors.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.ContributingSensors = ContributingSensors;
/**
 * Characteristic "Motion Enabled"
 * @since iOS 27
 */
export class MotionEnabled extends Characteristic {
    static UUID = "00008087-0000-1000-8000-0026BB765291";
    constructor() {
        super("Motion Enabled", MotionEnabled.UUID, {
            format: Formats.BOOL,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.TIMED_WRITE],
            adminOnlyAccess: [Access.WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.MotionEnabled = MotionEnabled;
/**
 * Characteristic "RTP Streaming Control"
 * @since iOS 27
 */
export class RTPStreamingControl extends Characteristic {
    static UUID = "00008045-0000-1000-8000-0026BB765291";
    constructor() {
        super("RTP Streaming Control", RTPStreamingControl.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.RTPStreamingControl = RTPStreamingControl;
/**
 * Characteristic "Sensor UUID"
 * @since iOS 27
 */
export class SensorUUID extends Characteristic {
    static UUID = "0000805B-0000-1000-8000-0026BB765291";
    constructor() {
        super("Sensor UUID", SensorUUID.UUID, {
            format: Formats.DATA,
            perms: [Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.SensorUUID = SensorUUID;
/**
 * Characteristic "Streaming Enabled"
 * @since iOS 27
 */
export class StreamingEnabled extends Characteristic {
    static UUID = "00008041-0000-1000-8000-0026BB765291";
    constructor() {
        super("Streaming Enabled", StreamingEnabled.UUID, {
            format: Formats.BOOL,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.TIMED_WRITE],
            adminOnlyAccess: [Access.WRITE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.StreamingEnabled = StreamingEnabled;
/**
 * Characteristic "Supported Audio Stream Tiers"
 * @since iOS 27
 */
export class SupportedAudioStreamTiers extends Characteristic {
    static UUID = "00008044-0000-1000-8000-0026BB765291";
    constructor() {
        super("Supported Audio Stream Tiers", SupportedAudioStreamTiers.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.SupportedAudioStreamTiers = SupportedAudioStreamTiers;
/**
 * Characteristic "Supported Video Stream Tiers"
 * @since iOS 27
 */
export class SupportedVideoStreamTiers extends Characteristic {
    static UUID = "00008043-0000-1000-8000-0026BB765291";
    constructor() {
        super("Supported Video Stream Tiers", SupportedVideoStreamTiers.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.SupportedVideoStreamTiers = SupportedVideoStreamTiers;
/**
 * Characteristic "WebRTC Number Of Active Sessions"
 * @since iOS 27
 */
export class WebRTCNumberOfActiveSessions extends Characteristic {
    static UUID = "00008057-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Number Of Active Sessions", WebRTCNumberOfActiveSessions.UUID, {
            format: Formats.UINT8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
            minValue: 0,
            maxValue: 255,
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCNumberOfActiveSessions = WebRTCNumberOfActiveSessions;
/**
 * Characteristic "WebRTC Provide Answer"
 * @since iOS 27
 */
export class WebRTCProvideAnswer extends Characteristic {
    static UUID = "00008054-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Provide Answer", WebRTCProvideAnswer.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCProvideAnswer = WebRTCProvideAnswer;
/**
 * Characteristic "WebRTC Reoffer"
 * @since iOS 27
 */
export class WebRTCReoffer extends Characteristic {
    static UUID = "00008058-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Reoffer", WebRTCReoffer.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCReoffer = WebRTCReoffer;
/**
 * Characteristic "WebRTC Solicit Offer"
 * @since iOS 27
 */
export class WebRTCSolicitOffer extends Characteristic {
    static UUID = "00008053-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Solicit Offer", WebRTCSolicitOffer.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCSolicitOffer = WebRTCSolicitOffer;
/**
 * Characteristic "WebRTC Streaming Control"
 * @since iOS 27
 */
export class WebRTCStreamingControl extends Characteristic {
    static UUID = "00008056-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Streaming Control", WebRTCStreamingControl.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCStreamingControl = WebRTCStreamingControl;
/**
 * Characteristic "WebRTC Supported Audio Stream Tiers"
 * @since iOS 27
 */
export class WebRTCSupportedAudioStreamTiers extends Characteristic {
    static UUID = "0000805A-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Supported Audio Stream Tiers", WebRTCSupportedAudioStreamTiers.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCSupportedAudioStreamTiers = WebRTCSupportedAudioStreamTiers;
/**
 * Characteristic "WebRTC Supported Video Stream Tiers"
 * @since iOS 27
 */
export class WebRTCSupportedVideoStreamTiers extends Characteristic {
    static UUID = "00008059-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Supported Video Stream Tiers", WebRTCSupportedVideoStreamTiers.UUID, {
            format: Formats.TLV8,
            perms: [Perms.NOTIFY, Perms.PAIRED_READ],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCSupportedVideoStreamTiers = WebRTCSupportedVideoStreamTiers;
/**
 * Characteristic "WebRTC Update Session"
 * @since iOS 27
 */
export class WebRTCUpdateSession extends Characteristic {
    static UUID = "0000805C-0000-1000-8000-0026BB765291";
    constructor() {
        super("WebRTC Update Session", WebRTCUpdateSession.UUID, {
            format: Formats.TLV8,
            perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.WRITE_RESPONSE],
        });
        this.value = this.getDefaultValue();
    }
}
Characteristic.WebRTCUpdateSession = WebRTCUpdateSession;
//# sourceMappingURL=SecureVideoCharacteristicDefinitions.js.map