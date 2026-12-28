import type { WithUUID } from '../../types.js';
import type { CameraControllerOptions, CameraControllerServiceMap } from './CameraController.js';
import type { ControllerServiceMap } from './Controller.js';
import { EventTriggerOption } from '../camera/index.js';
import { Service } from '../Service.js';
import { CameraController } from './CameraController.js';
/**
 * How well a doorbell is working, for {@link DoorbellController.setOperatingState}.
 *
 * @group Doorbell
 */
export declare enum DoorbellOperatingState {
    NORMAL = 0,
    LIMITED_FUNCTIONALITY = 1,
    SHUTDOWN_IMMINENT = 2
}
/**
 * Why a doorbell is not working normally. The values are flags: several can be true at once.
 *
 * @group Doorbell
 */
export declare enum DoorbellOperatingStateAbnormalReason {
    OTHER = 1,
    LOW_TEMPERATURE = 2,
    HIGH_TEMPERATURE = 4
}
/**
 * Builds the value of the Operating State Response characteristic of a doorbell service.
 * {@link DoorbellController.setOperatingState} does this for a doorbell made with the controller; use this
 * function for a doorbell service of your own.
 *
 * HomeKit does not document the characteristic. The layout comes from Apple's own HomeKit code.
 *
 * @example
 * ```ts
 * doorbellService.updateCharacteristic(Characteristic.OperatingStateResponse, encodeOperatingStateResponse(
 *   DoorbellOperatingState.LIMITED_FUNCTIONALITY,
 *   [DoorbellOperatingStateAbnormalReason.HIGH_TEMPERATURE],
 * ));
 * ```
 * @param state - how well the doorbell is working
 * @param abnormalReasons - why it is not working normally. Leave it out for {@link DoorbellOperatingState.NORMAL}.
 * @group Doorbell
 */
export declare function encodeOperatingStateResponse(state: DoorbellOperatingState, abnormalReasons?: DoorbellOperatingStateAbnormalReason[]): string;
/**
 * Options which are additionally supplied for a {@link DoorbellController}.
 *
 * @group Doorbell
 */
export interface DoorbellOptions {
    /**
     * Name used for the {@link Service.Doorbell} service.
     */
    name?: string;
    /**
     * This property may be used to supply an external {@link Service.Doorbell}.
     * This is particularly handy when one is migrating from an existing implementation
     * to a `DoorbellController` and wants to avoid losing the user's automations by removing and deleting the service.
     *
     * NOTE: You are responsible for managing the service yourself (e.g. creation, restoring, adding to accessory, ...)
     */
    externalDoorbellService?: Service;
}
/**
 * The `DoorbellController` to efficiently manage doorbell implementations with HAP-NodeJS.
 *
 * NOTICE: We subclass from the {@link CameraController} here and deliberately do not introduce/set an
 * own/custom ControllerType for Doorbells, as Cameras and Doorbells are pretty much the same thing
 * and would collide otherwise.
 * As the possibility exists, both the CameraController and DoorbellController are written to support migration
 * from one to another. Meaning a serialized CameraController can be initialized as a DoorbellController
 * (on startup in {@link Controller.initWithServices}) and vice versa.
 * A doorbell whose options change while it runs is constructed again with the new options and handed to {@link Accessory.replaceController}, which
 * takes a camera to a doorbell and a doorbell to a camera too.
 *
 * @group Doorbell
 */
export declare class DoorbellController extends CameraController {
    private doorbellService?;
    private doorbellServiceExternallySupplied;
    /**
     * The doorbell's options, kept for the controller's life, which serve every configure: each builds the Doorbell service under its given name or takes
     * the external service again, a configure after the controller's removal among them.
     */
    private readonly doorbellOptions;
    /**
     * Initializes a new `DoorbellController`.
     * @param options - The {@link CameraControllerOptions} and optional {@link DoorbellOptions}.
     */
    constructor(options: CameraControllerOptions & DoorbellOptions);
    /**
     * Call this method to signal a doorbell button press.
     */
    ringDoorbell(): void;
    /**
     * Call this method to tell the Home app how well the doorbell is working, for example that it is too hot or
     * too cold to work fully. It sets the Operating State Response characteristic of the doorbell service, and adds
     * that characteristic on the first call.
     *
     * For a doorbell service which was not made with this controller, see {@link encodeOperatingStateResponse}.
     *
     * @example
     * ```ts
     * doorbellController.setOperatingState(DoorbellOperatingState.LIMITED_FUNCTIONALITY, [
     *   DoorbellOperatingStateAbnormalReason.HIGH_TEMPERATURE,
     * ]);
     *
     * // when it has cooled down
     * doorbellController.setOperatingState(DoorbellOperatingState.NORMAL);
     * ```
     * @param state - how well the doorbell is working
     * @param abnormalReasons - why it is not working normally. Leave it out for {@link DoorbellOperatingState.NORMAL}.
     */
    setOperatingState(state: DoorbellOperatingState, abnormalReasons?: DoorbellOperatingStateAbnormalReason[]): void;
    constructServices(): CameraControllerServiceMap;
    initWithServices(serviceMap: CameraControllerServiceMap): void | CameraControllerServiceMap;
    /**
     * The camera's plugin-supplied services and the doorbell service the plugin supplies as its own.
     * @private
     */
    pluginSuppliedServices(): Service[];
    /**
     * The camera's types and the Doorbell, which the doorbell builds where the plugin supplies none of its own.
     * @private
     */
    serviceTypesWithoutSubtype(): WithUUID<typeof Service>[];
    protected migrateFromDoorbell(_serviceMap: ControllerServiceMap): boolean;
    protected motionSensorRequired(): boolean;
    protected retrieveEventTriggerOptions(): Set<EventTriggerOption>;
    handleControllerRemoved(): void;
    configureServices(): void;
}
