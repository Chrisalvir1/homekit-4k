import type { ControllerServiceMap } from '../controller/index.js';
import type { CameraGlobalOperatingMode } from '../definitions/index.js';
import type { OperatingModePolicy } from './OperatingModePolicy.js';
/**
 * The Camera Global Operating Mode service, which projects the operating-mode policy's camera-wide fields. It holds no state of its own: every value the
 * service shows is a field of the policy, which binds the service's characteristics and marks the admin-only ones.
 */
export declare class GlobalOperatingMode {
    /**
     * The key the service carries in the camera's service map.
     */
    static readonly SERVICE_KEY = "cameraCapabilities:globalOperatingMode";
    /**
     * The camera's `CameraGlobalOperatingMode` service.
     */
    readonly service: CameraGlobalOperatingMode;
    /**
     * Adopts the saved service, or builds one whose characteristics read the policy's values, and binds it to the policy.
     * @param policy - The camera's operating-mode policy.
     * @param service - The saved service, when the camera restores one.
     */
    constructor(policy: OperatingModePolicy, service?: CameraGlobalOperatingMode);
    /**
     * Reconciles the surface in a restored service map, adopting its saved service or creating and inserting one. A camera without the camera capabilities
     * block reconciles no surface, and the capability key sweep deletes a saved one.
     * @param serviceMap - The camera's service map, changed in place.
     * @param create - Builds the surface over the saved service, or over a new one when it is given none.
     * @returns Whether the map changed.
     */
    static reconcile(serviceMap: ControllerServiceMap, create: (service?: CameraGlobalOperatingMode) => GlobalOperatingMode): boolean;
    private static constructService;
}
