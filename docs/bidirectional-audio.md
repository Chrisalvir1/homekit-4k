# Bidirectional audio (talkback)

HomeKit talkback is separate from the camera microphone stream. The microphone service carries camera-to-Home audio; the Speaker service and reverse media path carry iPhone-to-camera audio.

Before building an accessory's HAP service graph, HomeKit 4K explicitly calls `probeStream({ video: false, audio: false, microphone: true }, true)` on the selected source. It enables talkback only when Camera.UI reports `backchannelAudioCodec` and `backchannelDisabled` is not true. It does not infer a speaker from the camera model, its incoming audio codec, or a generic audio capability. With no verified backchannel declaration, the HomeKit Speaker service is omitted.

For classic H.264, the HAP audio options advertise `twoWayAudio` only for an eligible source. During a live session, the plugin requests the RTSP backchannel, authenticates and decrypts microphone RTP with the controller-provided SRTP key, validates the negotiated payload type and forwards the clear RTP packet to Camera.UI's `RtpSession.sendAudioPacket()`. Camera.UI decodes the negotiated HomeKit codec and encodes it to the codec advertised by the camera's RTSP send-only track.

For HEVC/HKSV3, the Secure Video controller adds its Speaker service only for an eligible source. The WebRTC audio transceiver becomes bidirectional, HomeKit receive SFrame keys are retained for the session, and incoming SFrame audio is authenticated/decrypted before its Opus RTP packet is passed to Camera.UI's RTSP backchannel. HEVC video and the HKSV recording delegates are not changed by this path.

All SRTP/SFrame keys are session-scoped and cleared on cleanup. Invalid and replayed SRTP packets are rejected before forwarding. Camera.UI owns camera-side codec conversion; HomeKit 4K does not add manufacturer-specific commands or transcode video for talkback.

## Validation status

- Automated: HAP Speaker service gating, H.264 SRTP authentication/decryption and forwarding to a mocked Camera.UI RTP session, HEVC WebRTC `sendrecv` offer gating, and existing SFrame/SRTP tests.
- Not yet validated: a real Camera.UI camera with a verified RTSP send-only track, actual Home app microphone audio, speaker playback from the camera, long-duration talkback, or coexistence with a real HKSV3 session.
- If Camera.UI exposes no `backchannelAudioCodec`, disables backchannel, or the opened RTSP source has no send-only track, talkback remains unavailable and the plugin does not show a misleading Speaker control.
- Camera.UI server 2.3.0 currently preloads microphone metadata during `probeStream` regardless of the supplied probe flags. HomeKit 4K still requests `microphone: true` explicitly so the intent is clear and versions that honor the option can populate the capability; the result is then checked on the host-owned source object.
- HAP-NodeJS restores serialized camera services and updates the service map when the controller configuration changes. Adding a verified Speaker service is advertised as a configuration update; resetting the pairing is not the intended migration path. The controller is rebuilt when the plugin worker reloads, so existing pairings need the updated plugin bundle/worker before Home can receive that update.
