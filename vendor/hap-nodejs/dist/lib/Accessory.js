/* global NodeJS */
import assert from 'node:assert';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import createDebug from 'debug';
import { ResourceRequestType, } from '../types.js';
import { AdvertiserEvent, AvahiAdvertiser, BonjourHAPAdvertiser, CiaoAdvertiser, ResolvedAdvertiser } from './Advertiser.js';
import { Access, ChangeReason, Characteristic, describePerms, Formats, isValidPerms, Perms, } from './Characteristic.js';
import { CameraController } from './controller/CameraController.js';
import { isSerializableController, } from './controller/Controller.js';
import { HAPHTTPCode, HAPServer, HAPServerEventTypes, HAPStatus, TLVErrorCode, } from './HAPServer.js';
import { AccessoryInfo, PermissionTypes } from './model/AccessoryInfo.js';
import { ControllerStorage } from './model/ControllerStorage.js';
import { IdentifierCache } from './model/IdentifierCache.js';
import { Service, ServiceEventTypes } from './Service.js';
import { checkName } from './util/checkName.js';
import { clone } from './util/clone.js';
import { errorMessage, errorStack } from './util/errors.js';
import { HapStatusError } from './util/hapStatusError.js';
import { once } from './util/once.js';
import { extractHAPStatusFromError, formatOutgoingCharacteristicValue } from './util/request-util.js';
import * as uuid from './util/uuid.js';
import { toShortForm } from './util/uuid.js';
const debug = createDebug('HAP-NodeJS:Accessory');
/** A plugin may pass anything as the context of a characteristic change, so its shape is checked before it is read. */
function isCharacteristicOperationContext(context) {
    return typeof context === 'object' && context !== null;
}
const hksvDebug = createDebug('HAP-NodeJS:HKSV');
const MAX_ACCESSORIES = 149; // Maximum number of bridged accessories per bridge.
const MAX_SERVICES = 100;
/**
 * Known category values. Category is a hint to iOS clients about what "type" of Accessory this represents, for UI only.
 *
 * @group Accessory
 */
export var Categories;
(function (Categories) {
    // noinspection JSUnusedGlobalSymbols
    Categories[Categories["OTHER"] = 1] = "OTHER";
    Categories[Categories["BRIDGE"] = 2] = "BRIDGE";
    Categories[Categories["FAN"] = 3] = "FAN";
    Categories[Categories["GARAGE_DOOR_OPENER"] = 4] = "GARAGE_DOOR_OPENER";
    Categories[Categories["LIGHTBULB"] = 5] = "LIGHTBULB";
    Categories[Categories["DOOR_LOCK"] = 6] = "DOOR_LOCK";
    Categories[Categories["OUTLET"] = 7] = "OUTLET";
    Categories[Categories["SWITCH"] = 8] = "SWITCH";
    Categories[Categories["THERMOSTAT"] = 9] = "THERMOSTAT";
    Categories[Categories["SENSOR"] = 10] = "SENSOR";
    Categories[Categories["ALARM_SYSTEM"] = 11] = "ALARM_SYSTEM";
    // eslint-disable-next-line ts/no-duplicate-enum-values
    Categories[Categories["SECURITY_SYSTEM"] = 11] = "SECURITY_SYSTEM";
    Categories[Categories["DOOR"] = 12] = "DOOR";
    Categories[Categories["WINDOW"] = 13] = "WINDOW";
    Categories[Categories["WINDOW_COVERING"] = 14] = "WINDOW_COVERING";
    Categories[Categories["PROGRAMMABLE_SWITCH"] = 15] = "PROGRAMMABLE_SWITCH";
    Categories[Categories["RANGE_EXTENDER"] = 16] = "RANGE_EXTENDER";
    Categories[Categories["CAMERA"] = 17] = "CAMERA";
    // eslint-disable-next-line ts/no-duplicate-enum-values
    Categories[Categories["IP_CAMERA"] = 17] = "IP_CAMERA";
    Categories[Categories["VIDEO_DOORBELL"] = 18] = "VIDEO_DOORBELL";
    Categories[Categories["AIR_PURIFIER"] = 19] = "AIR_PURIFIER";
    Categories[Categories["AIR_HEATER"] = 20] = "AIR_HEATER";
    Categories[Categories["AIR_CONDITIONER"] = 21] = "AIR_CONDITIONER";
    Categories[Categories["AIR_HUMIDIFIER"] = 22] = "AIR_HUMIDIFIER";
    Categories[Categories["AIR_DEHUMIDIFIER"] = 23] = "AIR_DEHUMIDIFIER";
    Categories[Categories["APPLE_TV"] = 24] = "APPLE_TV";
    Categories[Categories["HOMEPOD"] = 25] = "HOMEPOD";
    Categories[Categories["SPEAKER"] = 26] = "SPEAKER";
    Categories[Categories["AIRPORT"] = 27] = "AIRPORT";
    Categories[Categories["SPRINKLER"] = 28] = "SPRINKLER";
    Categories[Categories["FAUCET"] = 29] = "FAUCET";
    Categories[Categories["SHOWER_HEAD"] = 30] = "SHOWER_HEAD";
    Categories[Categories["TELEVISION"] = 31] = "TELEVISION";
    Categories[Categories["TARGET_CONTROLLER"] = 32] = "TARGET_CONTROLLER";
    Categories[Categories["ROUTER"] = 33] = "ROUTER";
    Categories[Categories["AUDIO_RECEIVER"] = 34] = "AUDIO_RECEIVER";
    Categories[Categories["TV_SET_TOP_BOX"] = 35] = "TV_SET_TOP_BOX";
    Categories[Categories["TV_STREAMING_STICK"] = 36] = "TV_STREAMING_STICK";
})(Categories || (Categories = {}));
/**
 * @group Accessory
 */
export var CharacteristicWarningType;
(function (CharacteristicWarningType) {
    CharacteristicWarningType["SLOW_WRITE"] = "slow-write";
    CharacteristicWarningType["TIMEOUT_WRITE"] = "timeout-write";
    CharacteristicWarningType["SLOW_READ"] = "slow-read";
    CharacteristicWarningType["TIMEOUT_READ"] = "timeout-read";
    CharacteristicWarningType["WARN_MESSAGE"] = "warn-message";
    CharacteristicWarningType["ERROR_MESSAGE"] = "error-message";
    CharacteristicWarningType["DEBUG_MESSAGE"] = "debug-message";
})(CharacteristicWarningType || (CharacteristicWarningType = {}));
/**
 * @group Accessory
 */
export var MDNSAdvertiser;
(function (MDNSAdvertiser) {
    /**
     * Use the `@homebridge/ciao` module as advertiser.
     */
    MDNSAdvertiser["CIAO"] = "ciao";
    /**
     * Use the `bonjour-hap` module as advertiser.
     */
    MDNSAdvertiser["BONJOUR"] = "bonjour-hap";
    /**
     * Use Avahi/D-Bus as advertiser.
     */
    MDNSAdvertiser["AVAHI"] = "avahi";
    /**
     * Use systemd-resolved/D-Bus as advertiser.
     *
     * Note: The systemd-resolved D-Bus interface doesn't provide means to detect restarts of the service.
     * Therefore, we can't detect if our advertisement might be lost due to a restart of the systemd-resolved daemon.
     * Consequently, treat this feature as an experimental feature.
     */
    MDNSAdvertiser["RESOLVED"] = "resolved";
})(MDNSAdvertiser || (MDNSAdvertiser = {}));
var WriteRequestState;
(function (WriteRequestState) {
    WriteRequestState[WriteRequestState["REGULAR_REQUEST"] = 0] = "REGULAR_REQUEST";
    WriteRequestState[WriteRequestState["TIMED_WRITE_AUTHENTICATED"] = 1] = "TIMED_WRITE_AUTHENTICATED";
    WriteRequestState[WriteRequestState["TIMED_WRITE_REJECTED"] = 2] = "TIMED_WRITE_REJECTED";
})(WriteRequestState || (WriteRequestState = {}));
/**
 * @group Accessory
 */
export var AccessoryEventTypes;
(function (AccessoryEventTypes) {
    /**
     * Emitted when an iOS device wishes for this Accessory to identify itself. If `paired` is false, then
     * this device is currently browsing for Accessories in the system-provided "Add Accessory" screen. If
     * `paired` is true, then this is a device that has already paired with us, and wrote `true` to the `Identify` Characteristic
     * of the `AccessoryInformation` service (after any handlers a plugin set up on that characteristic were called).
     * You must call the callback for identification to be successful.
     */
    AccessoryEventTypes["IDENTIFY"] = "identify";
    /**
     * This event is emitted once the HAP TCP socket is bound.
     * At this point the mdns advertisement isn't yet available. Use the {@link ADVERTISED} if you require the accessory to be discoverable.
     */
    AccessoryEventTypes["LISTENING"] = "listening";
    /**
     * This event is emitted once the mDNS suite has fully advertised the presence of the accessory.
     * This event is guaranteed to be called after {@link LISTENING}.
     */
    AccessoryEventTypes["ADVERTISED"] = "advertised";
    AccessoryEventTypes["SERVICE_CONFIGURATION_CHANGE"] = "service-configurationChange";
    /**
     * Emitted after a change in the value of one of the provided Service's Characteristics.
     */
    AccessoryEventTypes["SERVICE_CHARACTERISTIC_CHANGE"] = "service-characteristic-change";
    AccessoryEventTypes["PAIRED"] = "paired";
    AccessoryEventTypes["UNPAIRED"] = "unpaired";
    AccessoryEventTypes["CHARACTERISTIC_WARNING"] = "characteristic-warning";
})(AccessoryEventTypes || (AccessoryEventTypes = {}));
/**
 * The value of a characteristic as it may be printed to the debug log. Debug logs get posted in public, and a TLV8 value can
 * hold secrets: SetupEndpoints carries the SRTP keys of a camera stream, SetupDataStreamTransport the data stream key salts.
 */
function loggableValue(characteristic, value) {
    if (characteristic.props.format === Formats.TLV8 && typeof value === 'string') {
        return `<TLV8 value of ${Buffer.from(value, 'base64').length} bytes>`;
    }
    return value;
}
/**
 * Accessory is a virtual HomeKit device. It can publish an associated HAP server for iOS devices to communicate
 * with - or it can run behind another "Bridge" Accessory server.
 *
 * Bridged Accessories in this implementation must have a UUID that is unique among all other Accessories that
 * are hosted by the Bridge. This UUID must be "stable" and unchanging, even when the server is restarted. This
 * is required so that the Bridge can provide consistent "Accessory IDs" (aid) and "Instance IDs" (iid) for all
 * Accessories, Services, and Characteristics for iOS clients to reference later.
 *
 * @group Accessory
 */
export class Accessory extends EventEmitter {
    displayName;
    UUID;
    // Timeout in milliseconds until a characteristic warning is issued
    static TIMEOUT_WARNING = 3000;
    // Timeout in milliseconds after `TIMEOUT_WARNING` until the operation on the characteristic is considered timed out.
    static TIMEOUT_AFTER_WARNING = 6000;
    // NOTICE: when adding/changing properties, remember to possibly adjust the serialize/deserialize functions
    aid = null; // assigned by us in assignIDs() or by a Bridge
    _isBridge = false; // true if we are a Bridge (creating a new instance of the Bridge subclass sets this to true)
    bridged = false; // true if we are hosted "behind" a Bridge Accessory
    bridge; // if accessory is bridged, this property points to the bridge which bridges this accessory
    bridgedAccessories = []; // If we are a Bridge, these are the Accessories we are bridging
    reachable = true;
    lastKnownUsername;
    category = Categories.OTHER;
    services = [];
    primaryService;
    shouldPurgeUnusedIDs = true; // Purge unused ids by default
    /**
     * Captures if initialization steps inside {@link publish} have been called.
     * This is important when calling {@link publish} multiple times (e.g. after calling {@link unpublish}).
     * @private
     */
    initialized = false;
    controllers = {};
    serializedControllers; // store uninitialized controller data after an Accessory.deserialize call
    activeCameraController;
    /**
     * @private
     */
    _accessoryInfo;
    /**
     * @private
     */
    _setupID = null;
    /**
     * @private
     */
    _identifierCache;
    /**
     * @private
     */
    controllerStorage;
    /**
     * @private
     */
    _advertiser;
    /**
     * @private
     */
    _server;
    /**
     * @private
     */
    _setupURI;
    configurationChangeDebounceTimeout;
    configurationRetryDelay = 0;
    configurationWarningTime;
    configurationAdvertisementPending = false;
    configurationUpdateSuspended = false;
    /**
     * Counts the calls of {@link unpublish}, so a {@link publish} which waited for an advertiser check can see that it was cancelled meanwhile.
     */
    unpublishCount = 0;
    /**
     * The listeners this accessory, as a bridge, registered on each of its bridged accessories.
     */
    bridgedAccessoryListeners = new Map();
    /**
     * The characteristics of services removed since the last configuration update, by `<aid>.<iid>`. Kept on the published accessory,
     * for its bridged accessories as well, until {@link dropStaleEventRegistrations} has looked at them.
     */
    removedCharacteristics = new Map();
    /**
     * This property captures the time when we last served a /accessories request.
     * For multiple bursts of /accessories request we don't want to always contact GET handlers
     */
    lastAccessoriesRequest = 0;
    /**
     * The result of the last permissions evaluation made by the bridge that hosts this accessory, used solely to tell a transition in or out of quarantine
     * from a state that has not changed. It is never consulted to decide what gets served: {@link findPermsViolation}, re-run on every representation build,
     * is the truth there.
     */
    permsQuarantined = false;
    constructor(displayName, UUID) {
        super();
        this.displayName = displayName;
        this.UUID = UUID;
        assert(displayName, 'Accessories must be created with a non-empty displayName.');
        assert(UUID, 'Accessories must be created with a valid UUID.');
        assert(uuid.isValid(UUID), `UUID '${UUID}' is not a valid UUID. Try using the provided 'generateUUID' function to create a `
            + 'valid UUID from any arbitrary string, like a serial number.');
        this.controllerStorage = new ControllerStorage(this);
        // create our initial "Accessory Information" Service that all Accessories are expected to have
        checkName(this.displayName, 'Name', displayName);
        this.addService(Service.AccessoryInformation)
            .setCharacteristic(Characteristic.Name, displayName);
    }
    identificationRequest(paired, callback) {
        debug('[%s] Identification request', this.displayName);
        if (this.listenerCount(AccessoryEventTypes.IDENTIFY) > 0) {
            // allow implementors to identify this Accessory in whatever way is appropriate, and pass along
            // the standard callback for completion.
            this.emit(AccessoryEventTypes.IDENTIFY, paired, callback);
        }
        else {
            debug('[%s] Identification request ignored; no listeners to \'identify\' event', this.displayName);
            callback();
        }
    }
    /**
     * A paired device wishes for us to identify ourselves by writing `true` to the `Identify` characteristic (as opposed
     * to an unpaired device - that case is handled by the HAPServer 'identify' event). This is handled here rather than
     * by a `set` listener on the characteristic, so a plugin's own handlers on it don't compete with ours.
     */
    isIdentifyCharacteristic(characteristic) {
        return characteristic.UUID === Characteristic.Identify.UUID
            && !!this.getService(Service.AccessoryInformation)?.characteristics.includes(characteristic);
    }
    /**
     * @returns a promise resolving once the identification is done, rejecting with the {@link HAPStatus} to answer otherwise.
     */
    handlePairedIdentify(characteristic) {
        return new Promise((resolve, reject) => {
            try {
                this.identificationRequest(true, once((error) => {
                    if (!error) {
                        resolve();
                    }
                    else if (typeof error === 'number') {
                        reject(new HapStatusError(error).hapStatus);
                    }
                    else if (error instanceof HapStatusError) {
                        reject(error.hapStatus);
                    }
                    else {
                        debug('[%s] Received error from identify handler %s', this.displayName, error.stack);
                        reject(extractHAPStatusFromError(error));
                    }
                }));
            }
            catch (error) {
                this.sendCharacteristicWarning(characteristic, CharacteristicWarningType.ERROR_MESSAGE, `Unhandled error thrown inside identify handler: ${errorMessage(error)}`);
                reject(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
            }
        });
    }
    addService(serviceParam, ...constructorArgs) {
        // service might be a constructor like `Service.AccessoryInformation` instead of an instance
        // of Service. Coerce if necessary.
        const service = typeof serviceParam === 'function'
            ? new serviceParam(constructorArgs[0], constructorArgs[1], constructorArgs[2])
            : serviceParam;
        // check for UUID+subtype conflict
        for (const existing of this.services) {
            if (existing.UUID === service.UUID) {
                // OK we have two Services with the same UUID. Check that each defines a `subtype` property and that each is unique.
                if (!service.subtype) {
                    throw new Error(`Cannot add a Service with the same UUID '${existing.UUID}' as another Service in this Accessory without also defining a unique 'subtype' property.`);
                }
                if (service.subtype === existing.subtype) {
                    throw new Error(`Cannot add a Service with the same UUID '${existing.UUID}' and subtype '${existing.subtype}' as another Service in this Accessory.`);
                }
            }
        }
        if (this.services.length >= MAX_SERVICES) {
            throw new Error(`Cannot add more than ${MAX_SERVICES} services to a single accessory!`);
        }
        this.services.push(service);
        if (service.isPrimaryService) { // check if a primary service was added
            if (this.primaryService !== undefined) {
                this.primaryService.isPrimaryService = false;
            }
            this.primaryService = service;
        }
        if (!this.bridged) {
            this.enqueueConfigurationUpdate();
        }
        else {
            this.emit(AccessoryEventTypes.SERVICE_CONFIGURATION_CHANGE, { service });
        }
        this.setupServiceEventHandlers(service);
        return service;
    }
    removeService(service) {
        const index = this.services.indexOf(service);
        if (index >= 0) {
            this.services.splice(index, 1);
            if (this.primaryService === service) { // check if we are removing our primary service
                this.primaryService = undefined;
            }
            this.removeLinkedService(service); // remove it from linked service entries on the local accessory
            const published = this.getPrimaryAccessory();
            if (published._server && this.aid != null) {
                // a connected client may be subscribed to them, see dropStaleEventRegistrations()
                for (const characteristic of service.characteristics) {
                    if (characteristic.iid != null) {
                        published.removedCharacteristics.set(`${this.aid}.${characteristic.iid}`, characteristic);
                    }
                }
            }
            if (!this.bridged) {
                this.enqueueConfigurationUpdate();
            }
            else {
                this.emit(AccessoryEventTypes.SERVICE_CONFIGURATION_CHANGE, { service });
            }
            service.removeAllListeners();
        }
    }
    removeLinkedService(removed) {
        for (const service of this.services) {
            service.removeLinkedService(removed);
        }
    }
    getService(name) {
        for (const service of this.services) {
            if (typeof name === 'string') {
                if (service.displayName === name || service.name === name || service.subtype === name) {
                    return service;
                }
            }
            else if (typeof name === 'function' && ((name.UUID === service.UUID) || (service instanceof name))) {
                return service;
            }
        }
        return undefined;
    }
    getServiceById(uuid, subType) {
        for (const service of this.services) {
            if (typeof uuid === 'string') {
                if ((service.displayName === uuid || service.name === uuid) && service.subtype === subType) {
                    return service;
                }
            }
            else if (typeof uuid === 'function' && ((uuid.UUID === service.UUID) || (service instanceof uuid)) && service.subtype === subType) {
                return service;
            }
        }
        return undefined;
    }
    /**
     * Returns the bridging accessory if this accessory is bridged.
     * Otherwise, returns itself.
     *
     * @returns the primary accessory
     */
    getPrimaryAccessory = () => {
        return (this.bridged && this.bridge) || this;
    };
    addBridgedAccessory(accessory, deferUpdate = false) {
        if (accessory._isBridge || accessory === this) {
            throw new Error('Illegal state: either trying to bridge a bridge or trying to bridge itself!');
        }
        if (accessory.initialized) {
            throw new Error('Tried to bridge an accessory which was already published once!');
        }
        if (accessory.bridge != null) {
            // this also prevents that we bridge the same accessory twice!
            throw new Error(`Tried to bridge ${accessory.displayName} while it was already bridged by ${accessory.bridge.displayName}`);
        }
        if (this.bridgedAccessories.some(bridgedAccessory => bridgedAccessory.UUID === accessory.UUID)) {
            // both would get the same accessory id, and HomeKit refuses an accessory database with a repeated id
            throw new Error(`Cannot bridge ${accessory.displayName}: an accessory with the same UUID (${accessory.UUID}) is already bridged`);
        }
        if (this.bridgedAccessories.length >= MAX_ACCESSORIES) {
            throw new Error(`Cannot Bridge more than ${MAX_ACCESSORIES} Accessories`);
        }
        // listen for changes in ANY characteristics of ANY services on this Accessory
        const listeners = {
            characteristicChange: change => this.handleCharacteristicChangeEvent(accessory, change.service, change),
            configurationChange: this.enqueueConfigurationUpdate.bind(this),
            characteristicWarning: this.handleCharacteristicWarning.bind(this),
        };
        accessory.on(AccessoryEventTypes.SERVICE_CHARACTERISTIC_CHANGE, listeners.characteristicChange);
        accessory.on(AccessoryEventTypes.SERVICE_CONFIGURATION_CHANGE, listeners.configurationChange);
        accessory.on(AccessoryEventTypes.CHARACTERISTIC_WARNING, listeners.characteristicWarning);
        this.bridgedAccessoryListeners.set(accessory, listeners);
        accessory.bridged = true;
        accessory.bridge = this;
        this.bridgedAccessories.push(accessory);
        this.controllerStorage.linkAccessory(accessory); // init controllers of bridged accessory
        if (!deferUpdate) {
            this.enqueueConfigurationUpdate();
        }
        return accessory;
    }
    addBridgedAccessories(accessories) {
        for (const accessory of accessories) {
            this.addBridgedAccessory(accessory, true);
        }
        this.enqueueConfigurationUpdate();
    }
    removeBridgedAccessory(accessory, deferUpdate = false) {
        const accessoryIndex = this.bridgedAccessories.indexOf(accessory);
        if (accessoryIndex === -1) {
            throw new Error('Cannot find the bridged Accessory to remove.');
        }
        this.bridgedAccessories.splice(accessoryIndex, 1);
        if (this._server && accessory.aid != null) {
            // connected clients stay subscribed to the removed accessory's ids, which a replacement under the same UUID gets again
            for (const iid of this._server.disableEventNotificationsForAccessory(accessory.aid)) {
                accessory.getCharacteristicByIID(iid)?.unsubscribe();
            }
        }
        accessory.bridged = false;
        accessory.bridge = undefined;
        accessory.permsQuarantined = false; // a later bridge starts from a clean slate and re-evaluates the accessory itself
        // only the listeners this bridge added: the others belong to whoever created the accessory, and it may be bridged again
        const listeners = this.bridgedAccessoryListeners.get(accessory);
        if (listeners) {
            accessory.removeListener(AccessoryEventTypes.SERVICE_CHARACTERISTIC_CHANGE, listeners.characteristicChange);
            accessory.removeListener(AccessoryEventTypes.SERVICE_CONFIGURATION_CHANGE, listeners.configurationChange);
            accessory.removeListener(AccessoryEventTypes.CHARACTERISTIC_WARNING, listeners.characteristicWarning);
            this.bridgedAccessoryListeners.delete(accessory);
        }
        this.controllerStorage.unlinkAccessory(accessory);
        if (!deferUpdate) {
            this.enqueueConfigurationUpdate();
        }
    }
    removeBridgedAccessories(accessories) {
        for (const accessory of accessories) {
            this.removeBridgedAccessory(accessory, true);
        }
        this.enqueueConfigurationUpdate();
    }
    removeAllBridgedAccessories() {
        for (let i = this.bridgedAccessories.length - 1; i >= 0; i--) {
            this.removeBridgedAccessory(this.bridgedAccessories[i], true);
        }
        this.enqueueConfigurationUpdate();
    }
    getCharacteristicByIID(iid) {
        for (const service of this.services) {
            const characteristic = service.getCharacteristicByIID(iid);
            if (characteristic) {
                return characteristic;
            }
        }
        return undefined;
    }
    getAccessoryByAID(aid) {
        if (this.aid === aid) {
            return this;
        }
        return this.bridgedAccessories.find(value => value.aid === aid);
    }
    findCharacteristic(aid, iid) {
        const accessory = this.getAccessoryByAID(aid);
        return accessory && accessory.getCharacteristicByIID(iid);
    }
    /**
     * The characteristic a request of a controller may reach. A bridged accessory which is excluded from the accessory database for
     * its permissions (see {@link servedBridgedAccessories}) has no characteristic for a controller: HomeKit was told it is gone,
     * so a read, a write or a subscription to it is answered like one for an id which does not exist.
     *
     * Only for the requests of a controller. {@link findCharacteristic} still finds the characteristic, which is needed to end a
     * subscription made before the accessory was excluded once the connection closes.
     */
    findServedCharacteristic(aid, iid) {
        const accessory = this.getAccessoryByAID(aid);
        if (!accessory || (accessory !== this && accessory.findPermsViolation())) {
            return undefined;
        }
        return accessory.getCharacteristicByIID(iid);
    }
    /**
     * This method is used to set up a new Controller for this accessory. See {@link Controller} for a more detailed
     * explanation what a Controller is and what it is capable of.
     *
     * The controller can be passed as an instance of the class or as a constructor (without any necessary parameters)
     * for a new Controller.
     * Only one Controller of a given {@link ControllerIdentifier} can be configured for a given Accessory.
     *
     * When called, it will be checked if there are any services and persistent data the Controller (for the given
     * {@link ControllerIdentifier}) can be restored from. Otherwise, the Controller will be created with new services.
     *
     *
     * @param controllerConstructor - The Controller instance or constructor to the Controller with no required arguments.
     */
    configureController(controllerConstructor) {
        const controller = typeof controllerConstructor === 'function'
            ? new controllerConstructor() // any custom constructor arguments should be passed before using .bind(...)
            : controllerConstructor;
        const id = controller.controllerId();
        if (this.controllers[id]) {
            throw new Error(`A Controller with the type/id '${id}' was already added to the accessory ${this.displayName}`);
        }
        const serializedControllers = this.serializedControllers;
        const savedServiceMap = serializedControllers?.[id];
        let serviceMap;
        if (serializedControllers && savedServiceMap) { // we found data to restore from
            const clonedServiceMap = clone(savedServiceMap);
            const updatedServiceMap = controller.initWithServices(savedServiceMap); // init controller with existing services
            serviceMap = updatedServiceMap || savedServiceMap; // initWithServices could return an updated serviceMap, otherwise just use the existing one
            if (updatedServiceMap) { // controller returned a ServiceMap and thus signaled an updated set of services
                // clonedServiceMap is altered by this method, should not be touched again after this call (for the future people)
                this.handleUpdatedControllerServiceMap(clonedServiceMap, updatedServiceMap);
            }
            controller.configureServices(); // let the controller setup all its handlers
            // remove serialized data from our dictionary:
            delete serializedControllers[id];
            if (Object.entries(serializedControllers).length === 0) {
                this.serializedControllers = undefined;
            }
        }
        else {
            serviceMap = controller.constructServices(); // let the controller create its services
            controller.configureServices(); // let the controller setup all its handlers
            Object.values(serviceMap).forEach((service) => {
                if (service && !this.services.includes(service)) {
                    this.addService(service);
                }
            });
        }
        // --- init handlers and setup context ---
        const context = {
            controller,
            serviceMap,
        };
        if (isSerializableController(controller)) {
            this.controllerStorage.trackController(controller);
        }
        this.controllers[id] = context;
        if (controller instanceof CameraController) { // save CameraController for Snapshot handling
            this.activeCameraController = controller;
        }
    }
    /**
     * This method will remove a given Controller from this accessory.
     * The controller object will be restored to its initial state.
     * Event handlers which the plugin added to an adaptive lighting or remote controller stay on that object.
     * The camera controller (and the doorbell controller) removes every event handler set up on it.
     *
     * @param controller - The controller which should be removed from the accessory.
     */
    removeController(controller) {
        const id = controller.controllerId();
        const storedController = this.controllers[id];
        if (storedController) {
            if (storedController.controller !== controller) {
                throw new Error(`[${this.displayName}] tried removing a controller with the id/type '${id}' though provided controller isn't the same instance that is registered!`);
            }
            if (isSerializableController(controller)) {
                // this will reset the state change delegate before we call handleControllerRemoved()
                this.controllerStorage.untrackController(controller);
            }
            if (controller.handleFactoryReset) {
                controller.handleFactoryReset();
            }
            controller.handleControllerRemoved();
            delete this.controllers[id];
            if (this.activeCameraController === controller) {
                this.activeCameraController = undefined;
            }
            Object.values(storedController.serviceMap).forEach((service) => {
                if (service) {
                    this.removeService(service);
                }
            });
        }
        if (this.serializedControllers) {
            delete this.serializedControllers[id];
        }
    }
    handleAccessoryUnpairedForControllers() {
        for (const context of Object.values(this.controllers)) {
            const controller = context.controller;
            if (controller.handleFactoryReset) { // handleFactoryReset is optional for a controller
                controller.handleFactoryReset();
            }
            if (isSerializableController(controller)) {
                this.controllerStorage.purgeControllerData(controller);
            }
        }
    }
    handleUpdatedControllerServiceMap(originalServiceMap, updatedServiceMap) {
        updatedServiceMap = clone(updatedServiceMap); // clone it so we can alter it
        Object.keys(originalServiceMap).forEach((name) => {
            const service = originalServiceMap[name];
            const updatedService = updatedServiceMap[name];
            if (service && updatedService) { // we check all names contained in both ServiceMaps for changes
                delete originalServiceMap[name]; // delete from original ServiceMap, so it will only contain deleted services at the end
                delete updatedServiceMap[name]; // delete from updated ServiceMap, so it will only contain added services at the end
                if (service !== updatedService) {
                    this.removeService(service);
                    this.addService(updatedService);
                }
            }
        });
        // now originalServiceMap contains only deleted services and updateServiceMap only added services
        Object.values(originalServiceMap).forEach((service) => {
            if (service) {
                this.removeService(service);
            }
        });
        Object.values(updatedServiceMap).forEach((service) => {
            if (service) {
                this.addService(service);
            }
        });
    }
    setupURI() {
        if (this._setupURI) {
            return this._setupURI;
        }
        assert(!!this._accessoryInfo, 'Cannot generate setupURI on an accessory that isn\'t published yet!');
        const buffer = Buffer.alloc(8);
        let value_low = parseInt(this._accessoryInfo.pincode.replace(/-/g, ''), 10);
        const value_high = this._accessoryInfo.category >> 1;
        value_low |= 1 << 28; // Supports IP;
        buffer.writeUInt32BE(value_low, 4);
        if (this._accessoryInfo.category & 1) {
            buffer[4] = buffer[4] | 1 << 7;
        }
        buffer.writeUInt32BE(value_high, 0);
        let encodedPayload = (buffer.readUInt32BE(4) + (buffer.readUInt32BE(0) * 0x100000000)).toString(36).toUpperCase();
        if (encodedPayload.length !== 9) {
            for (let i = 0; i <= 9 - encodedPayload.length; i++) {
                encodedPayload = `0${encodedPayload}`;
            }
        }
        this._setupURI = `X-HM://${encodedPayload}${this._setupID}`;
        return this._setupURI;
    }
    /**
     * Searches this accessory for the first characteristic whose permissions HomeKit would reject, ignoring any bridged accessories (each one is asked
     * about itself). The permissions are read from the model on every call rather than remembered, because a plugin can assign `props.perms` directly at
     * any time, which reaches neither {@link Characteristic.setProps} nor any event.
     *
     * @returns the offending characteristic and its service, or undefined if every characteristic on this accessory is well-formed.
     */
    findPermsViolation() {
        for (const service of this.services) {
            for (const characteristic of service.characteristics) {
                if (!isValidPerms(characteristic.props.perms)) {
                    return { characteristic, service };
                }
            }
        }
        return undefined;
    }
    /**
     * Describes a permissions violation to the plugin author: which accessory, which service, which characteristic, and the array that was rejected. The
     * publish failure and the quarantine warning report the same fault at different boundaries, so they share this text and supply only the phrase that
     * says what happened as a result.
     *
     * @param violation - the violation as returned by {@link findPermsViolation}.
     * @param disposition - what became of this accessory, phrased to follow its name.
     */
    permsViolationMessage(violation, disposition) {
        const serviceName = violation.service.displayName || violation.service.constructor.name;
        return `HAP-NodeJS: accessory '${this.displayName}' ${disposition}. Service '${serviceName}' (${violation.service.UUID}), `
            + `characteristic '${violation.characteristic.displayName}' (${violation.characteristic.UUID}) contains invalid permissions: `
            + `${describePerms(violation.characteristic.props.perms)}`;
    }
    /**
     * Returns the bridged accessories fit to be served, excluding any whose characteristic permissions HomeKit would reject. Both representation builders
     * go through here, so the accessory database we hand out and the configuration we hash agree by construction, whatever put the malformed permissions
     * into the model.
     *
     * The exclusion is presentation-level and reversible. A quarantined accessory keeps its place in {@link bridgedAccessories}, its aid, its cached
     * identifiers and its context, so correcting the permissions restores it exactly where it was, under the same identity HomeKit knew it by.
     */
    servedBridgedAccessories() {
        const served = [];
        for (const accessory of this.bridgedAccessories) {
            const violation = accessory.findPermsViolation();
            if (violation) {
                if (!accessory.permsQuarantined) {
                    accessory.permsQuarantined = true;
                    accessory.sendCharacteristicWarning(violation.characteristic, CharacteristicWarningType.ERROR_MESSAGE, accessory.permsViolationMessage(violation, 'is excluded from the accessory database until its permissions are corrected'));
                    /* The configuration this accessory contributed has just disappeared from what we serve, so the configuration number has to move. Enqueueing
                     * from inside a representation build is safe and terminates: the build that observes a transition records it before returning, so the
                     * debounced pass that follows sees a settled state, hashes it, and enqueues nothing further.
                     */
                    this.enqueueConfigurationUpdate();
                }
                continue;
            }
            if (accessory.permsQuarantined) {
                accessory.permsQuarantined = false;
                this.enqueueConfigurationUpdate();
            }
            served.push(accessory);
        }
        return served;
    }
    /**
     * This method is called right before the accessory is published. It should be used to check for common
     * mistakes in the Accessory structure, which may lead to HomeKit rejecting the accessory when pairing.
     * If it is called on a bridge it will call this method for all bridged accessories.
     */
    validateAccessory(mainAccessory) {
        const service = this.getService(Service.AccessoryInformation);
        if (!service) {
            console.log(`HAP-NodeJS WARNING: The accessory '${this.displayName}' is getting published without an AccessoryInformation service. `
                + 'This might prevent the accessory from being added to the Home app or lead to the accessory being unresponsive!');
        }
        else {
            const checkValue = (name, value) => {
                if (!value) {
                    console.log(`HAP-NodeJS WARNING: The accessory '${this.displayName}' is getting published with the characteristic '${name}'`
                        + ' (of the AccessoryInformation service) not having a value set. '
                        + 'This might prevent the accessory from being added to the Home App or leading to the accessory being unresponsive!');
                }
            };
            checkName(this.displayName, 'Name', service.getCharacteristic(Characteristic.Name).value);
            checkValue('FirmwareRevision', service.getCharacteristic(Characteristic.FirmwareRevision).value);
            checkValue('Manufacturer', service.getCharacteristic(Characteristic.Manufacturer).value);
            checkValue('Model', service.getCharacteristic(Characteristic.Model).value);
            checkValue('Name', service.getCharacteristic(Characteristic.Name).value);
            checkValue('SerialNumber', service.getCharacteristic(Characteristic.SerialNumber).value);
        }
        if (mainAccessory) {
            // the main accessory which is advertised via bonjour must have a name with length <= 63 (limitation of DNS FQDN names)
            assert(Buffer.from(this.displayName, 'utf8').length <= 63, 'Accessory displayName cannot be longer than 63 bytes!');
        }
        // any accessories we are bridging are validated the same way; the list is empty for anything that is not a bridge
        this.bridgedAccessories.forEach(accessory => accessory.validateAccessory());
    }
    /**
     * Assigns aid/iid to ourselves, any Accessories we are bridging, and all associated Services+Characteristics. Uses
     * the provided identifierCache to keep IDs stable.
     * @private
     */
    _assignIDs(identifierCache) {
        // if we are responsible for our own identifierCache, start the expiration process
        // also check whether we want to have an expiration process
        if (this._identifierCache && this.shouldPurgeUnusedIDs) {
            this._identifierCache.startTrackingUsage();
        }
        if (this.bridged) {
            // This Accessory is bridged, so it must have an aid > 1. Use the provided identifierCache to
            // fetch or assign one based on our UUID.
            this.aid = identifierCache.getAID(this.UUID);
        }
        else {
            // Since this Accessory is the server (as opposed to any Accessories that may be bridged behind us),
            // we must have aid = 1
            this.aid = 1;
        }
        for (const service of this.services) {
            if (this._isBridge) {
                service._assignIDs(identifierCache, this.UUID, 2000000000);
            }
            else {
                service._assignIDs(identifierCache, this.UUID);
            }
        }
        // now assign IDs for any Accessories we are bridging
        for (const accessory of this.bridgedAccessories) {
            accessory._assignIDs(identifierCache);
        }
        // expire any now-unused cache keys (for Accessories, Services, or Characteristics
        // that have been removed since the last call to assignIDs())
        if (this._identifierCache) {
            // Check whether we want to purge the unused ids
            if (this.shouldPurgeUnusedIDs) {
                this._identifierCache.stopTrackingUsageAndExpireUnused();
            }
            // Save in case we have new ones
            this._identifierCache.save();
        }
    }
    disableUnusedIDPurge() {
        this.shouldPurgeUnusedIDs = false;
    }
    enableUnusedIDPurge() {
        this.shouldPurgeUnusedIDs = true;
    }
    /**
     * Manually purge the unused ids if you like, comes in handy
     * when you have disabled auto purge, so you can do it manually
     */
    purgeUnusedIDs() {
        // Cache the state of the purge mechanism and set it to true
        const oldValue = this.shouldPurgeUnusedIDs;
        this.shouldPurgeUnusedIDs = true;
        // Reassign all ids
        this._assignIDs(this._identifierCache);
        // Revert the purge mechanism state
        this.shouldPurgeUnusedIDs = oldValue;
    }
    /**
     * Returns a JSON representation of this accessory suitable for delivering to HAP clients.
     */
    async toHAP(connection, contactGetHandlers = true) {
        assert(this.aid, `aid cannot be undefined for accessory '${this.displayName}'`);
        assert(this.services.length, `accessory '${this.displayName}' does not have any services!`);
        const accessory = {
            aid: this.aid,
            services: await Promise.all(this.services.map(service => service.toHAP(connection, contactGetHandlers))),
        };
        const accessories = [accessory];
        if (!this.bridged) {
            accessories.push(...await Promise.all(this.servedBridgedAccessories()
                .map(accessory => accessory.toHAP(connection, contactGetHandlers).then(value => value[0]))));
        }
        return accessories;
    }
    /**
     * Returns a JSON representation of this accessory without characteristic values.
     */
    internalHAPRepresentation(assignIds = true) {
        if (assignIds) {
            this._assignIDs(this._identifierCache); // make sure our aid/iid's are all assigned
        }
        assert(this.aid, `aid cannot be undefined for accessory '${this.displayName}'`);
        assert(this.services.length, `accessory '${this.displayName}' does not have any services!`);
        const accessory = {
            aid: this.aid,
            services: this.services.map(service => service.internalHAPRepresentation()),
        };
        const accessories = [accessory];
        if (!this.bridged) {
            for (const accessory of this.servedBridgedAccessories()) {
                accessories.push(accessory.internalHAPRepresentation(false)[0]);
            }
        }
        return accessories;
    }
    /**
     * Publishes this accessory on the local network for iOS clients to communicate with.
     * - `info.username` - formatted as a MAC address, like `CC:22:3D:E3:CE:F6`, of this accessory.
     *   Must be globally unique from all Accessories on your local network.
     * - `info.pincode` - the 8-digit pin code for clients to use when pairing this Accessory.
     *   Must be formatted as a string like `031-45-154`.
     * - `info.category` - one of the values of the {@link Categories} enum, like `Categories.SWITCH`.
     *   This is a hint to iOS clients about what "type" of Accessory this represents, so
     *   that for instance an appropriate icon can be drawn for the user while adding a
     *   new Accessory.
     * @param info - Required info for publishing.
     * @param allowInsecureRequest - Will allow unencrypted and unauthenticated access to the http server
     */
    async publish(info, allowInsecureRequest) {
        this.configurationUpdateSuspended = false;
        if (this.bridged) {
            throw new Error(`Can't publish an accessory which is bridged by another accessory. Bridged by ${this.bridge?.displayName}`);
        }
        /* Bridged accessories with malformed permissions are quarantined at the serving boundary, but the accessory being published is the root of its own
         * accessory database and has nowhere to be quarantined to. HomeKit would reject the whole database, so we refuse here instead, in the caller's stack.
         */
        const violation = this.findPermsViolation();
        if (violation) {
            throw new Error(this.permsViolationMessage(violation, 'cannot be published'));
        }
        let service = this.getService(Service.ProtocolInformation);
        if (!service) {
            service = this.addService(Service.ProtocolInformation); // add the protocol information service to the primary accessory
        }
        service.setCharacteristic(Characteristic.Version, CiaoAdvertiser.protocolVersionService);
        hksvDebug('[%s] publish: UUID=%s lastKnownUsername=%s newUsername=%s', this.displayName, this.UUID, this.lastKnownUsername, info.username);
        if (this.lastKnownUsername && this.lastKnownUsername !== info.username) { // username changed since last publish
            hksvDebug('[%s] publish: wiping data for previous username %s', this.displayName, this.lastKnownUsername);
            Accessory.cleanupAccessoryData(this.lastKnownUsername); // delete old Accessory data
        }
        if (!this.initialized && (info.addIdentifyingMaterial ?? true)) {
            // adding some identifying material to our displayName if it's our first publish() call
            this.displayName = `${this.displayName} ${crypto.createHash('sha512')
                .update(info.username, 'utf8')
                .digest('hex')
                .slice(0, 4)
                .toUpperCase()}`;
            this.getService(Service.AccessoryInformation).updateCharacteristic(Characteristic.Name, this.displayName);
        }
        // attempt to load existing AccessoryInfo from disk
        this._accessoryInfo = AccessoryInfo.load(info.username);
        // if we don't have one, create a new one.
        if (!this._accessoryInfo) {
            debug('[%s] Creating new AccessoryInfo for our HAP server', this.displayName);
            this._accessoryInfo = AccessoryInfo.create(info.username);
        }
        if (info.setupID) {
            this._setupID = info.setupID;
        }
        else if (this._accessoryInfo.setupID === undefined || this._accessoryInfo.setupID === '') {
            this._setupID = Accessory._generateSetupID();
        }
        else {
            this._setupID = this._accessoryInfo.setupID;
        }
        this._accessoryInfo.setupID = this._setupID;
        this._setupURI = undefined; // built from the pincode, the category and the setup id, which may all differ from the last publish
        // make sure we have up-to-date values in AccessoryInfo, then save it in case they changed (or if we just created it)
        this._accessoryInfo.displayName = this.displayName;
        this._accessoryInfo.model = this.getService(Service.AccessoryInformation).getCharacteristic(Characteristic.Model).value;
        this._accessoryInfo.category = info.category || Categories.OTHER;
        this._accessoryInfo.pincode = info.pincode;
        this._accessoryInfo.save();
        // create our IdentifierCache, so we can provide clients with stable aid/iid's
        this._identifierCache = IdentifierCache.load(info.username);
        // if we don't have one, create a new one.
        if (!this._identifierCache) {
            debug('[%s] Creating new IdentifierCache', this.displayName);
            this._identifierCache = new IdentifierCache(info.username);
        }
        // If it's a bridge and there are no accessories already assigned to the bridge
        // probably purge is not needed since it's going to delete all the ids
        // of accessories that might be added later. Useful when dynamically adding
        // accessories.
        if (this._isBridge && this.bridgedAccessories.length === 0) {
            this.disableUnusedIDPurge();
            this.controllerStorage.purgeUnidentifiedAccessoryData = false;
        }
        if (!this.initialized) { // controller storage is only loaded from disk the first time we publish!
            this.controllerStorage.load(info.username); // initializing controller data
        }
        // assign aid/iid
        this._assignIDs(this._identifierCache);
        // get our accessory information in HAP format and determine if our configuration (that is, our
        // Accessories/Services/Characteristics) has changed since the last time we were published. make
        // sure to omit actual values since these are not part of the "configuration".
        const config = this.internalHAPRepresentation(false);
        // TODO queue this check until about 5 seconds after startup, allowing some last changes after the publish call
        //   without constantly incrementing the current config number
        this._accessoryInfo.checkForCurrentConfigurationNumberIncrement(config, true);
        this.validateAccessory(true);
        // create our Advertiser which broadcasts our presence over mdns
        const parsed = Accessory.parseBindOption(info);
        // a variable of our own: the object belongs to the caller, who may publish with it again
        let advertiser = info.advertiser ?? MDNSAdvertiser.CIAO;
        const unpublishCount = this.unpublishCount;
        const unavailable = (advertiser === MDNSAdvertiser.AVAHI && !await AvahiAdvertiser.isAvailable())
            || (advertiser === MDNSAdvertiser.RESOLVED && !await ResolvedAdvertiser.isAvailable());
        // unpublish() or destroy() was called while we waited: starting the server now would undo it
        if (this.unpublishCount !== unpublishCount) {
            if (!this._accessoryInfo) {
                throw new Error(`[${this.displayName}] The accessory was destroyed while it was being published`);
            }
            return;
        }
        if (unavailable) {
            console.error(`[${this.displayName}] The selected advertiser, "${advertiser}", isn't available on this platform. `
                + `Reverting to "${MDNSAdvertiser.CIAO}"`);
            advertiser = MDNSAdvertiser.CIAO;
        }
        switch (advertiser) {
            case MDNSAdvertiser.CIAO:
                this._advertiser = new CiaoAdvertiser(this._accessoryInfo, {
                    interface: parsed.advertiserAddress,
                }, {
                    restrictedAddresses: parsed.serviceRestrictedAddress,
                    disabledIpv6: parsed.serviceDisableIpv6,
                });
                break;
            case MDNSAdvertiser.BONJOUR:
                this._advertiser = new BonjourHAPAdvertiser(this._accessoryInfo, {
                    restrictedAddresses: parsed.serviceRestrictedAddress,
                    disabledIpv6: parsed.serviceDisableIpv6,
                });
                break;
            case MDNSAdvertiser.AVAHI:
                this._advertiser = new AvahiAdvertiser(this._accessoryInfo);
                break;
            case MDNSAdvertiser.RESOLVED:
                this._advertiser = new ResolvedAdvertiser(this._accessoryInfo);
                break;
            default:
                throw new Error(`Unsupported advertiser setting: '${advertiser}'`);
        }
        this._advertiser.on(AdvertiserEvent.UPDATED_NAME, (name) => {
            this.displayName = name;
            if (this._accessoryInfo) {
                this._accessoryInfo.displayName = name;
                this._accessoryInfo.save();
            }
            // bonjour service name MUST match the name in the accessory information service
            this.getService(Service.AccessoryInformation)
                .updateCharacteristic(Characteristic.Name, name);
        });
        // create our HAP server which handles all communication between iOS devices and us
        this._server = new HAPServer(this._accessoryInfo);
        this._server.allowInsecureRequest = !!allowInsecureRequest;
        this._server.on(HAPServerEventTypes.LISTENING, this.onListening.bind(this));
        this._server.on(HAPServerEventTypes.IDENTIFY, this.identificationRequest.bind(this, false));
        this._server.on(HAPServerEventTypes.PAIR, this.handleInitialPairSetupFinished.bind(this));
        this._server.on(HAPServerEventTypes.ADD_PAIRING, this.handleAddPairing.bind(this));
        this._server.on(HAPServerEventTypes.REMOVE_PAIRING, this.handleRemovePairing.bind(this));
        this._server.on(HAPServerEventTypes.LIST_PAIRINGS, this.handleListPairings.bind(this));
        this._server.on(HAPServerEventTypes.ACCESSORIES, this.handleAccessories.bind(this));
        this._server.on(HAPServerEventTypes.GET_CHARACTERISTICS, this.handleGetCharacteristics.bind(this));
        this._server.on(HAPServerEventTypes.SET_CHARACTERISTICS, this.handleSetCharacteristics.bind(this));
        this._server.on(HAPServerEventTypes.CONNECTION_CLOSED, this.handleHAPConnectionClosed.bind(this));
        this._server.on(HAPServerEventTypes.REQUEST_RESOURCE, this.handleResource.bind(this));
        this._server.listen(info.port, parsed.serverAddress);
        this.initialized = true;
    }
    /**
     * Removes this Accessory from the local network
     * Accessory object will no longer be valid after invoking this method
     * Trying to invoke publish() on the object will result in undefined behavior
     */
    destroy() {
        const promise = this.unpublish();
        if (this._accessoryInfo) {
            Accessory.cleanupAccessoryData(this._accessoryInfo.username);
            this._accessoryInfo = undefined;
            this._identifierCache = undefined;
            this.controllerStorage.cancelQueuedSave(); // it would write the file again which was just removed
            this.controllerStorage = new ControllerStorage(this);
        }
        this.removeAllListeners();
        return promise;
    }
    async unpublish() {
        this.unpublishCount++; // cancels a publish() which is still checking its advertiser
        this.cancelConfigurationUpdate();
        this.controllerStorage.cancelPendingSave();
        if (this._server) {
            this._server.destroy();
            this._server = undefined;
        }
        if (this._advertiser) {
            await this._advertiser.destroy();
            this._advertiser = undefined;
        }
    }
    enqueueConfigurationUpdate(timeout = 1000) {
        if (this.configurationUpdateSuspended || this.configurationChangeDebounceTimeout) {
            return;
        }
        this.configurationChangeDebounceTimeout = setTimeout(() => {
            this.configurationChangeDebounceTimeout = undefined;
            if (!this._advertiser)
                return;
            // the advertiser is still set while unpublish() waits for its goodbye
            if (this._advertiser) {
                try {
                    const config = this.internalHAPRepresentation();
                    this.dropStaleEventRegistrations();
                    if (this._accessoryInfo?.checkForCurrentConfigurationNumberIncrement(config)) {
                        this.configurationAdvertisementPending = true;
                    }
                    if (this.configurationAdvertisementPending) {
                        this._advertiser.updateAdvertisement();
                        this.configurationAdvertisementPending = false;
                    }
                    if (this.configurationRetryDelay) {
                        this.reportConfigurationPersistence('Configuration storage recovered; current configuration saved and advertised');
                    }
                    this.configurationRetryDelay = 0;
                    this.configurationWarningTime = undefined;
                }
                catch (error) {
                    const recoverable = ['ENOSPC', 'EDQUOT', 'EIO', 'EROFS', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE', 'EBUSY'];
                    if (!recoverable.includes(error?.code))
                        throw error;
                    this.configurationRetryDelay = Math.min(this.configurationRetryDelay ? this.configurationRetryDelay * 2 : 5000, 60000);
                    const now = Date.now();
                    if (this.configurationWarningTime === undefined || now - this.configurationWarningTime >= 300000) {
                        this.reportConfigurationPersistence(`Configuration storage unavailable (${error.code}); changes are pending, retrying in ${this.configurationRetryDelay / 1000}s`);
                        this.configurationWarningTime = now;
                    }
                    this.enqueueConfigurationUpdate(this.configurationRetryDelay);
                }
            }
        }, timeout);
        this.configurationChangeDebounceTimeout.unref();
    }
    reportConfigurationPersistence(message) {
        try {
            console.warn(`[HomeKit Configuration ${this.UUID}] ${message}`);
        }
        catch {
            // configuration recovery must not depend on the host logging sink
        }
    }
    cancelConfigurationUpdate() {
        this.configurationUpdateSuspended = true;
        if (this.configurationChangeDebounceTimeout)
            clearTimeout(this.configurationChangeDebounceTimeout);
        this.configurationChangeDebounceTimeout = undefined;
        this.configurationRetryDelay = 0;
        this.configurationWarningTime = undefined;
        this.configurationAdvertisementPending = false;
    }
    /**
     * Ends the subscriptions of connected clients to characteristics which were removed, with their service or on their own.
     * A client keeps such a registration until it disconnects, and the removed characteristic is never told that nobody listens anymore.
     *
     * Runs after the ids were assigned for a changed configuration, and only while unused ids are purged: the id of a removed
     * characteristic is forgotten then and never handed out again, so the registration can never mean anything again. A service
     * which was removed and added back before this runs has kept its ids, and its subscriptions are left alone.
     */
    dropStaleEventRegistrations() {
        const removed = new Map(this.removedCharacteristics);
        this.removedCharacteristics.clear();
        if (!this._server || !this.shouldPurgeUnusedIDs) {
            return;
        }
        for (const event of this._server.disableStaleEventNotifications((aid, iid) => this.findCharacteristic(aid, iid) !== undefined)) {
            removed.get(event)?.unsubscribe();
        }
    }
    onListening(port, hostname) {
        assert(this._advertiser, 'Advertiser wasn\'t created at onListening!');
        // the HAP server is listening, so we can now start advertising our presence.
        this._advertiser.initPort(port);
        this._advertiser.startAdvertising()
            .then(() => this.emit(AccessoryEventTypes.ADVERTISED))
            .catch((reason) => {
            console.error(`Could not create mDNS advertisement. The HAP-Server won't be discoverable: ${reason}`);
            if (reason.stack) {
                debug(`Detailed error: ${reason.stack}`);
            }
        });
        this.emit(AccessoryEventTypes.LISTENING, port, hostname);
    }
    handleInitialPairSetupFinished(username, publicKey, callback) {
        debug('[%s] Paired with client %s', this.displayName, username);
        if (this._accessoryInfo) {
            this._accessoryInfo.addPairedClient(username, publicKey, PermissionTypes.ADMIN);
            this._accessoryInfo.save();
        }
        // update our advertisement, so it can pick up on the paired status of AccessoryInfo
        if (this._advertiser) {
            this._advertiser.updateAdvertisement();
        }
        callback();
        this.emit(AccessoryEventTypes.PAIRED);
    }
    handleAddPairing(connection, username, publicKey, permission, callback) {
        if (!this._accessoryInfo) {
            callback(TLVErrorCode.UNAVAILABLE);
            return;
        }
        if (!connection.username || !this._accessoryInfo.hasAdminPermissions(connection.username)) {
            callback(TLVErrorCode.AUTHENTICATION);
            return;
        }
        const existingKey = this._accessoryInfo.getClientPublicKey(username);
        if (existingKey) {
            if (!existingKey.equals(publicKey)) {
                callback(TLVErrorCode.UNKNOWN);
                return;
            }
            this._accessoryInfo.updatePermission(username, permission);
        }
        else {
            this._accessoryInfo.addPairedClient(username, publicKey, permission);
        }
        this._accessoryInfo.save();
        // there should be no need to update advertisement
        callback(0);
    }
    handleRemovePairing(connection, username, callback) {
        if (!this._accessoryInfo) {
            callback(TLVErrorCode.UNAVAILABLE);
            return;
        }
        if (!connection.username || !this._accessoryInfo.hasAdminPermissions(connection.username)) {
            callback(TLVErrorCode.AUTHENTICATION);
            return;
        }
        this._accessoryInfo.removePairedClient(connection, username);
        this._accessoryInfo.save();
        callback(0); // first of all ensure the pairing is removed before we advertise availability again
        if (!this._accessoryInfo.paired()) {
            if (this._advertiser) {
                this._advertiser.updateAdvertisement();
            }
            this.emit(AccessoryEventTypes.UNPAIRED);
            this.handleAccessoryUnpairedForControllers();
            for (const accessory of this.bridgedAccessories) {
                accessory.handleAccessoryUnpairedForControllers();
            }
        }
    }
    handleListPairings(connection, callback) {
        if (!this._accessoryInfo) {
            callback(TLVErrorCode.UNAVAILABLE);
            return;
        }
        if (!connection.username || !this._accessoryInfo.hasAdminPermissions(connection.username)) {
            callback(TLVErrorCode.AUTHENTICATION);
            return;
        }
        callback(0, this._accessoryInfo.listPairings());
    }
    handleAccessories(connection, callback) {
        this._assignIDs(this._identifierCache); // make sure our aid/iid's are all assigned
        const now = Date.now();
        const contactGetHandlers = now - this.lastAccessoriesRequest > 5_000; // we query the latest value if last /accessories was more than 5s ago
        this.lastAccessoriesRequest = now;
        this.toHAP(connection, contactGetHandlers).then((value) => {
            callback(undefined, {
                accessories: value,
            });
        }, (reason) => {
            console.error(`[${this.displayName}] /accessories request error with: ${reason.stack}`);
            callback({ httpCode: HAPHTTPCode.INTERNAL_SERVER_ERROR, status: HAPStatus.SERVICE_COMMUNICATION_FAILURE });
        });
    }
    handleGetCharacteristics(connection, request, callback) {
        this.handleCharacteristicRequests(request.ids, 'read', id => this.handleCharacteristicRead(connection, id, request), (error, characteristics) => callback(error, characteristics && { characteristics }));
    }
    /**
     * Runs the handler for every characteristic of a `/characteristics` read or write request, and answers once all of them settled.
     * A handler still running after {@link TIMEOUT_WARNING} is reported as slow. Once {@link TIMEOUT_AFTER_WARNING} more passed, the
     * request is answered without waiting any longer: every characteristic still missing is reported as timed out and answered with
     * {@link HAPStatus.OPERATION_TIMED_OUT}.
     *
     * @param ids - The requested characteristics.
     * @param operation - Whether this is a read or a write, for the warnings and the log.
     * @param handle - Handles a single requested characteristic.
     * @param respond - Called exactly once, with the results in the order they settled, or with the error answering the whole request.
     */
    handleCharacteristicRequests(ids, operation, handle, respond) {
        // both result types have a member which carries nothing but the status
        const statusOnly = (status) => ({ status });
        const characteristics = [];
        const missingCharacteristics = new Map(ids.map(id => [`${id.aid}.${id.iid}`, id]));
        if (missingCharacteristics.size !== ids.length) {
            // if those sizes differ, we have duplicates and can't properly handle that
            respond({ httpCode: HAPHTTPCode.UNPROCESSABLE_ENTITY, status: HAPStatus.INVALID_VALUE_IN_REQUEST });
            return;
        }
        if (ids.length === 0) {
            respond(undefined, characteristics); // nothing to wait for
            return;
        }
        const warnMissing = (slow) => {
            for (const id of missingCharacteristics.values()) {
                const accessory = this.getAccessoryByAID(id.aid);
                const characteristic = accessory?.getCharacteristicByIID(id.iid);
                if (!accessory || !characteristic) {
                    continue;
                }
                const type = operation === 'read'
                    ? (slow ? CharacteristicWarningType.SLOW_READ : CharacteristicWarningType.TIMEOUT_READ)
                    : (slow ? CharacteristicWarningType.SLOW_WRITE : CharacteristicWarningType.TIMEOUT_WRITE);
                const message = slow
                    ? 'was slow to respond!'
                    : 'didn\'t respond at all! Please check that you properly call the callback!';
                accessory.sendCharacteristicWarning(characteristic, type, `The ${operation} handler for the characteristic '${characteristic.displayName}' on the accessory '${accessory.displayName}' ${message}`);
                if (!slow) {
                    characteristics.push({
                        aid: id.aid,
                        iid: id.iid,
                        ...statusOnly(HAPStatus.OPERATION_TIMED_OUT),
                    });
                }
            }
        };
        let timeout = setTimeout(() => {
            warnMissing(true);
            // after a total of 10s we no longer wait for a request to appear and just return status code timeout
            timeout = setTimeout(() => {
                timeout = undefined;
                warnMissing(false);
                missingCharacteristics.clear();
                respond(undefined, characteristics);
            }, Accessory.TIMEOUT_AFTER_WARNING);
            timeout.unref();
        }, Accessory.TIMEOUT_WARNING);
        timeout.unref();
        for (const [name, id] of missingCharacteristics) {
            handle(id).then((value) => {
                return {
                    aid: id.aid,
                    iid: id.iid,
                    ...value,
                };
            }, (reason) => {
                console.error(`[${this.displayName}] ${operation === 'read'
                    ? 'Read'
                    : 'Write'} request for characteristic ${name} encountered an error: ${reason.stack}`);
                return {
                    aid: id.aid,
                    iid: id.iid,
                    ...statusOnly(HAPStatus.SERVICE_COMMUNICATION_FAILURE),
                };
            }).then((value) => {
                if (!timeout) {
                    return; // if timeout is undefined, response was already sent out
                }
                missingCharacteristics.delete(name);
                characteristics.push(value);
                if (missingCharacteristics.size === 0) { // if everything returned send the response
                    clearTimeout(timeout);
                    timeout = undefined;
                    respond(undefined, characteristics);
                }
            });
        }
    }
    async handleCharacteristicRead(connection, id, request) {
        const characteristic = this.findServedCharacteristic(id.aid, id.iid);
        if (!characteristic) {
            debug('[%s] Could not find a Characteristic with aid of %s and iid of %s', this.displayName, id.aid, id.iid);
            return { status: HAPStatus.INVALID_VALUE_IN_REQUEST };
        }
        if (!characteristic.props.perms.includes(Perms.PAIRED_READ)) { // check if read is allowed for this characteristic
            debug('[%s] Tried reading from characteristic which does not allow reading (aid of %s and iid of %s)', this.displayName, id.aid, id.iid);
            return { status: HAPStatus.WRITE_ONLY_CHARACTERISTIC };
        }
        if (characteristic.props.adminOnlyAccess && characteristic.props.adminOnlyAccess.includes(Access.READ)) {
            const accessoryInfo = this._accessoryInfo;
            const username = connection.username;
            if (!accessoryInfo || !username) {
                debug('[%s] Could not verify admin permissions for Characteristic which requires admin permissions for reading (aid of %s and iid of %s)', this.displayName, id.aid, id.iid);
                return { status: HAPStatus.INSUFFICIENT_PRIVILEGES };
            }
            if (!accessoryInfo.hasAdminPermissions(username)) {
                return { status: HAPStatus.INSUFFICIENT_PRIVILEGES };
            }
        }
        return characteristic.handleGetRequest(connection).then((value) => {
            value = formatOutgoingCharacteristicValue(value, characteristic.props);
            debug('[%s] Got Characteristic "%s" value: "%s"', this.displayName, characteristic.displayName, loggableValue(characteristic, value));
            const data = {
                value: value ?? null,
            };
            if (request.includeMeta) {
                data.format = characteristic.props.format;
                data.unit = characteristic.props.unit;
                data.minValue = characteristic.props.minValue;
                data.maxValue = characteristic.props.maxValue;
                data.minStep = characteristic.props.minStep;
                data.maxLen = characteristic.props.maxLen || characteristic.props.maxDataLen;
            }
            if (request.includePerms) {
                data.perms = characteristic.props.perms;
            }
            if (request.includeType) {
                data.type = toShortForm(characteristic.UUID);
            }
            if (request.includeEvent) {
                data.ev = connection.hasEventNotifications(id.aid, id.iid);
            }
            return data;
        }, (reason) => {
            debug('[%s] Error getting value for characteristic "%s": %s', this.displayName, characteristic.displayName, HAPStatus[reason]);
            return { status: reason };
        });
    }
    handleSetCharacteristics(connection, writeRequest, callback) {
        if (debug.enabled) { // the request can be large, so only serialize it when it gets logged
            // the values are printed per characteristic below, where a TLV8 value (which can hold stream keys) is left out
            debug('[%s] Processing characteristic set: %s', this.displayName, JSON.stringify(writeRequest, (key, value) => key === 'value'
                ? '<value>'
                : value));
        }
        let writeState = WriteRequestState.REGULAR_REQUEST;
        if (writeRequest.pid !== undefined) { // check for timed writes
            if (connection.timedWritePid === writeRequest.pid) {
                writeState = WriteRequestState.TIMED_WRITE_AUTHENTICATED;
                clearTimeout(connection.timedWriteTimeout);
                connection.timedWritePid = undefined;
                connection.timedWriteTimeout = undefined;
                debug('[%s] Timed write request got acknowledged for pid %d', this.displayName, writeRequest.pid);
            }
            else {
                writeState = WriteRequestState.TIMED_WRITE_REJECTED;
                debug('[%s] TTL for timed write request has probably expired for pid %d', this.displayName, writeRequest.pid);
            }
        }
        this.handleCharacteristicRequests(writeRequest.characteristics, 'write', data => this.handleCharacteristicWrite(connection, data, writeState), (error, characteristics) => callback(error, characteristics && { characteristics }));
    }
    async handleCharacteristicWrite(connection, data, writeState) {
        const characteristic = this.findServedCharacteristic(data.aid, data.iid);
        if (!characteristic) {
            debug('[%s] Could not find a Characteristic with aid of %s and iid of %s', this.displayName, data.aid, data.iid);
            return { status: HAPStatus.INVALID_VALUE_IN_REQUEST };
        }
        if (writeState === WriteRequestState.TIMED_WRITE_REJECTED) {
            return { status: HAPStatus.INVALID_VALUE_IN_REQUEST };
        }
        if (data.ev == null && data.value == null) {
            return { status: HAPStatus.INVALID_VALUE_IN_REQUEST };
        }
        if (data.ev != null) { // register/unregister event notifications
            if (!characteristic.props.perms.includes(Perms.NOTIFY)) { // check if notify is allowed for this characteristic
                debug('[%s] Tried %s notifications for Characteristic which does not allow notify (aid of %s and iid of %s)', this.displayName, data.ev ? 'enabling' : 'disabling', data.aid, data.iid);
                return { status: HAPStatus.NOTIFICATION_NOT_SUPPORTED };
            }
            if (characteristic.props.adminOnlyAccess && characteristic.props.adminOnlyAccess.includes(Access.NOTIFY)) {
                const accessoryInfo = this._accessoryInfo;
                const username = connection.username;
                if (!accessoryInfo || !username) {
                    debug('[%s] Could not verify admin permissions for Characteristic which requires admin permissions for notify (aid of %s and iid of %s)', this.displayName, data.aid, data.iid);
                    return { status: HAPStatus.INSUFFICIENT_PRIVILEGES };
                }
                if (!accessoryInfo.hasAdminPermissions(username)) {
                    return { status: HAPStatus.INSUFFICIENT_PRIVILEGES };
                }
            }
            const notificationsEnabled = connection.hasEventNotifications(data.aid, data.iid);
            if (data.ev && !notificationsEnabled) {
                connection.enableEventNotifications(data.aid, data.iid);
                characteristic.subscribe();
                debug('[%s] Registered Characteristic "%s" on "%s" for events', connection.remoteAddress, characteristic.displayName, this.displayName);
            }
            else if (!data.ev && notificationsEnabled) {
                characteristic.unsubscribe();
                connection.disableEventNotifications(data.aid, data.iid);
                debug('[%s] Unregistered Characteristic "%s" on "%s" for events', connection.remoteAddress, characteristic.displayName, this.displayName);
            }
            // response is returned below in the else block
        }
        if (data.value != null) {
            if (!characteristic.props.perms.includes(Perms.PAIRED_WRITE)) { // check if write is allowed for this characteristic
                debug('[%s] Tried writing to Characteristic which does not allow writing (aid of %s and iid of %s)', this.displayName, data.aid, data.iid);
                return { status: HAPStatus.READ_ONLY_CHARACTERISTIC };
            }
            if (characteristic.props.adminOnlyAccess && characteristic.props.adminOnlyAccess.includes(Access.WRITE)) {
                const accessoryInfo = this._accessoryInfo;
                const username = connection.username;
                if (!accessoryInfo || !username) {
                    debug('[%s] Could not verify admin permissions for Characteristic which requires admin permissions for write (aid of %s and iid of %s)', this.displayName, data.aid, data.iid);
                    return { status: HAPStatus.INSUFFICIENT_PRIVILEGES };
                }
                if (!accessoryInfo.hasAdminPermissions(username)) {
                    return { status: HAPStatus.INSUFFICIENT_PRIVILEGES };
                }
            }
            if (characteristic.props.perms.includes(Perms.ADDITIONAL_AUTHORIZATION) && characteristic.additionalAuthorizationHandler) {
                // if the characteristic "supports additional authorization" but doesn't define a handler for the check
                // we conclude that the characteristic doesn't want to check the authData (currently) and just allows access for everybody
                let allowWrite;
                try {
                    allowWrite = characteristic.additionalAuthorizationHandler(data.authData);
                }
                catch (error) {
                    console.warn(`[${this.displayName}] Additional authorization handler has thrown an error when checking authData: ${errorStack(error) ?? errorMessage(error)}`);
                    allowWrite = false;
                }
                if (!allowWrite) {
                    return { status: HAPStatus.INSUFFICIENT_AUTHORIZATION };
                }
            }
            if (characteristic.props.perms.includes(Perms.TIMED_WRITE) && writeState !== WriteRequestState.TIMED_WRITE_AUTHENTICATED) {
                debug('[%s] Tried writing to a timed write only Characteristic without properly preparing (iid of %s and aid of %s)', this.displayName, data.aid, data.iid);
                return { status: HAPStatus.INVALID_VALUE_IN_REQUEST };
            }
            const accessory = this.getAccessoryByAID(data.aid);
            return characteristic.handleSetRequest(data.value, connection).then(async (value) => {
                if (data.value && accessory?.isIdentifyCharacteristic(characteristic)) {
                    await accessory.handlePairedIdentify(characteristic);
                }
                return value;
            }).then((value) => {
                debug('[%s] Setting Characteristic "%s" to value %s', this.displayName, characteristic.displayName, loggableValue(characteristic, data.value));
                return {
                    // if write response is requested and a value is provided (0, false and '' are values too), return that
                    value: data.r && value != null
                        ? formatOutgoingCharacteristicValue(value, characteristic.props)
                        : undefined,
                    status: HAPStatus.SUCCESS,
                };
            }, (status) => {
                debug('[%s] Error setting Characteristic "%s" to value %s: ', this.displayName, characteristic.displayName, loggableValue(characteristic, data.value), HAPStatus[status]);
                return { status };
            });
        }
        return { status: HAPStatus.SUCCESS };
    }
    handleResource(data, callback) {
        if (data['resource-type'] === ResourceRequestType.IMAGE) {
            const aid = data.aid; // aid is optionally supplied by HomeKit (for example when camera is bridged, multiple cams, etc)
            let accessory;
            let controller;
            if (aid) {
                accessory = this.getAccessoryByAID(aid);
                if (accessory && accessory.activeCameraController) {
                    controller = accessory.activeCameraController;
                }
            }
            else if (this.activeCameraController) { // aid was not supplied, check if this accessory is a camera
                // eslint-disable-next-line ts/no-this-alias
                accessory = this;
                controller = this.activeCameraController;
            }
            if (!controller) {
                debug('[%s] received snapshot request though no camera controller was associated!');
                callback({ httpCode: HAPHTTPCode.NOT_FOUND, status: HAPStatus.RESOURCE_DOES_NOT_EXIST });
                return;
            }
            controller.handleSnapshotRequest(data['image-height'], data['image-width'], accessory?.displayName, data.reason)
                .then((buffer) => {
                callback(undefined, buffer);
            }, (status) => {
                callback({ httpCode: HAPHTTPCode.MULTI_STATUS, status });
            });
            return;
        }
        debug(`[%s] received request for unsupported image type: ${data['resource-type']}`, this._accessoryInfo?.username);
        callback({ httpCode: HAPHTTPCode.NOT_FOUND, status: HAPStatus.RESOURCE_DOES_NOT_EXIST });
    }
    handleHAPConnectionClosed(connection) {
        for (const event of connection.getRegisteredEvents()) {
            const ids = event.split('.');
            if (ids.length < 2) {
                continue;
            }
            const aid = parseInt(ids[0], 10);
            const iid = parseInt(ids[1], 10);
            const characteristic = this.findCharacteristic(aid, iid);
            if (characteristic) {
                characteristic.unsubscribe();
            }
        }
        connection.clearRegisteredEvents();
    }
    handleServiceConfigurationChangeEvent(service) {
        if (!service.isPrimaryService && service === this.primaryService) {
            // service changed from primary to non-primary service
            this.primaryService = undefined;
        }
        else if (service.isPrimaryService && service !== this.primaryService) {
            // service changed from non-primary to primary service
            if (this.primaryService !== undefined) {
                this.primaryService.isPrimaryService = false;
            }
            this.primaryService = service;
        }
        if (this.bridged) {
            this.emit(AccessoryEventTypes.SERVICE_CONFIGURATION_CHANGE, { service });
        }
        else {
            this.enqueueConfigurationUpdate();
        }
    }
    handleCharacteristicChangeEvent(accessory, service, change) {
        if (this.bridged) { // forward this to our main accessory
            this.emit(AccessoryEventTypes.SERVICE_CHARACTERISTIC_CHANGE, { ...change, service });
        }
        else {
            if (!this._server) {
                return; // we're not running a HAPServer, so there's no one to notify about this event
            }
            if (accessory.aid == null || change.characteristic.iid == null) {
                debug('[%s] Muting event notification for %s as ids aren\'t yet assigned!', accessory.displayName, change.characteristic.displayName);
                return;
            }
            if (isCharacteristicOperationContext(change.context) && change.context.omitEventUpdate) {
                debug('[%s] Omitting event updates for %s as specified in the context object!', accessory.displayName, change.characteristic.displayName);
                return;
            }
            if (!(change.reason === ChangeReason.EVENT || change.oldValue !== change.newValue
                || change.characteristic.UUID === Characteristic.ProgrammableSwitchEvent.UUID // those specific checks are there for backwards compatibility
                || change.characteristic.UUID === Characteristic.ButtonEvent.UUID // new characteristics should use sendEventNotification call
            )) {
                // we only emit a change event if the reason was a call to sendEventNotification, if the value changed
                // because of a write request or a read request or if the change happened on dedicated event characteristics
                // otherwise we ignore this change event (with the return below)
                return;
            }
            const uuid = change.characteristic.UUID;
            const immediateDelivery = uuid === Characteristic.ButtonEvent.UUID || uuid === Characteristic.ProgrammableSwitchEvent.UUID
                || uuid === Characteristic.MotionDetected.UUID || uuid === Characteristic.ContactSensorState.UUID;
            const value = formatOutgoingCharacteristicValue(change.newValue, change.characteristic.props);
            this._server.sendEventNotifications(accessory.aid, change.characteristic.iid, value, change.originator, immediateDelivery);
        }
    }
    sendCharacteristicWarning(characteristic, type, message) {
        this.handleCharacteristicWarning({
            characteristic,
            type,
            message,
            originatorChain: [characteristic.displayName], // we are missing the service displayName, but that's okay
            // eslint-disable-next-line unicorn/error-message -- only here to capture the stack
            stack: new Error().stack,
        });
    }
    handleCharacteristicWarning(warning) {
        warning.originatorChain = [this.displayName, ...warning.originatorChain];
        const emitted = this.emit(AccessoryEventTypes.CHARACTERISTIC_WARNING, warning);
        if (!emitted) {
            const message = `[${warning.originatorChain.join('@')}] ${warning.message}`;
            if (warning.type === CharacteristicWarningType.ERROR_MESSAGE
                || warning.type === CharacteristicWarningType.TIMEOUT_READ || warning.type === CharacteristicWarningType.TIMEOUT_WRITE) {
                console.error(message);
            }
            else {
                console.warn(message);
            }
            debug('[%s] Above characteristic warning was thrown at: %s', this.displayName, warning.stack ?? 'unknown');
        }
    }
    setupServiceEventHandlers(service) {
        service.on(ServiceEventTypes.SERVICE_CONFIGURATION_CHANGE, this.handleServiceConfigurationChangeEvent.bind(this, service));
        service.on(ServiceEventTypes.CHARACTERISTIC_CHANGE, this.handleCharacteristicChangeEvent.bind(this, this, service));
        service.on(ServiceEventTypes.CHARACTERISTIC_WARNING, this.handleCharacteristicWarning.bind(this));
    }
    _sideloadServices(targetServices) {
        for (const service of targetServices) {
            this.setupServiceEventHandlers(service);
        }
        this.services = targetServices.slice();
        // the restored services carry their own primary flag; track it, so a later primary service replaces it
        for (const service of this.services) {
            if (!service.isPrimaryService) {
                continue;
            }
            if (this.primaryService) {
                service.isPrimaryService = false; // only one primary service, which a cache written before this fix may not hold to
            }
            else {
                this.primaryService = service;
            }
        }
    }
    static _generateSetupID() {
        const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        const max = chars.length;
        let setupID = '';
        for (let i = 0; i < 4; i++) {
            const index = Math.floor(Math.random() * max);
            setupID += chars.charAt(index);
        }
        return setupID;
    }
    // serialization and deserialization functions, mainly designed for homebridge to create a json copy to store on disk
    static serialize(accessory) {
        const json = {
            displayName: accessory.displayName,
            UUID: accessory.UUID,
            lastKnownUsername: accessory._accessoryInfo ? accessory._accessoryInfo.username : undefined,
            category: accessory.category,
            services: [],
        };
        const linkedServices = {};
        let hasLinkedServices = false;
        accessory.services.forEach((service) => {
            json.services.push(Service.serialize(service));
            const linkedServicesPresentation = [];
            service.linkedServices.forEach((linkedService) => {
                linkedServicesPresentation.push(linkedService.getServiceId());
            });
            if (linkedServicesPresentation.length > 0) {
                linkedServices[service.getServiceId()] = linkedServicesPresentation;
                hasLinkedServices = true;
            }
        });
        if (hasLinkedServices) {
            json.linkedServices = linkedServices;
        }
        const controllers = [];
        // save controllers
        Object.values(accessory.controllers).forEach((context) => {
            controllers.push({
                type: context.controller.controllerId(),
                services: Accessory.serializeServiceMap(context.serviceMap),
            });
        });
        // also save controller which didn't get initialized (could lead to service duplication if we throw that data away)
        if (accessory.serializedControllers) {
            Object.entries(accessory.serializedControllers).forEach(([id, serviceMap]) => {
                controllers.push({
                    type: id,
                    services: Accessory.serializeServiceMap(serviceMap),
                });
            });
        }
        if (controllers.length > 0) {
            json.controllers = controllers;
        }
        return json;
    }
    static deserialize(json) {
        const accessory = new Accessory(json.displayName, json.UUID);
        accessory.lastKnownUsername = json.lastKnownUsername;
        accessory.category = json.category;
        const services = [];
        const servicesMap = {};
        json.services.forEach((serialized) => {
            const service = Service.deserialize(serialized);
            services.push(service);
            servicesMap[service.getServiceId()] = service;
        });
        if (json.linkedServices) {
            for (const [serviceId, linkedServicesKeys] of Object.entries(json.linkedServices)) {
                const primaryService = servicesMap[serviceId];
                if (!primaryService) {
                    continue;
                }
                linkedServicesKeys.forEach((linkedServiceKey) => {
                    const linkedService = servicesMap[linkedServiceKey];
                    if (linkedService) {
                        primaryService.addLinkedService(linkedService);
                    }
                });
            }
        }
        if (json.controllers) { // just save it for later if it exists {@see configureController}
            const serializedControllers = {};
            accessory.serializedControllers = serializedControllers;
            json.controllers.forEach((serializedController) => {
                serializedControllers[serializedController.type] = Accessory.deserializeServiceMap(serializedController.services, servicesMap);
            });
        }
        accessory._sideloadServices(services);
        return accessory;
    }
    static cleanupAccessoryData(username) {
        IdentifierCache.remove(username);
        AccessoryInfo.remove(username);
        ControllerStorage.remove(username);
    }
    static serializeServiceMap(serviceMap) {
        const serialized = {};
        Object.entries(serviceMap).forEach(([name, service]) => {
            if (!service) {
                return;
            }
            serialized[name] = service.getServiceId();
        });
        return serialized;
    }
    static deserializeServiceMap(serializedServiceMap, servicesMap) {
        const controllerServiceMap = {};
        Object.entries(serializedServiceMap).forEach(([name, serviceId]) => {
            const service = servicesMap[serviceId];
            if (service) {
                controllerServiceMap[name] = service;
            }
        });
        return controllerServiceMap;
    }
    static parseBindOption(info) {
        let advertiserAddress;
        let disableIpv6;
        let serverAddress;
        if (info.bind) {
            const entries = new Set(Array.isArray(info.bind)
                ? info.bind
                : [info.bind]);
            if (entries.has('::')) {
                serverAddress = '::';
                entries.delete('::');
                if (entries.size) {
                    advertiserAddress = Array.from(entries);
                }
            }
            else if (entries.has('0.0.0.0')) {
                disableIpv6 = true;
                serverAddress = '0.0.0.0';
                entries.delete('0.0.0.0');
                if (entries.size) {
                    advertiserAddress = Array.from(entries);
                }
            }
            else if (entries.size === 1) {
                advertiserAddress = Array.from(entries);
                const [entry] = entries; // grab the first one
                const version = net.isIP(entry); // check if ip address was specified or an interface name
                if (version) {
                    serverAddress = version === 4
                        ? '0.0.0.0'
                        : '::'; // we currently bind to unspecified addresses so config-ui always has a connection via loopback
                }
                else {
                    serverAddress = '::'; // the interface could have both ipv4 and ipv6 addresses
                }
            }
            else if (entries.size > 1) {
                advertiserAddress = Array.from(entries);
                let bindUnspecifiedIpv6 = false; // we bind on "::" if there are interface names, or we detect ipv6 addresses
                for (const entry of entries) {
                    const version = net.isIP(entry);
                    if (version === 0 || version === 6) {
                        bindUnspecifiedIpv6 = true;
                        break;
                    }
                }
                if (bindUnspecifiedIpv6) {
                    serverAddress = '::';
                }
                else {
                    serverAddress = '0.0.0.0';
                }
            }
        }
        return {
            advertiserAddress,
            serviceRestrictedAddress: advertiserAddress,
            serviceDisableIpv6: disableIpv6,
            serverAddress,
        };
    }
}
//# sourceMappingURL=Accessory.js.map