import type { MacAddress } from '../../types.js';
import type { Accessory } from '../Accessory.js';
import type { SerializableController } from '../controller/index.js';
/**
 * @group Model
 */
export declare class ControllerStorage {
    cancelPendingSave(): void;
    private readonly accessory;
    private readonly accessoryUUID;
    private initialized;
    private username?;
    private fileCreated;
    purgeUnidentifiedAccessoryData: boolean;
    private loadCompleted;
    private trackedControllers;
    private restoredControllers?;
    private controllerData;
    private restoredAccessories?;
    private restoring;
    private parent?;
    private linkedAccessories?;
    private changed;
    private retired;
    constructor(accessory: Accessory);
    private markChanged;
    private saveChanges;
    /**
     * Links a bridged accessory to the ControllerStorage of the bridge accessory.
     *
     * @param accessory
     */
    linkAccessory(accessory: Accessory): void;
    /**
     * Unlinks a bridged accessory from the ControllerStorage of the bridge accessory, the counterpart of {@link linkAccessory}.
     * Its controller data is no longer saved with the bridge.
     *
     * @param accessory
     */
    unlinkAccessory(accessory: Accessory): void;
    trackController(controller: SerializableController): void;
    untrackController(controller: SerializableController): void;
    /**
     * Lets go of a controller another takes the place of, keeping its data for that one: its state is saved as it reads now where the storage has loaded,
     * and a storage still to load keeps what the disk holds. The controller configured in its place restores the data as it would at a restart, and
     * nothing is purged.
     * @param controller - The controller leaving the accessory.
     * @private
     */
    releaseController(controller: SerializableController): void;
    private detach;
    purgeControllerData(controller: SerializableController): void;
    private handleStateChange;
    private restoreController;
    /**
     * Called when this particular Storage object is fed with data loaded from disk.
     * This method is only called once.
     *
     * @param data - array of {@link StoredControllerData}. undefined if nothing was stored on disk for this particular storage object
     */
    private init;
    /**
     * Whether {@link load} has run to its end on this storage, which it does once: a second call throws, and a load that threw partway leaves this false.
     * @private
     */
    get loaded(): boolean;
    load(username: MacAddress): void;
    /**
     * Saves the controller data of the root storage and every storage linked to it in the background, a save at the end of the turn being due no more.
     * A retired storage writes nothing and answers at once, and one never loaded, or one with no username that was never retired, throws.
     *
     * @returns The store's promise for the save, which settles once the disk holds the file, or holds none where no controller data is left.
     */
    save(): Promise<void>;
    private writeFile;
    /**
     * Retires the storage of an accessory whose data was removed from disk. Its controllers still report their state changes to it, and any save it
     * made would write the removed file again: the username is cleared, which makes every later change stop at the mark, a linked storage's through this
     * one among them, and a save due at the end of the turn is dropped as it runs.
     *
     * @private
     */
    retire(): void;
    static persistKey(username: MacAddress): string;
    /**
     * Removes a username's controller file in the background.
     * @param username - The publishing username.
     * @returns The store's promise for the removal.
     */
    static remove(username: MacAddress): Promise<void>;
}
