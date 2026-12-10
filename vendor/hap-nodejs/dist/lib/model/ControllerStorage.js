/* global NodeJS */
import util from 'node:util';
import createDebug from 'debug';
import { errorMessage, errorStack } from '../util/errors.js';
import { HAPStorage } from './HAPStorage.js';
const debug = createDebug('HAP-NodeJS:ControllerStorage');
const hksvDebug = createDebug('HAP-NodeJS:HKSV');
/**
 * @group Model
 */
export class ControllerStorage {
    accessoryUUID;
    initialized = false;
    // ----- properties only set in parent storage object ------
    username;
    fileCreated = false;
    purgeUnidentifiedAccessoryData = true;
    // ---------------------------------------------------------
    trackedControllers = []; // used to track controllers before data was loaded from disk
    controllerData = {};
    restoredAccessories; // indexed by accessory UUID
    // deserializing a controller updates its characteristics, which can report state changes (its own, or
    // those of another controller listening on a shared service) before the restore is complete.
    // Those must not overwrite the stored data with a partially restored state.
    restoring = false;
    parent;
    linkedAccessories;
    queuedSaveTimeout;
    queuedSaveTime;
    saveRetryDelay = 0;
    saveWarningTime;
    constructor(accessory) {
        this.accessoryUUID = accessory.UUID;
    }
    enqueueSaveRequest(timeout = 0) {
        if (this.parent) {
            this.parent.enqueueSaveRequest(timeout);
            return;
        }
        if (!this.username) {
            // a bridged accessory removed from its bridge has nowhere to save to; a timer here would throw in save()
            return;
        }
        // A state change during an I/O outage must not bypass or postpone the
        // active retry. The retry serializes the latest controller state.
        if (this.saveRetryDelay && this.queuedSaveTimeout) {
            return;
        }
        const plannedTime = Date.now() + timeout;
        if (this.queuedSaveTimeout) {
            if (plannedTime <= (this.queuedSaveTime ?? 0)) {
                return;
            }
            clearTimeout(this.queuedSaveTimeout);
        }
        this.queuedSaveTimeout = setTimeout(() => {
            this.queuedSaveTimeout = this.queuedSaveTime = undefined;
            try {
                this.save();
                if (this.saveRetryDelay) {
                    this.reportPersistence('Controller state storage recovered; pending state saved');
                }
                this.saveRetryDelay = 0;
                this.saveWarningTime = undefined;
            }
            catch (error) {
                const recoverable = ['ENOSPC', 'EDQUOT', 'EIO', 'EROFS', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE', 'EBUSY'];
                if (!recoverable.includes(error?.code))
                    throw error;
                this.saveRetryDelay = Math.min(this.saveRetryDelay ? this.saveRetryDelay * 2 : 5000, 60000);
                const now = Date.now();
                if (this.saveWarningTime === undefined || now - this.saveWarningTime >= 300000) {
                    this.reportPersistence(`Controller state storage unavailable (${error.code}); keeping active camera sessions running. Changes are not durable until storage recovers; retrying in ${this.saveRetryDelay / 1000}s`);
                    this.saveWarningTime = now;
                }
                this.enqueueSaveRequest(this.saveRetryDelay);
            }
        }, timeout).unref();
        this.queuedSaveTime = Date.now() + timeout;
    }
    reportPersistence(message) {
        try {
            console.warn(`[HomeKit ControllerStorage ${this.accessoryUUID}] ${message}`);
        }
        catch {
            // persistence recovery must not depend on the host logging sink
        }
    }
    cancelPendingSave() {
        if (this.parent) {
            this.parent.cancelPendingSave();
            return;
        }
        if (this.queuedSaveTimeout)
            clearTimeout(this.queuedSaveTimeout);
        this.queuedSaveTimeout = this.queuedSaveTime = undefined;
        this.saveRetryDelay = 0;
        this.saveWarningTime = undefined;
    }
    /**
     * Links a bridged accessory to the ControllerStorage of the bridge accessory.
     *
     * @param accessory
     */
    linkAccessory(accessory) {
        if (!this.linkedAccessories) {
            this.linkedAccessories = [];
        }
        const storage = accessory.controllerStorage;
        this.linkedAccessories.push(storage);
        storage.parent = this;
        if (storage.initialized) {
            // the accessory was bridged before and removed again; its storage still holds the live controller data
            this.enqueueSaveRequest(100);
            return;
        }
        const saved = this.restoredAccessories && this.restoredAccessories[accessory.UUID];
        if (this.initialized) {
            storage.init(saved);
        }
        if (this.restoredAccessories) {
            // the linked storage owns this data now; a copy left here would be saved again after the controller cleared it
            delete this.restoredAccessories[accessory.UUID];
        }
    }
    /**
     * Unlinks a bridged accessory from the ControllerStorage of the bridge accessory, the counterpart of {@link linkAccessory}.
     * Its controller data is no longer saved with the bridge.
     *
     * @param accessory
     */
    unlinkAccessory(accessory) {
        const storage = accessory.controllerStorage;
        const linkedAccessories = this.linkedAccessories;
        const index = linkedAccessories?.indexOf(storage) ?? -1;
        if (!linkedAccessories || index === -1) {
            return;
        }
        linkedAccessories.splice(index, 1);
        storage.parent = undefined;
        if (this.initialized) {
            this.enqueueSaveRequest(100);
        }
    }
    trackController(controller) {
        controller.setupStateChangeDelegate(this.handleStateChange.bind(this, controller)); // setup delegate
        hksvDebug('trackController acc=%s ctrl=%s initialized=%s', this.accessoryUUID, controller.controllerId(), this.initialized);
        if (!this.initialized) { // track controller if data isn't loaded yet
            this.trackedControllers.push(controller);
        }
        else {
            this.restoreController(controller);
        }
    }
    untrackController(controller) {
        const index = this.trackedControllers.indexOf(controller);
        if (index !== -1) { // remove from trackedControllers if storage wasn't initialized yet
            this.trackedControllers.splice(index, 1);
        }
        controller.setupStateChangeDelegate(undefined); // remove association with this storage object
        this.purgeControllerData(controller);
    }
    purgeControllerData(controller) {
        delete this.controllerData[controller.controllerId()];
        if (this.initialized) {
            this.enqueueSaveRequest(100);
        }
    }
    handleStateChange(controller) {
        if (this.restoring) {
            return;
        }
        const id = controller.controllerId();
        const serialized = controller.serialize();
        hksvDebug('handleStateChange acc=%s ctrl=%s hasSerialized=%s initialized=%s hasParent=%s', this.accessoryUUID, id, !!serialized, this.initialized, !!this.parent);
        if (!serialized) { // can be undefined when controller wishes to delete data
            delete this.controllerData[id];
        }
        else {
            const controllerData = this.controllerData[id];
            if (!controllerData) {
                this.controllerData[id] = {
                    data: serialized,
                };
            }
            else {
                controllerData.data = serialized;
            }
        }
        if (this.initialized) { // only save if data was loaded
            // run save data "async", as handleStateChange call will probably always be caused by a http request
            // this should improve our response time
            this.enqueueSaveRequest(100);
        }
        else {
            hksvDebug('handleStateChange acc=%s: not enqueuing save — storage not yet initialized', this.accessoryUUID);
        }
    }
    restoreController(controller) {
        if (!this.initialized) {
            throw new Error('Illegal state. Controller data wasn\'t loaded yet!');
        }
        const controllerData = this.controllerData[controller.controllerId()];
        hksvDebug('restoreController acc=%s ctrl=%s hasStoredData=%s', this.accessoryUUID, controller.controllerId(), !!controllerData);
        if (controllerData) {
            const wasRestoring = this.restoring;
            this.restoring = true;
            try {
                controller.deserialize(controllerData.data);
            }
            catch (error) {
                console.warn(`Could not initialize controller of type '${controller.controllerId()}' from data stored on disk. Resetting to default: ${errorStack(error) ?? errorMessage(error)}`);
                // the reset must be saved, otherwise the unreadable data stays on disk
                this.restoring = false;
                controller.handleFactoryReset();
            }
            finally {
                this.restoring = wasRestoring;
            }
            controllerData.purgeOnNextLoad = undefined;
            // State changes are ignored while restoring, so a controller which found its stored data to be of no use any
            // more (like an adaptive lighting schedule which ran out while the accessory was off) could not have it removed.
            if (controller.serialize() === undefined && this.controllerData[controller.controllerId()] === controllerData) {
                delete this.controllerData[controller.controllerId()];
                this.enqueueSaveRequest(100);
            }
        }
    }
    /**
     * Called when this particular Storage object is fed with data loaded from disk.
     * This method is only called once.
     *
     * @param data - array of {@link StoredControllerData}. undefined if nothing was stored on disk for this particular storage object
     */
    init(data) {
        if (this.initialized) {
            throw new Error(`ControllerStorage for accessory ${this.accessoryUUID} was already initialized!`);
        }
        this.initialized = true;
        // storing data into our local controllerData Record
        if (data) {
            data.forEach(saved => this.controllerData[saved.type] = saved.controllerData);
        }
        const restoredControllers = [];
        this.restoring = true;
        try {
            this.trackedControllers.forEach((controller) => {
                this.restoreController(controller);
                restoredControllers.push(controller.controllerId());
            });
        }
        finally {
            this.restoring = false;
        }
        this.trackedControllers.splice(0, this.trackedControllers.length); // clear tracking list
        let purgedData = false;
        Object.entries(this.controllerData).forEach(([id, data]) => {
            if (data.purgeOnNextLoad) {
                delete this.controllerData[id];
                purgedData = true;
                return;
            }
            if (!restoredControllers.includes(id)) {
                data.purgeOnNextLoad = true;
            }
        });
        if (purgedData) {
            this.enqueueSaveRequest(500);
        }
    }
    load(username) {
        if (this.username) {
            throw new Error('ControllerStorage was already loaded!');
        }
        this.username = username;
        const key = ControllerStorage.persistKey(username);
        const stored = HAPStorage.storage().getItem(key);
        // The storage hands out the object it keeps in memory. Entries are removed below as they are handed to their
        // accessories, and that must happen on a copy: otherwise the next load in this process finds nothing.
        const saved = stored && {
            accessories: { ...stored.accessories },
        };
        let ownData;
        if (saved) {
            this.fileCreated = true;
            ownData = saved.accessories[this.accessoryUUID];
            delete saved.accessories[this.accessoryUUID];
        }
        hksvDebug('load username=%s key=%s fileExisted=%s thisAcc=%s ownEntries=%s otherAccsInFile=%j', username, key, !!saved, this.accessoryUUID, ownData ? ownData.length : 'none', saved
            ? Object.keys(saved.accessories)
            : []);
        this.init(ownData);
        if (this.linkedAccessories) {
            this.linkedAccessories.forEach((linkedStorage) => {
                const savedData = saved && saved.accessories[linkedStorage.accessoryUUID];
                linkedStorage.init(savedData);
                if (saved) {
                    delete saved.accessories[linkedStorage.accessoryUUID];
                }
            });
        }
        if (saved && Object.keys(saved.accessories).length > 0) {
            if (!this.purgeUnidentifiedAccessoryData) {
                this.restoredAccessories = saved.accessories; // save data for controllers which aren't linked yet
            }
            else {
                debug('Purging unidentified controller data for bridge %s', username);
            }
        }
    }
    save() {
        if (this.parent) {
            this.parent.save();
            return;
        }
        if (!this.initialized) {
            throw new Error('ControllerStorage has not yet been loaded!');
        }
        if (!this.username) {
            throw new Error('Cannot save controllerData for a storage without a username!');
        }
        const accessories = {
            [this.accessoryUUID]: this.controllerData,
        };
        if (this.linkedAccessories) { // grab data from all linked storage objects
            this.linkedAccessories.forEach(accessory => accessories[accessory.accessoryUUID] = accessory.controllerData);
        }
        // A copy: what is written here must not end up in the restored data, or an entry that is cleared later comes back
        // with every save. The restored data only holds the accessories which were not seen (again) yet.
        const accessoryData = { ...this.restoredAccessories };
        Object.entries(accessories).forEach(([uuid, controllerData]) => {
            const entries = Object.entries(controllerData);
            if (entries.length > 0) {
                accessoryData[uuid] = entries.map(([id, data]) => ({
                    type: id,
                    controllerData: data,
                }));
            }
        });
        const key = ControllerStorage.persistKey(this.username);
        if (Object.keys(accessoryData).length > 0) {
            const saved = {
                accessories: accessoryData,
            };
            if (hksvDebug.enabled) {
                // Only build the per-accessory controller-id map when the namespace is enabled,
                // since save() runs on every debounced state change.
                hksvDebug('save write %s accs=%j ctrlsPerAcc=%j', key, Object.keys(accessoryData), Object.fromEntries(Object.entries(accessoryData).map(([acc, entries]) => [
                    acc,
                    entries.map(e => e.type),
                ])));
            }
            HAPStorage.storage().setItemSync(key, saved);
            this.fileCreated = true;
        }
        else if (this.fileCreated) {
            hksvDebug('save remove %s (no controller data left)', key);
            HAPStorage.storage().removeItemSync(key);
            this.fileCreated = false;
        }
    }
    /**
     * Drops a save which is still queued. Called when the data of the accessory is removed from disk,
     * as the queued save would write the removed file again.
     *
     * @private
     */
    cancelQueuedSave() {
        if (this.queuedSaveTimeout) {
            clearTimeout(this.queuedSaveTimeout);
            this.queuedSaveTimeout = this.queuedSaveTime = undefined;
        }
    }
    static persistKey(username) {
        return util.format('ControllerStorage.%s.json', username.replace(/:/g, '').toUpperCase());
    }
    static remove(username) {
        const key = ControllerStorage.persistKey(username);
        HAPStorage.storage().removeItemSync(key);
    }
}
//# sourceMappingURL=ControllerStorage.js.map