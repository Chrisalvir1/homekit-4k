import type { ControllerServiceMap, StateChangeDelegate } from '../controller/index.js';
import type { CameraMotionZones } from '../definitions/index.js';
import type { SensorDimensions } from './capabilities/cameraSensors.js';
import type { CameraZoneData } from './capabilities/zones.js';
import type { CameraReporter } from './diagnostics/CameraReporter.js';
import type { CameraVideoSensor } from './StreamingOptions.js';
/**
 * One video sensor's motion zones: whether the Camera Motion Zones service's `Active` is on, and the Zone Data entries of its Camera Zones.
 *
 * @group Camera
 */
export interface MotionZones {
    /**
     * Whether the service's `Active` is on.
     */
    readonly active: boolean;
    /**
     * Each Zone Data entry of the service's Camera Zones, in the order the hub wrote them, each vertex within the sensor's dimensions.
     */
    readonly zoneData: readonly CameraZoneData[];
}
/**
 * The persisted state of one video sensor's Camera Motion Zones service.
 */
export interface MotionZonesManagementState {
    /**
     * Whether the service's `Active` is on.
     */
    active: boolean;
    /**
     * The Camera Zones value as the hub wrote it.
     */
    zones: string;
}
/**
 * The options of one video sensor's motion zones management, which the camera controller builds from the validated block.
 */
export interface MotionZonesManagementOptions {
    /**
     * The sensor's `motionZones` function, called as a plain function.
     */
    motionZones: NonNullable<CameraVideoSensor['motionZones']>;
    /**
     * The camera's reporter, through which zones the sensor refuses are refused values of the camera's, and a rejection of the sensor's function or a write
     * it does not settle within its bound is the plugin's failure.
     */
    reporter: CameraReporter;
    /**
     * The video sensor's UUID, in lowercase.
     */
    sensorUUID: string;
    /**
     * The video sensor's dimensions, which bound every vertex of its zones.
     */
    sensorDimensions: SensorDimensions;
}
/**
 * Serves one video sensor's Camera Motion Zones service: it holds the zones in force and whether they are active, hands each change a write asks for to
 * the sensor's `motionZones` function and keeps it once the function accepts it. The service runs its writes one at a time, in the order they arrive.
 * A write of `Active` behind a write of Camera Zones hands the function the zones that write left in force.
 *
 * A Camera Zones write is refused with `INVALID_VALUE_IN_REQUEST` before it waits, with one value-refused problem naming the sensor and the rule, when its
 * value does not decode, a polygon has fewer than three vertices, a vertex lies beyond the sensor's width or height, or an identifier repeats within the
 * value. The refusal is a problem rather than a debug event, because it means zones a user drew are not in force. A write the function rejects or leaves
 * unsettled at the bound fails with `SERVICE_COMMUNICATION_FAILURE` and keeps the zones in force, and a read answers those zones rather than the failed
 * write's status.
 *
 * The accessory answers a hub's write as timed out well before the delegate call bound, while the wait runs on to the bound: a write the hub saw time out
 * still applies when the function settles within the bound, and the hub reads the zones in force back. A hub subscribed to Camera Zones hears the zones a
 * restore or a factory reset puts in force. A saved slice a restore refuses stays saved until the camera's next save.
 */
export declare class MotionZonesManagement {
    /**
     * The service's key in the camera's service map.
     * @private
     */
    readonly serviceKey: string;
    private readonly motionZones;
    private readonly reporter;
    private readonly sensorUUID;
    private readonly sensorDimensions;
    private readonly service;
    private readonly queue;
    private stateChangeDelegate?;
    /**
     * The zones in force, which answer reads, the sensor's function and `serialize`; the characteristics' values follow them.
     */
    private state;
    /**
     * The abort controller of the current generation of writes. A factory reset aborts it and starts a new one, and a destroy aborts it alone. A write
     * that arrived under an aborted controller fails at its turn, one the sensor's function holds is cut, and one whose call settled fails when the
     * controller it arrived under was aborted before its turn resumed. No call of the function listens on it: a write's call's signal is aborted through
     * the write in flight, and a restore's or a reset's never is.
     */
    private generation;
    /**
     * The controller of the write whose call of the sensor's function the class is making or waiting on: set before the write's call is made, since the
     * function can set off a factory reset or the camera's removal inside its own call, and cleared as its wait ends, by the call's settling, its bound or the
     * generation. It holds no other write's, since a later write's turn begins only once the one before it has returned. The write's own bound aborts it,
     * and a factory reset and a destroy abort it before anything else: a pending write's signal reads aborted before a reset's own call of the function is
     * made, a reset made inside the write's own call among them.
     */
    private writeInFlight?;
    /**
     * Adopts the saved service or builds one, and writes its version and its sensor's UUID to it and the defaults to a service it builds. An adopted service
     * keeps the values it holds until the restore or the camera's first context writes the zones in force, which means a hub subscribed to it hears no move
     * to the defaults and back.
     * @param options - The sensor's options.
     * @param service - A saved service to adopt.
     */
    constructor(options: MotionZonesManagementOptions, service?: CameraMotionZones);
    /**
     * The key a video sensor's service carries in the camera's service map.
     * @param sensorUUID - The video sensor's UUID.
     * @returns The capability prefix, `motionZones:` and the UUID in lowercase.
     * @private
     */
    static serviceKey(sensorUUID: string): string;
    /**
     * Reconciles every listed video sensor's service in a restored service map, in the order given: a sensor's saved service under its key is adopted, and a
     * sensor without one gets a new service, inserted. The key of a sensor the camera does not list is left to the capability key sweep.
     * @param serviceMap - The camera's service map, changed in place.
     * @param sensors - Each listed video sensor's options, in the camera's order.
     * @param create - Builds a sensor's management over its saved service, or over a new one when it is given none.
     * @returns Whether the map changed.
     * @private
     */
    static reconcile(serviceMap: ControllerServiceMap, sensors: readonly MotionZonesManagementOptions[], create: (options: MotionZonesManagementOptions, service?: CameraMotionZones) => MotionZonesManagement): boolean;
    /**
     * The Camera Motion Zones service.
     * @returns The service.
     */
    getService(): CameraMotionZones;
    /**
     * The state to persist.
     * @returns Whether `Active` is on and the Camera Zones value in force.
     * @private
     */
    serialize(): MotionZonesManagementState;
    /**
     * Restores persisted state: a slice whose `active` is a boolean and whose `zones` decodes and fits the sensor's current dimensions is put in force, and
     * any other leaves the defaults in force, with one value-refused problem. Active and Camera Zones take the zones in force, no save is requested, and the
     * sensor's function is called with them under `'restore'` without being awaited.
     * @param state - The persisted state.
     * @private
     */
    deserialize(state: MotionZonesManagementState): void;
    /**
     * Sets the delegate an accepted write and a factory reset call, which is how the owner persists the zones.
     * @param delegate - The delegate, or `undefined` to clear it.
     * @private
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    /**
     * Puts the defaults in force: the signal of the write whose call the class is making or waiting on is aborted first, which is why the plugin hears that the
     * write is not wanted before it hears the defaults. Every write still waiting fails, a write the sensor's function holds included, the
     * characteristics take the defaults, the owner is asked to save, and the function is called with them under `'reset'` without being awaited, with a
     * signal nothing aborts. A restore's or an earlier reset's call still unsettled is not aborted.
     */
    handleFactoryReset(): void;
    /**
     * Aborts the signal of the write whose call the class is making or waiting on, then fails every write still waiting, a write the sensor's function
     * holds included, and every write that arrives later, before the service is dropped. A restore's or a reset's call still unsettled is not aborted.
     * The write handlers stay, and a later write fails at its turn rather than writing the characteristic. Safe to call more than once.
     */
    destroy(): void;
    private setupServiceHandlers;
    private refuseWrite;
    private apply;
    private refusalOfSaved;
    private tell;
    private call;
    /**
     * Writes the zones in force to Active and Camera Zones through the guarded update, never a set path, which the camera controller calls at the first
     * context of each configuration. No write of the class's own reaches a handler, and a write that leaves a value as it stands tells a subscribed hub
     * nothing.
     * @private
     */
    project(): void;
    private activeValue;
    private zonesOf;
}
