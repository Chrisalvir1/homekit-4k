import type { ConstructorArgs, HAPPincode, InterfaceName, IPAddress, MacAddress, Nullable, VoidCallback, WithUUID } from '../types.js';
import type { Advertiser } from './Advertiser.js';
import type { Controller, ControllerConstructor, ControllerIdentifier, ControllerServiceMap } from './controller/Controller.js';
import type { SerializedService, ServiceCharacteristicChange, ServiceId } from './Service.js';
import { EventEmitter } from 'node:events';
import { Characteristic } from './Characteristic.js';
import { CameraController } from './controller/CameraController.js';
import { HAPServer } from './HAPServer.js';
import { AccessoryInfo } from './model/AccessoryInfo.js';
import { ControllerStorage } from './model/ControllerStorage.js';
import { IdentifierCache } from './model/IdentifierCache.js';
import { Service } from './Service.js';
/**
 * Known category values. Category is a hint to iOS clients about what "type" of Accessory this represents, for UI only.
 *
 * @group Accessory
 */
export declare enum Categories {
    OTHER = 1,
    BRIDGE = 2,
    FAN = 3,
    GARAGE_DOOR_OPENER = 4,
    LIGHTBULB = 5,
    DOOR_LOCK = 6,
    OUTLET = 7,
    SWITCH = 8,
    THERMOSTAT = 9,
    SENSOR = 10,
    ALARM_SYSTEM = 11,
    SECURITY_SYSTEM = 11,// Added to conform to HAP naming
    DOOR = 12,
    WINDOW = 13,
    WINDOW_COVERING = 14,
    PROGRAMMABLE_SWITCH = 15,
    RANGE_EXTENDER = 16,
    CAMERA = 17,
    IP_CAMERA = 17,// Added to conform to HAP naming
    VIDEO_DOORBELL = 18,
    AIR_PURIFIER = 19,
    AIR_HEATER = 20,
    AIR_CONDITIONER = 21,
    AIR_HUMIDIFIER = 22,
    AIR_DEHUMIDIFIER = 23,
    APPLE_TV = 24,
    HOMEPOD = 25,
    SPEAKER = 26,
    AIRPORT = 27,
    SPRINKLER = 28,
    FAUCET = 29,
    SHOWER_HEAD = 30,
    TELEVISION = 31,
    TARGET_CONTROLLER = 32,// Remote Control
    ROUTER = 33,
    AUDIO_RECEIVER = 34,
    TV_SET_TOP_BOX = 35,
    TV_STREAMING_STICK = 36
}
/**
 * @group Accessory
 */
export interface SerializedAccessory {
    displayName: string;
    UUID: string;
    lastKnownUsername?: MacAddress;
    category: Categories;
    services: SerializedService[];
    linkedServices?: Record<ServiceId, ServiceId[]>;
    controllers?: SerializedControllerContext[];
}
/**
 * @group Controller API
 */
export interface SerializedControllerContext {
    type: ControllerIdentifier;
    services: SerializedServiceMap;
}
/**
 * @group Controller API
 */
export type SerializedServiceMap = Record<string, ServiceId>;
/**
 * @group Controller API
 */
export interface ControllerContext {
    controller: Controller;
    serviceMap: ControllerServiceMap;
}
/**
 * @group Accessory
 */
export declare enum CharacteristicWarningType {
    SLOW_WRITE = "slow-write",
    TIMEOUT_WRITE = "timeout-write",
    SLOW_READ = "slow-read",
    TIMEOUT_READ = "timeout-read",
    WARN_MESSAGE = "warn-message",
    ERROR_MESSAGE = "error-message",
    DEBUG_MESSAGE = "debug-message"
}
/**
 * @group Accessory
 */
export interface CharacteristicWarning {
    characteristic: Characteristic;
    type: CharacteristicWarningType;
    message: string;
    originatorChain: string[];
    stack?: string;
}
/**
 * @group Accessory
 */
export interface PublishInfo {
    username: MacAddress;
    pincode: HAPPincode;
    /**
     * Specify the category for the HomeKit accessory.
     * The category is used only in the mdns advertisement and specifies the device's type
     * for the HomeKit controller.
     * Currently, this only affects the icon shown in the pairing screen.
     * For the Television and Smart Speaker service it also affects the icon shown in
     * the Home app when paired.
     */
    category?: Categories;
    setupID?: string;
    /**
     * Defines the host where the HAP server will be bound to.
     * When undefined the HAP server will bind to all available interfaces
     * (see https://nodejs.org/api/net.html#net_server_listen_port_host_backlog_callback).
     *
     * This property accepts a mixture of IPAddresses and network interface names.
     * Depending on the mixture of supplied addresses/names hap-nodejs will bind differently.
     *
     * It is advised to not just bind to a specific address, but specifying the interface name
     * in order to bind on all address records (and ip version) available.
     *
     * HAP-NodeJS (or the underlying ciao library) will not report about misspelled interface names,
     * as it could be that the interface is currently just down and will come up later.
     *
     * Here are a few examples:
     *  - bind: "::"
     *      Pretty much identical to not specifying anything, as most systems (with ipv6 support)
     *      will default to the unspecified ipv6 address (with dual stack support).
     *
     *  - bind: "0.0.0.0"
     *      Binding TCP socket to the unspecified ipv4 address.
     *      The mdns advertisement will exclude any ipv6 address records.
     *
     *  - bind: ["en0", "lo0"]
     *      The mdns advertising will advertise all records of the en0 and loopback interface (if available) and
     *      will also react to address changes on those interfaces.
     *      In order for the HAP server to accept all those address records (which may contain ipv6 records)
     *      it will bind on the unspecified ipv6 address "::" (assuming dual stack is supported).
     *
     *  - bind: ["en0", "lo0", "0.0.0.0"]
     *      Same as above, only that the HAP server will bind on the unspecified ipv4 address "0.0.0.0".
     *      The mdns advertisement will not advertise any ipv6 records.
     *
     *  - bind: "169.254.104.90"
     *      This will bind the HAP server to the address 0.0.0.0.
     *      The mdns advertisement will only advertise the A record 169.254.104.90.
     *      If the given network interface of that address encounters an ip address change (to a different address),
     *      the mdns advertisement will result in not advertising an address at all.
     *      So it is advised to specify an interface name instead of a specific address.
     *      This is identical with ipv6 addresses.
     *
     *  - bind: ["169.254.104.90", "192.168.1.4"]
     *      As the HAP TCP socket can only bind to a single address, when specifying multiple ip addresses
     *      the HAP server will bind to the unspecified ip address (0.0.0.0 if only ipv4 addresses are supplied,
     *      :: if a mixture or only ipv6 addresses are supplied).
     *      The mdns advertisement will only advertise the specified ip addresses.
     *      If the given network interface of that address encounters an ip address change (to different addresses),
     *      the mdns advertisement will result in not advertising an address at all.
     *      So it is advised to specify an interface name instead of a specific address.
     *
     */
    bind?: (InterfaceName | IPAddress) | (InterfaceName | IPAddress)[];
    /**
     * Defines the port where the HAP server will be bound to.
     * When undefined port 0 will be used resulting in a random port.
     */
    port?: number;
    /**
     * If this option is set to true, HAP-NodeJS will add identifying material (based on {@link username})
     * to the end of the accessory display name (and bonjour instance name).
     * Default: true
     */
    addIdentifyingMaterial?: boolean;
    /**
     * Defines the advertiser used with the published Accessory.
     */
    advertiser?: MDNSAdvertiser;
}
/**
 * @group Accessory
 */
export declare enum MDNSAdvertiser {
    /**
     * Use the `@homebridge/ciao` module as advertiser.
     */
    CIAO = "ciao",
    /**
     * Use the `@homebridge/bonjour` module as advertiser.
     */
    BONJOUR = "bonjour-hap",
    /**
     * Use Avahi/D-Bus as advertiser.
     */
    AVAHI = "avahi",
    /**
     * Use systemd-resolved/D-Bus as advertiser.
     *
     * Note: The systemd-resolved D-Bus interface doesn't provide means to detect restarts of the service.
     * Therefore, we can't detect if our advertisement might be lost due to a restart of the systemd-resolved daemon.
     * Consequently, treat this feature as an experimental feature.
     */
    RESOLVED = "resolved"
}
/**
 * @group Accessory
 */
export type AccessoryCharacteristicChange = ServiceCharacteristicChange & {
    service: Service;
};
/**
 * @group Service
 */
export interface ServiceConfigurationChange {
    service: Service;
}
/**
 * @group Accessory
 */
export declare enum AccessoryEventTypes {
    /**
     * Emitted when an iOS device wishes for this Accessory to identify itself. If `paired` is false, then
     * this device is currently browsing for Accessories in the system-provided "Add Accessory" screen. If
     * `paired` is true, then this is a device that has already paired with us, and wrote `true` to the `Identify` Characteristic
     * of the `AccessoryInformation` service (after any handlers a plugin set up on that characteristic were called).
     * You must call the callback for identification to be successful.
     */
    IDENTIFY = "identify",
    /**
     * This event is emitted once the HAP TCP socket is bound.
     * At this point the mdns advertisement isn't yet available. Use the {@link ADVERTISED} if you require the accessory to be discoverable.
     */
    LISTENING = "listening",
    /**
     * This event is emitted once the mDNS suite has fully advertised the presence of the accessory.
     * This event is guaranteed to be called after {@link LISTENING}.
     */
    ADVERTISED = "advertised",
    SERVICE_CONFIGURATION_CHANGE = "service-configurationChange",
    /**
     * Emitted after a change in the value of one of the provided Service's Characteristics.
     */
    SERVICE_CHARACTERISTIC_CHANGE = "service-characteristic-change",
    PAIRED = "paired",
    UNPAIRED = "unpaired",
    CHARACTERISTIC_WARNING = "characteristic-warning"
}
export declare interface Accessory {
    on(event: 'identify', listener: (paired: boolean, callback: VoidCallback) => void): this;
    on(event: 'listening', listener: (port: number, address: string) => void): this;
    on(event: 'advertised', listener: () => void): this;
    on(event: 'service-configurationChange', listener: (change: ServiceConfigurationChange) => void): this;
    on(event: 'service-characteristic-change', listener: (change: AccessoryCharacteristicChange) => void): this;
    on(event: 'paired', listener: () => void): this;
    on(event: 'unpaired', listener: () => void): this;
    on(event: 'characteristic-warning', listener: (warning: CharacteristicWarning) => void): this;
    emit(event: 'identify', paired: boolean, callback: VoidCallback): boolean;
    emit(event: 'listening', port: number, address: string): boolean;
    emit(event: 'advertised'): boolean;
    emit(event: 'service-configurationChange', change: ServiceConfigurationChange): boolean;
    emit(event: 'service-characteristic-change', change: AccessoryCharacteristicChange): boolean;
    emit(event: 'paired'): boolean;
    emit(event: 'unpaired'): boolean;
    emit(event: 'characteristic-warning', warning: CharacteristicWarning): boolean;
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
export declare class Accessory extends EventEmitter {
    displayName: string;
    UUID: string;
    private static readonly TIMEOUT_WARNING;
    private static readonly TIMEOUT_AFTER_WARNING;
    aid: Nullable<number>;
    _isBridge: boolean;
    bridged: boolean;
    bridge?: Accessory;
    bridgedAccessories: Accessory[];
    reachable: boolean;
    lastKnownUsername?: MacAddress;
    category: Categories;
    services: Service[];
    private primaryService?;
    shouldPurgeUnusedIDs: boolean;
    /**
     * Captures if initialization steps inside {@link publish} have been called.
     * This is important when calling {@link publish} multiple times (e.g. after calling {@link unpublish}).
     * @private
     */
    private initialized;
    /**
     * Whether {@link publish} has added the identifying material to {@link displayName}. A publish sets {@link initialized} only at its end, so this is held
     * apart from it: a publish that fails after the name was tagged and is called again leaves the name with one tag.
     * @private
     */
    private identifyingMaterialAdded;
    private controllers;
    private serializedControllers?;
    private activeCameraController?;
    /**
     * How many calls into this accessory's controllers are running, each through {@link callControllers}, and whether one of them is a replacement, which
     * {@link replaceController}, {@link configureController} and {@link removeController} each refuse inside.
     */
    private controllerCalls;
    private replacing;
    /**
     * The UUIDs of the bridged accessories removed while this accessory has no username. The first publish learns the username their recording provisioning
     * entries are stored under and clears each entry to its marks. A removal after a destroy needs no clear, because the destroy removed that username's
     * whole record.
     */
    private readonly unpublishedRemovals;
    /**
     * @private
     */
    _accessoryInfo?: Nullable<AccessoryInfo>;
    /**
     * @private
     */
    _setupID: Nullable<string>;
    /**
     * @private
     */
    _identifierCache?: Nullable<IdentifierCache>;
    /**
     * @private
     */
    controllerStorage: ControllerStorage;
    /**
     * @private
     */
    _advertiser?: Advertiser;
    /**
     * @private
     */
    _server?: HAPServer;
    /**
     * @private
     */
    _setupURI?: string;
    private configurationChangeDebounceTimeout?;
    /**
     * The published accessory's wait for the removal of the Camera Capabilities service each camera in {@link statedCameras} keeps, which every answer that
     * states such a camera to a paired controller starts again.
     */
    private capabilityWithdrawalTimeout?;
    /**
     * Each camera keeping a Camera Capabilities service that an answer to a paired controller's read of the accessory database stated, by its controller
     * context, with its accessory: the published accessory or one bridged to it. Held on the published accessory until the wait ends or it unpublishes.
     */
    private readonly statedCameras;
    /**
     * Counts the calls of {@link unpublish}, so a {@link publish} which waited for an advertiser check can see that it was cancelled meanwhile.
     */
    private unpublishCount;
    /**
     * The listeners this accessory, as a bridge, registered on each of its bridged accessories.
     */
    private readonly bridgedAccessoryListeners;
    /**
     * The characteristics of services removed since the last configuration update, by `<aid>.<iid>`. Kept on the published accessory,
     * for its bridged accessories as well, until {@link dropStaleEventRegistrations} has looked at them.
     */
    private readonly removedCharacteristics;
    /**
     * This property captures the time when we last served a /accessories request.
     * For multiple bursts of /accessories request we don't want to always contact GET handlers
     */
    private lastAccessoriesRequest;
    /**
     * The result of the last permissions evaluation made by the bridge that hosts this accessory, used solely to tell a transition in or out of quarantine
     * from a state that has not changed. It is never consulted to decide what gets served: {@link findPermsViolation}, re-run on every representation build,
     * is the truth there.
     */
    private permsQuarantined;
    constructor(displayName: string, UUID: string);
    private identificationRequest;
    /**
     * A paired device wishes for us to identify ourselves by writing `true` to the `Identify` characteristic (as opposed
     * to an unpaired device - that case is handled by the HAPServer 'identify' event). This is handled here rather than
     * by a `set` listener on the characteristic, so a plugin's own handlers on it don't compete with ours.
     */
    private isIdentifyCharacteristic;
    /**
     * @returns a promise resolving once the identification is done, rejecting with the {@link HAPStatus} to answer otherwise.
     */
    private handlePairedIdentify;
    /**
     * Add the given service instance to the Accessory.
     *
     * @param service - A {@link Service} instance.
     * @returns Returns the service instance passed to the method call.
     */
    addService(service: Service): Service;
    /**
     * Adds a given service by calling the provided {@link Service} constructor with the provided constructor arguments.
     * @param serviceConstructor - A {@link Service} service constructor (e.g. {@link Service.Switch}).
     * @param constructorArgs - The arguments passed to the given constructor.
     * @returns Returns the constructed service instance.
     */
    addService<S extends typeof Service>(serviceConstructor: S, ...constructorArgs: ConstructorArgs<S>): Service;
    removeService(service: Service): void;
    private removeLinkedService;
    getService<T extends WithUUID<typeof Service>>(name: string | T): Service | undefined;
    getServiceById<T extends WithUUID<typeof Service>>(uuid: string | T, subType: string): Service | undefined;
    /**
     * Returns the bridging accessory if this accessory is bridged.
     * Otherwise, returns itself.
     *
     * @returns the primary accessory
     */
    getPrimaryAccessory: () => Accessory;
    addBridgedAccessory(accessory: Accessory, deferUpdate?: boolean): Accessory;
    addBridgedAccessories(accessories: Accessory[]): void;
    removeBridgedAccessory(accessory: Accessory, deferUpdate?: boolean): void;
    removeBridgedAccessories(accessories: Accessory[]): void;
    removeAllBridgedAccessories(): void;
    private getCharacteristicByIID;
    protected getAccessoryByAID(aid: number): Accessory | undefined;
    protected findCharacteristic(aid: number, iid: number): Characteristic | undefined;
    /**
     * The characteristic a request of a controller may reach. A bridged accessory which is excluded from the accessory database for
     * its permissions (see {@link servedBridgedAccessories}) has no characteristic for a controller: HomeKit was told it is gone,
     * so a read, a write or a subscription to it is answered like one for an id which does not exist.
     *
     * Only for the requests of a controller. {@link findCharacteristic} still finds the characteristic, which is needed to end a
     * subscription made before the accessory was excluded once the connection closes.
     */
    private findServedCharacteristic;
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
     * A camera whose options change while it runs takes its new options through {@link replaceController}, rather than a removal and a configure. A call
     * made while HAP-NodeJS is replacing a controller of this accessory, from a listener the replacement reaches, throws.
     *
     * @param controllerConstructor - The Controller instance or constructor to the Controller with no required arguments.
     */
    configureController(controllerConstructor: Controller | ControllerConstructor): void;
    private configure;
    /**
     * This method will remove a given Controller from this accessory.
     * The controller object will be restored to its initial state, its saved state is removed and its services leave the accessory.
     * Event handlers which the plugin added to an adaptive lighting or remote controller stay on that object.
     * The camera controller (and the doorbell controller) removes every event handler set up on it, and a camera ends every tier's stream within the call.
     *
     * A camera whose options change while it runs takes its new options through {@link replaceController} instead, which keeps its services and its saved
     * state. A call made while HAP-NodeJS is replacing a controller of this accessory, from a listener the replacement reaches, throws.
     *
     * @param controller - The controller which should be removed from the accessory.
     */
    removeController(controller: Controller): void;
    /**
     * Replaces a camera's controller configured on this accessory with another while the accessory runs, which is how a camera takes options that changed
     * after it was constructed: build the replacement with the code that built the running camera, its new options given, and hand the accessory both.
     * The replacement takes the running camera's place as a restart would give it, without the restart.
     *
     * ```ts
     * const replacement = this.buildCamera()
     *
     * this.accessory.replaceController(this.camera, replacement)
     * this.camera = replacement
     * this.api.updatePlatformAccessories([this.accessory])
     * ```
     *
     * Under Homebridge, as in the example, `this.accessory` is the platform accessory, which passes the call through where its version of Homebridge has the
     * method.
     *
     * It serves a camera's controller alone, whatever the camera's form, a doorbell's among them, and a camera can become a doorbell and a doorbell a camera.
     * What stays is what a restart keeps: the pairing, every service the replacement still has with its instance IDs, the user's settings, the motion zones
     * and what a hub provisioned the camera with to upload its clips. What ends is what a restart ends: every open view, each open recording, every clip
     * still uploading, every hub data stream connection, a snapshot in progress and every tier's stream, each told to the running camera's listeners within
     * the call, and the running camera then removes every listener of its own. The replacement's listeners hear the restored values with the reason
     * `restore`, and the replacement starts the streams HAP-NodeJS keeps running within the call, which is why a plugin attaches the replacement's
     * listeners, and states its source away where the device cannot be reached, before the call. The configuration number moves as a restart would move
     * it, at the accessory's next configuration pass, and a camera that returns to the legacy form moves it once more when its kept Camera Capabilities
     * service leaves, once a paired controller has read the accessory's database.
     *
     * It throws, changing nothing, for a `controller` that is not the camera's controller configured on this accessory, a `replacement` that is the same
     * object or no camera's controller, and a call made while HAP-NodeJS is calling a controller of this accessory: inside a configure, a removal or a
     * replacement, a publish, an unpublish, a link or an unlink, a restore or a reset. Call it on a later turn there. It also throws, changing nothing, where
     * the replacement would add a service of a type the running camera holds none of while the accessory holds one, a motion sensor of the plugin's own
     * beside a replacement that builds its own among them: remove that service first or, where the replacement's options take one, hand it to the
     * replacement. A service the accessory refuses past that check, above all at its limit of 100 services, throws once the running camera has left, which
     * leaves the accessory with no camera.
     *
     * @param controller - The camera's controller configured on this accessory.
     * @param replacement - The camera's controller to take its place, constructed with the camera's options as they now read.
     */
    replaceController(controller: CameraController, replacement: CameraController): void;
    private detachController;
    /**
     * Runs a call into this accessory's controllers, counted while it runs: every configure, removal and replacement, every hand of the accessory's context,
     * an unpairing's resets, and its controller storage's restores with the reset of one that fails go through here. {@link replaceController} refuses while
     * the count stands above none, since a replacement made inside one leaves a camera running unregistered, a controller unrestored or the recording
     * provisioning cleared.
     * @param call - The call into the controllers.
     * @private
     */
    callControllers(call: () => void): void;
    private calledInside;
    private handAccessoryContext;
    private accessoryContext;
    private handleAccessoryUnpairedForControllers;
    private handleUpdatedControllerServiceMap;
    setupURI(): string;
    /**
     * Searches this accessory for the first characteristic whose permissions HomeKit would reject, ignoring any bridged accessories (each one is asked
     * about itself). The permissions are read from the model on every call rather than remembered, because a plugin can assign `props.perms` directly at
     * any time, which reaches neither {@link Characteristic.setProps} nor any event.
     *
     * @returns the offending characteristic and its service, or undefined if every characteristic on this accessory is well-formed.
     */
    private findPermsViolation;
    /**
     * Describes a permissions violation to the plugin author: which accessory, which service, which characteristic, and the array that was rejected. The
     * publish failure and the quarantine warning report the same fault at different boundaries, so they share this text and supply only the phrase that
     * says what happened as a result.
     *
     * @param violation - the violation as returned by {@link findPermsViolation}.
     * @param disposition - what became of this accessory, phrased to follow its name.
     */
    private permsViolationMessage;
    /**
     * Returns the bridged accessories fit to be served, excluding any whose characteristic permissions HomeKit would reject. Both representation builders
     * go through here, so the accessory database we hand out and the configuration we hash agree by construction, whatever put the malformed permissions
     * into the model.
     *
     * The exclusion is presentation-level and reversible. A quarantined accessory keeps its place in {@link bridgedAccessories}, its aid, its cached
     * identifiers and its context, so correcting the permissions restores it exactly where it was, under the same identity HomeKit knew it by.
     */
    private servedBridgedAccessories;
    /**
     * This method is called right before the accessory is published. It should be used to check for common
     * mistakes in the Accessory structure, which may lead to HomeKit rejecting the accessory when pairing.
     * If it is called on a bridge it will call this method for all bridged accessories.
     */
    private validateAccessory;
    /**
     * Assigns aid/iid to ourselves, any Accessories we are bridging, and all associated Services+Characteristics. Uses
     * the provided identifierCache to keep IDs stable.
     * @private
     */
    _assignIDs(identifierCache: IdentifierCache): void;
    disableUnusedIDPurge(): void;
    enableUnusedIDPurge(): void;
    /**
     * Manually purge the unused ids if you like, comes in handy
     * when you have disabled auto purge, so you can do it manually
     */
    purgeUnusedIDs(): void;
    /**
     * Returns a JSON representation of this accessory suitable for delivering to HAP clients, each characteristic the connection may not read, as the
     * published accessory decides for its bridged accessories too, answered with its default value. The published accessory reads the bridged accessories it
     * serves as the build starts, and notes there, in the map its caller hands it, each camera the representation carries that keeps a Camera Capabilities
     * service.
     */
    private toHAP;
    /**
     * Returns a JSON representation of this accessory without characteristic values.
     */
    private internalHAPRepresentation;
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
    publish(info: PublishInfo, allowInsecureRequest?: boolean): Promise<void>;
    /**
     * Removes this Accessory from the local network
     * Accessory object will no longer be valid after invoking this method
     * Trying to invoke publish() on the object will result in undefined behavior
     *
     * A bridged accessory first leaves its bridge, as {@link removeBridgedAccessory} takes it off. Its controllers, and those of each accessory bridged to
     * it, hear that it is not published, and a camera ends its own streams within the call.
     *
     * The promise settles once the unpublish has and each removal or clear the destroy made has reached the place the library keeps its records, or has
     * failed, which the store warns of, and rejects with the unpublish's failure only then.
     */
    destroy(): Promise<void>;
    /**
     * Removes this accessory from the network, closing its HAP server and ending its advertisement. Its controllers, and those of each accessory bridged to
     * it, hear that it is not published before the call's first wait, which means a camera ends its own streams within the call's synchronous part. A controller's
     * failure there is logged and stops nothing of the unpublish.
     *
     * The promise settles once each record stored under the accessory's username is saved, in the library's files or in the store an application gave it,
     * or its save has failed, which the store warns of, a record whose last save failed being tried once more first. A failed save never rejects it: the
     * record is saved again at its next save, and the library's files also write it at the process's exit. An application that gave the library a store of
     * its own through {@link HAPStorage.setStore} awaits it before the process exits, as nothing reaches that store at the exit. An advertisement that fails
     * to end rejects it once the records have settled.
     */
    unpublish(): Promise<void>;
    private static usernameRecords;
    private static recordsSettled;
    private requestConfigurationPass;
    private enqueueConfigurationUpdate;
    private handOverKeptCapabilities;
    private static keptCapabilityKeys;
    private awaitCapabilityWithdrawal;
    private withdrawKeptCapabilities;
    /**
     * Ends the subscriptions of connected clients to characteristics which were removed, with their service or on their own.
     * A client keeps such a registration until it disconnects, and the removed characteristic is never told that nobody listens anymore.
     *
     * Runs after the ids were assigned for a changed configuration, and only while unused ids are purged: the id of a removed
     * characteristic is forgotten then and never handed out again, so the registration can never mean anything again. A service
     * which was removed and added back before this runs has kept its ids, and its subscriptions are left alone.
     */
    private dropStaleEventRegistrations;
    private onListening;
    private handleInitialPairSetupFinished;
    private handleAddPairing;
    private handleRemovePairing;
    private answerPairingChange;
    private advertisePairingChange;
    private handleListPairings;
    private handleAccessories;
    private handleGetCharacteristics;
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
    private handleCharacteristicRequests;
    private mayRead;
    private handleCharacteristicRead;
    private handleSetCharacteristics;
    private handleCharacteristicWrite;
    private handleResource;
    private handleHAPConnectionClosed;
    private handleServiceConfigurationChangeEvent;
    private handleCharacteristicChangeEvent;
    private sendCharacteristicWarning;
    private handleCharacteristicWarning;
    private setupServiceEventHandlers;
    private _sideloadServices;
    private static _generateSetupID;
    static serialize(accessory: Accessory): SerializedAccessory;
    static deserialize(json: SerializedAccessory): Accessory;
    static cleanupAccessoryData(username: MacAddress): void;
    private static serializeServiceMap;
    private static deserializeServiceMap;
    private static parseBindOption;
}
