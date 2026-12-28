import type { NFCAccess } from '../definitions/index.js';
import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
/**
 * The result of one NFC Access operation, as sent back to the Home app.
 *
 * @group Lock
 */
export declare enum NFCAccessResponseStatus {
    SUCCESS = 0,
    OUT_OF_RESOURCES = 1,
    DUPLICATE = 2,
    DOES_NOT_EXIST = 3,
    NOT_SUPPORTED = 4
}
/**
 * The colour of the home key card in Wallet. These four are the only values the Home app accepts.
 *
 * @group Lock
 */
export declare enum HomeKeyFinish {
    BLACK = 0,
    TAN = 14341582,
    SILVER = 14935011,
    GOLD = 15521450
}
/**
 * @group Lock
 */
export declare enum NFCAccessManagementEvent {
    STATE_UPDATED = "update-state"
}
/**
 * The key a lock uses to prove itself to a phone or a watch. There is one for a whole home.
 * It is a private key: store it as carefully as a pairing key, and never log it.
 *
 * @group Lock
 */
export interface NFCAccessReaderKey {
    /** The first 8 bytes of SHA-256("key-identifier" + private key), as hex. */
    identifier: string;
    /** The NIST P-256 private key, 32 bytes as hex. */
    privateKey: string;
    /** The reader identifier the Home app sent with the key, as hex. */
    readerIdentifier: string;
}
/**
 * The public key of one home user. It is only stored when the Home app sends one.
 *
 * @group Lock
 */
export interface NFCAccessIssuerKey {
    /** The first 8 bytes of SHA-256("key-identifier" + public key), as hex. */
    identifier: string;
    /** The Ed25519 public key, 32 bytes as hex. */
    publicKey: string;
}
/**
 * The public key of the home key in the Wallet of one phone or watch.
 *
 * @group Lock
 */
export interface NFCAccessDeviceCredentialKey {
    /** The first 6 bytes of SHA-1(0x04 + public key), as hex. */
    identifier: string;
    /** The NIST P-256 public key, X and Y without the 0x04 prefix: 64 bytes as hex. */
    publicKey: string;
    /** The identifier of the issuer key of the user this device belongs to, as hex. */
    issuerKeyIdentifier: string;
    /** `false` for a key the Home app suspended. */
    active: boolean;
}
/**
 * Everything the Home app has stored on the lock for home keys. All of it survives `JSON.stringify()`.
 *
 * @group Lock
 */
export interface NFCAccessState {
    readerKey?: NFCAccessReaderKey;
    issuerKeys: NFCAccessIssuerKey[];
    deviceCredentialKeys: NFCAccessDeviceCredentialKey[];
}
/**
 * @group Lock
 */
export interface NFCAccessManagementOptions {
    /** How many issuer keys the lock can hold. Default 16. */
    maximumIssuerKeys?: number;
    /** How many suspended device credential keys the lock can hold. Default 16. */
    maximumSuspendedDeviceCredentialKeys?: number;
    /** How many device credential keys the lock can hold in all. Default 16. */
    maximumDeviceCredentialKeys?: number;
    /** The state saved before a restart. */
    state?: NFCAccessState;
    /** Supply your own instance to sideload the NFCAccess service. */
    service?: NFCAccess;
}
export declare interface NFCAccessManagement {
    on(event: 'update-state', listener: (state: NFCAccessState) => void): this;
    emit(event: 'update-state', state: NFCAccessState): boolean;
}
/**
 * Builds the value of the Hardware Finish characteristic for a card colour.
 * Set it on the AccessoryInformation service of a lock with home keys.
 *
 * @example
 * ```ts
 * accessory.getService(Service.AccessoryInformation)!
 *   .setCharacteristic(Characteristic.HardwareFinish, encodeHardwareFinish(HomeKeyFinish.TAN));
 * ```
 * @param finish - the colour of the home key card in Wallet
 * @group Lock
 */
export declare function encodeHardwareFinish(finish: HomeKeyFinish): string;
/**
 * Handles the NFCAccess service of a lock: the part of Apple Home Key which runs over HomeKit.
 * The Home app hands the lock a reader key, and the public key of the home key on each phone and watch.
 *
 * This is only half of Home Key. The other half is the NFC reader at the door, which talks to the phone with
 * those keys. HAP-NodeJS has no part in that: without a reader, the key shows in Wallet and opens nothing.
 *
 * Listen for {@link NFCAccessManagementEvent.STATE_UPDATED} to save the state and to hand it to the reader, and
 * pass the saved state back as {@link NFCAccessManagementOptions.state} on the next start.
 *
 * The state holds a private key. Save it in a file of your own which nobody has a reason to share. A Homebridge
 * plugin must not put it in the context of the accessory: that is written to the `cachedAccessories` file,
 * which people post in bug reports.
 *
 * The lock also needs a LockMechanism service, and the colour of the card comes from the Hardware Finish
 * characteristic of the AccessoryInformation service: see {@link encodeHardwareFinish}.
 *
 * HomeKit does not document this service. The layout comes from Apple's own HomeKit code, and the handling of
 * reader keys and device credential keys matches the plugin homebridge-fake-homekey. The handling of issuer keys
 * and the answers to a list of device credential keys are not confirmed against a Home app.
 *
 * @example
 * ```ts
 * // an accessory restored from the cache already has the service: hand it over, so no second one is added
 * const cachedService = accessory.getService(Service.NFCAccess);
 * const nfcAccess = new NFCAccessManagement({ state: savedState, service: cachedService });
 * if (!cachedService) {
 *   accessory.addService(nfcAccess.getService());
 * }
 * accessory.getService(Service.AccessoryInformation)!
 *   .setCharacteristic(Characteristic.HardwareFinish, encodeHardwareFinish(HomeKeyFinish.TAN));
 *
 * nfcAccess.on(NFCAccessManagementEvent.STATE_UPDATED, (state) => {
 *   // save the state in a file of your own (not in the accessory context), and hand it to the NFC reader
 * });
 * ```
 *
 * @group Lock
 */
export declare class NFCAccessManagement extends EventEmitter {
    private readonly nfcAccessService;
    private readonly maximumIssuerKeys;
    private readonly maximumSuspendedDeviceCredentialKeys;
    private readonly maximumDeviceCredentialKeys;
    private state;
    /**
     * Instantiates a new NFCAccessManagement.
     *
     * @param {NFCAccessManagementOptions} options - the limits of the lock, its saved state and your own NFCAccess service
     */
    constructor(options?: NFCAccessManagementOptions);
    /**
     * The identifier of a reader key or an issuer key: the first 8 bytes of SHA-256("key-identifier" + key).
     *
     * @param key - the private key of a reader key, or the public key of an issuer key
     */
    static keyIdentifier(key: Buffer): Buffer;
    /**
     * @returns the NFCAccess service
     */
    getService(): NFCAccess;
    /**
     * @returns a copy of everything the Home app has stored on the lock. It holds a private key.
     */
    getState(): NFCAccessState;
    /**
     * This destroys the NFCAccessManagement.
     * It unregisters the SET handler it has associated with the given NFCAccess service.
     * It removes all event handlers which were registered to this object.
     * It releases the answers the control point holds for its writers.
     */
    destroy(): void;
    private handleControlPointWrite;
    /**
     * @returns the answers to one reader key request, without the type of the response around them
     */
    private handleReaderKey;
    /**
     * @returns the answers to one device credential key request, without the type of the response around them
     */
    private handleDeviceCredentialKey;
    /**
     * @returns the answers to one issuer key request, without the type of the response around them
     */
    private handleIssuerKey;
    private setupServiceHandlers;
}
