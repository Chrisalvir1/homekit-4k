import type { MacAddress } from '../../types.js';
/**
 * IdentifierCache is a model class that manages a system of associating HAP "Accessory IDs" and "Instance IDs"
 * with other values that don't usually change. HomeKit Clients use Accessory/Instance IDs as a primary key of
 * sorts, so the IDs need to remain "stable". For instance, if you create a HomeKit "Scene" called "Leaving Home"
 * that sets your Alarm System's "Target Alarm State" Characteristic to "Arm Away", that Scene will store whatever
 * "Instance ID" it was given for the "Target Alarm State" Characteristic. If the ID changes later on this server,
 * the scene will stop working.
 * @group Model
 */
export declare class IdentifierCache {
    username: MacAddress;
    _cache: Record<string, number>;
    _usedCache: Record<string, number> | null;
    private dirty;
    constructor(username: MacAddress);
    startTrackingUsage(): void;
    stopTrackingUsageAndExpireUnused(): void;
    getCache(key: string): number;
    setCache(key: string, value: number): number;
    getAID(accessoryUUID: string): number;
    getIID(accessoryUUID: string, serviceUUID: string, serviceSubtype?: string, characteristicUUID?: string): number;
    /**
     * Whether the cache holds an instance ID for an accessory's service of a type that has no subtype, read without marking the key used. A publisher that
     * purges unused IDs expires, at every pass, the keys of each service the pass does not serve, which is why the answer between the cache's load and the
     * publish's first pass tells whether the accessory's last run served such a service. A publisher that keeps unused IDs expires none, and the answer then
     * tells only that some run served one.
     * @param accessoryUUID - The accessory's UUID.
     * @param serviceUUID - The UUID of the service's type.
     * @returns Whether the cache holds the service's instance ID.
     */
    holdsService(accessoryUUID: string, serviceUUID: string): boolean;
    private static iidKey;
    getNextAID(): number;
    getNextIID(accessoryUUID: string): number;
    /**
     * Saves the cache in the background where it changed since its last save.
     *
     * @returns The store's promise for the save, which settles once the disk holds the cache, and rejects where that write failed. An unchanged cache
     * answers the record's pending settlement, which tries a failed write of it again. It is marked handled, as every promise of the store is.
     */
    save(): Promise<void>;
    /**
     * Persisting to File System
     */
    static persistKey(username: MacAddress): string;
    static load(username: MacAddress): IdentifierCache | null;
    /**
     * Removes the cache in the background.
     *
     * @returns The store's promise for the removal, settled once the disk holds no file for the cache, marked handled as every save's is.
     */
    static remove(username: MacAddress): Promise<void>;
}
