import type { AccessoryJsonObject, MacAddress } from '../../types.js';
import type { HAPConnection, HAPUsername } from '../util/eventedhttp.js';
import { Buffer } from 'node:buffer';
import { Categories } from '../Accessory.js';
/**
 * @group Model
 */
export declare enum PermissionTypes {
    USER = 0,
    ADMIN = 1
}
/**
 * @group Model
 */
export interface PairingInformation {
    username: HAPUsername;
    publicKey: Buffer;
    permission: PermissionTypes;
}
/**
 * AccessoryInfo is a model class containing a subset of Accessory data relevant to the internal HAP server,
 * such as encryption keys and username. It is persisted in the library's files, or in the store an application gave the library.
 * @group Model
 */
export declare class AccessoryInfo {
    static readonly deviceIdPattern: RegExp;
    username: MacAddress;
    displayName: string;
    model: string;
    category: Categories;
    pincode: string;
    signSk: Buffer;
    signPk: Buffer;
    pairedClients: Record<HAPUsername, PairingInformation>;
    private configVersion;
    private configHash;
    setupID: string;
    private lastFirmwareVersion;
    private constructor();
    /**
     * The count of admin pairings, read from the pairings at each call: every change to the pairings, an undo that puts them back included, changes the
     * count with it.
     */
    get pairedAdminClients(): number;
    /**
     * Add a paired client to memory.
     * @param {HAPUsername} username
     * @param {Buffer} publicKey
     * @param {PermissionTypes} permission
     */
    addPairedClient(username: HAPUsername, publicKey: Buffer, permission: PermissionTypes): void;
    updatePermission(username: HAPUsername, permission: PermissionTypes): void;
    listPairings(): PairingInformation[];
    /**
     * Remove a paired client from memory.
     * @param connection - the session of the connection which initiated the removal of the pairing
     * @param {string} username
     */
    removePairedClient(connection: HAPConnection, username: HAPUsername): void;
    private _removePairedClient0;
    /**
     * Check if username is paired
     * @param username
     */
    isPaired(username: HAPUsername): boolean;
    hasAdminPermissions(username: HAPUsername): boolean;
    getClientPublicKey(username: HAPUsername): Buffer | undefined;
    paired: () => boolean;
    /**
     * Checks based on the current accessory configuration if the current configuration number needs to be incremented.
     * Additionally, if desired, it checks whether the HAP-NodeJS version differs from the one stored, which raises the number as well.
     *
     * @param configuration - The current accessory configuration.
     * @param checkFirmwareIncrement - Whether a HAP-NodeJS version that differs from the stored one raises the number, as a publish asks.
     * @returns True if the configuration number rose, and thus a new TXT record must be advertised.
     */
    checkForCurrentConfigurationNumberIncrement(configuration: AccessoryJsonObject[], checkFirmwareIncrement?: boolean): boolean;
    getConfigVersion(): number;
    /**
     * Returns a copy of the configuration with every order-independent array sorted, so that two representations
     * of the same configuration always produce the same hash. Nothing guarantees plugins rebuild their accessories,
     * services or characteristic properties in the same order on every start, and each reordering would otherwise
     * increment the configuration number (and re-advertise) without any real change. Sorting is by aid/iid, which
     * are persisted in the IdentifierCache and therefore stable across restarts. Only the hash input is
     * canonicalized - the wire format of /accessories is untouched.
     */
    private static canonicalizeConfiguration;
    private ensureConfigVersionBounds;
    /**
     * Saves the record in the background: the store holds it from this call on, and its write is made off the calling thread.
     *
     * @returns The store's promise for this save, which settles once this state or a later one of the record is saved, and rejects where that write
     * failed. It is marked handled: a caller that does not wait on it never ends the process, and the store warns of a failed write itself.
     */
    save(): Promise<void>;
    static persistKey(username: MacAddress): string;
    static create(username: MacAddress): AccessoryInfo;
    static load(username: MacAddress): AccessoryInfo | null;
    /**
     * Removes the record in the background.
     *
     * @returns The store's promise for the removal, settled once the record is removed, marked handled as every save's is.
     */
    static remove(username: MacAddress): Promise<void>;
    static assertValidUsername(username: MacAddress): void;
}
