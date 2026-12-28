import type { KeyObject } from 'node:crypto';
import type { MacAddress } from '../../types.js';
import type { CameraRecordingPublishingPointPayload } from '../camera/capabilities/cameraBuffer.js';
import type { CameraKeyPayload } from '../camera/capabilities/provisioning.js';
import { Buffer } from 'node:buffer';
/**
 * One camera's recording provisioning package. Every part is optional, because a hub provisions in steps and clears at any moment.
 */
export interface RecordingProvisioningEntry {
    /**
     * The client certificate a hub issued, the CA it was issued under and the private key it certifies, all three or none, each certificate in DER format.
     */
    credential?: {
        ca: Buffer;
        certificate: Buffer;
        privateKey: KeyObject;
    };
    /**
     * The Camera Key a hub wrote and its key number.
     */
    cameraKey?: CameraKeyPayload;
    /**
     * The publishing point clips are uploaded to, as a hub wrote it.
     */
    publishingPoint?: CameraRecordingPublishingPointPayload;
    /**
     * The camera event queue's high-water mark.
     */
    sequenceMark?: bigint;
    /**
     * The last clip number used.
     */
    clipMark?: bigint;
}
/**
 * The record of each camera's recording provisioning package: the hub-issued credential, the Camera Key, the publishing point, and the high-water marks of
 * the event sequence counter and the clip number. Losing the hub-issued identity keeps recording dark until the Home app provisions again, which is why
 * it is saved as soon as it changes, never postponed, and it outlives any controller. It is removed only with its accessory's data or its own entry, and
 * cleared to its marks at an unpairing, when its camera leaves its bridge and when its camera starts without the camera capabilities block: its
 * credentials and its Camera Key go and its marks stay.
 *
 * Each write changes the store's memory at once and is saved in the background, off the thread that sends video. Each answers the store's promise for
 * it, which settles once the disk holds the write's state, rejects where that write failed, and is marked handled: a hub's write of the credential, the
 * Camera Key or the publishing point is answered, and a clip number used, only once it is on disk, while a clear and a sequence mark save with nothing
 * waiting on them, the store warning of a failed write itself.
 *
 * One file per publishing username, as `AccessoryInfo` keys its record, holds every camera's entry by accessory UUID, because bridged cameras share their
 * bridge's username. A write that would leave the file as it is saves nothing and answers the record's pending settlement, because a hub repeats an
 * empty clear about every half minute on a camera whose recording is off. Stored data never makes a read throw: a part that does not read is left out.
 */
export declare class RecordingProvisioning {
    /**
     * The storage key of a username's record, like "RecordingProvisioning.CC223DE3CEF3.json".
     * @param username - The publishing username.
     * @returns The key.
     */
    static persistKey(username: MacAddress): string;
    /**
     * Reads a camera's stored entry, each part on its own.
     * @param username - The publishing username.
     * @param accessoryUUID - The camera's accessory UUID.
     * @param unreadable - Told the name of each part the entry holds and leaves out, since it does not read, and never its values.
     * @returns The entry's readable parts, or `undefined` when none reads.
     */
    static load(username: MacAddress, accessoryUUID: string, unreadable?: (part: keyof RecordingProvisioningEntry) => void): RecordingProvisioningEntry | undefined;
    /**
     * Replaces a camera's stored entry and saves it at once, in the background. An entry with no part removes the camera's entry as {@link removeEntry}
     * does.
     * @param username - The publishing username.
     * @param accessoryUUID - The camera's accessory UUID.
     * @param entry - The whole entry.
     * @returns The store's promise for the save.
     */
    static save(username: MacAddress, accessoryUUID: string, entry: RecordingProvisioningEntry): Promise<void>;
    /**
     * Saves a camera's high-water marks into its stored entry as it stands and at once, in the background, every other part left as stored and none of
     * them read. A mark that moves outside a hub's write never writes back a part the record does not hold. A mark not given leaves the stored one as it
     * is, and a write that would leave the record as it is saves nothing.
     * @param username - The publishing username.
     * @param accessoryUUID - The camera's accessory UUID.
     * @param marks - The sequence mark and the clip mark.
     * @returns The store's promise for the save.
     */
    static saveMarks(username: MacAddress, accessoryUUID: string, marks: Pick<RecordingProvisioningEntry, 'clipMark' | 'sequenceMark'>): Promise<void>;
    /**
     * Removes a camera's stored entry, and the username's file once it holds no entry, in the background.
     * @param username - The publishing username.
     * @param accessoryUUID - The camera's accessory UUID.
     * @returns The store's promise for the save.
     */
    static removeEntry(username: MacAddress, accessoryUUID: string): Promise<void>;
    /**
     * Strips a camera's entry, or every camera's entry under a username when no camera is named, to its high-water marks, as an unpairing, a camera
     * leaving its bridge and a camera starting without the camera capabilities block each clear what the hubs provisioned, its credentials and its Camera
     * Key going. The marks stay so no number is used twice, because the service keeps a camera's session folders and a plugin may add the same camera back.
     * An entry left with no mark is removed, and the file once it holds no entry. A clear that changes nothing saves nothing.
     * @param username - The publishing username.
     * @param accessoryUUID - The camera's accessory UUID, leaving every other camera's entry as it is.
     * @returns The store's promise for the save.
     */
    static clearProvisioning(username: MacAddress, accessoryUUID?: string): Promise<void>;
    /**
     * Removes a username's whole record, every camera's entry with it, in the background.
     * @param username - The publishing username.
     * @returns The store's promise for the removal.
     */
    static remove(username: MacAddress): Promise<void>;
}
