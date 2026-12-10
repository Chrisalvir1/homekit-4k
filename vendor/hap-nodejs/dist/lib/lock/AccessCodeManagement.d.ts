import type { AccessCode as AccessCodeService } from '../definitions/index.js';
import { EventEmitter } from 'node:events';
/**
 * The result of one access code operation, as sent back to the Home app.
 *
 * @group Lock
 */
export declare enum AccessCodeResponseStatus {
    SUCCESS = 0,
    UNKNOWN = 1,
    EXCEEDED_MAXIMUM_ALLOWED_ACCESS_CODES = 2,
    TOO_MANY_BULK_OPERATIONS = 3,
    DUPLICATE = 4,
    SMALLER_THAN_MINIMUM_LENGTH = 5,
    LARGER_THAN_MAXIMUM_LENGTH = 6,
    INVALID_CHARACTER = 7,
    INVALID_REQUEST = 8,
    DOES_NOT_EXIST = 9
}
/**
 * @group Lock
 */
export declare enum AccessCodeManagementEvent {
    ACCESS_CODES_UPDATED = "update-access-codes"
}
/**
 * One access code stored on the lock.
 *
 * @group Lock
 */
export interface StoredAccessCode {
    /** The number the lock gave this code. The Home app uses it to read, change and remove the code. */
    identifier: number;
    /** The code itself, digits only. */
    accessCode: string;
}
/**
 * @group Lock
 */
export interface AccessCodeManagementOptions {
    /** The shortest code the lock accepts. Default 4. */
    minimumLength?: number;
    /** The longest code the lock accepts. Default 8. */
    maximumLength?: number;
    /** How many codes the lock can hold. Default 16. */
    maximumAccessCodes?: number;
    /** The codes already on the lock, for example the ones saved before a restart. */
    accessCodes?: StoredAccessCode[];
    /** Supply your own instance to sideload the AccessCode service. */
    service?: AccessCodeService;
}
export declare interface AccessCodeManagement {
    on(event: 'update-access-codes', listener: (accessCodes: StoredAccessCode[]) => void): this;
    emit(event: 'update-access-codes', accessCodes: StoredAccessCode[]): boolean;
}
/**
 * Handles the AccessCode service of a lock with a keypad: the Home app lists, adds, changes and removes the codes
 * people type on the keypad.
 *
 * The codes are kept in memory. Listen for {@link AccessCodeManagementEvent.ACCESS_CODES_UPDATED} to save them and to
 * send them to the lock, and pass the saved ones back as {@link AccessCodeManagementOptions.accessCodes} on the next start.
 *
 * HomeKit does not document this service. The layout comes from Apple's own HomeKit code, and matches the public
 * reverse engineering in https://github.com/rednblkx/homekit-lock-access-code.
 *
 * @example
 * ```ts
 * // an accessory restored from the cache already has the service: hand it over, so no second one is added
 * const cachedService = accessory.getService(Service.AccessCode);
 * const accessCodes = new AccessCodeManagement({ accessCodes: savedCodes, service: cachedService });
 * if (!cachedService) {
 *   accessory.addService(accessCodes.getService());
 * }
 *
 * accessCodes.on(AccessCodeManagementEvent.ACCESS_CODES_UPDATED, (codes) => {
 *   // save the codes, and send them to the lock
 * });
 *
 * // when someone types a code on the keypad
 * if (accessCodes.hasAccessCode('1234')) {
 *   // unlock
 * }
 * ```
 *
 * @group Lock
 */
export declare class AccessCodeManagement extends EventEmitter {
    private readonly accessCodeService;
    private readonly minimumLength;
    private readonly maximumLength;
    private readonly maximumAccessCodes;
    private readonly accessCodes;
    /**
     * A counter which goes up by one whenever the codes change.
     * How the Home app uses the Configuration State characteristic is not confirmed; a change counter is the usual meaning.
     */
    private configurationState;
    /**
     * Instantiates a new AccessCodeManagement.
     *
     * @param {AccessCodeManagementOptions} options - the limits of the lock, the codes it holds and your own AccessCode service
     */
    constructor(options?: AccessCodeManagementOptions);
    /**
     * @returns the AccessCode service
     */
    getService(): AccessCodeService;
    /**
     * @returns the codes stored on the lock, in the order of their identifiers
     */
    getAccessCodes(): StoredAccessCode[];
    /**
     * Whether a code typed on the keypad is one of the stored codes.
     *
     * @param accessCode - the code which was typed
     */
    hasAccessCode(accessCode: string): boolean;
    /**
     * This destroys the AccessCodeManagement.
     * It unregisters the SET handler it has associated with the given AccessCode service.
     * It removes all event handlers which were registered to this object.
     */
    destroy(): void;
    private handleControlPointWrite;
    private read;
    private add;
    private update;
    private remove;
    /**
     * @returns the status for a code which cannot be stored, or `undefined` for a code which can
     */
    private validate;
    private encodeResponse;
    private setupServiceHandlers;
}
