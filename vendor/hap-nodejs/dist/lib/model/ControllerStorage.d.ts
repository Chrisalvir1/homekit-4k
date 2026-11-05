import { MacAddress } from '../../types.js';
import { Accessory } from '../Accessory.js';
import { SerializableController } from '../controller/index.js';
/**
 * @group Model
 */
export declare class ControllerStorage {
    cancelPendingSave(): void;
    private readonly accessoryUUID;
    private initialized;
    private username?;
    private fileCreated;
    purgeUnidentifiedAccessoryData: boolean;
    private trackedControllers;
    private controllerData;
    private restoredAccessories?;
    private restoring;
    private parent?;
    private linkedAccessories?;
    private queuedSaveTimeout?;
    private queuedSaveTime?;
    constructor(accessory: Accessory);
    private enqueueSaveRequest;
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
    purgeControllerData(controller: SerializableController): void;
    private handleStateChange;
    private restoreController;
    /**
     * Called when this particular Storage object is feed with data loaded from disk.
     * This method is only called once.
     *
     * @param data - array of {@link StoredControllerData}. undefined if nothing was stored on disk for this particular storage object
     */
    private init;
    load(username: MacAddress): void;
    save(): void;
    static persistKey(username: MacAddress): string;
    static remove(username: MacAddress): void;
}
//# sourceMappingURL=ControllerStorage.d.ts.map