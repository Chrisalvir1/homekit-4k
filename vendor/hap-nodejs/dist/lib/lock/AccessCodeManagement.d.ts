import type { AccessCode as AccessCodeService } from '../definitions/index.js';
import { EventEmitter } from 'node:events';
/**
 * What the Home app asks of the lock in one write to the Access Code Control Point.
 *
 * @enum
 * @group Lock
 */
export declare const AccessCodeOperation: {
    readonly LIST: 1;
    readonly READ: 2;
    readonly ADD: 3;
    readonly UPDATE: 4;
    readonly REMOVE: 5;
};
export type AccessCodeOperation = (typeof AccessCodeOperation)[keyof typeof AccessCodeOperation];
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
    /**
     * The codes already on the lock, for example the ones saved before a restart. An entry whose identifier is not a whole number of 0 or more is skipped,
     * and of entries that share an identifier the last is kept, each with a warning.
     */
    accessCodes?: StoredAccessCode[];
    /** Supply your own instance to sideload the AccessCode service. */
    service?: AccessCodeService;
    /**
     * For a lock which holds its codes itself, for example one reached through its maker's cloud: the delegate adds, changes and removes each code on
     * the lock before it is answered. See {@link AccessCodeManagementDelegate}.
     */
    delegate?: AccessCodeManagementDelegate;
}
/**
 * The answer to {@link AccessCodeManagementDelegate.handleAddRequest}: the identifier of the code the lock now holds, or the status of a code it did
 * not store.
 *
 * @group Lock
 */
export type AccessCodeAddResult = {
    identifier: number;
} | {
    status: AccessCodeResponseStatus;
};
/**
 * Carries out the changes the Home app asks for on a lock which holds its codes itself, for example one reached through its maker's cloud.
 * {@link AccessCodeManagement} still reads each write, checks every code against its limits and the codes it holds, and answers the Home app: the
 * delegate is called only for a change it has checked, and the codes it holds change only once the delegate has made the change.
 *
 * An AccessCodeManagement never calls its delegate while another call it made is unfinished. Writes take turns: each write waits for the write ahead
 * of it, a list or a read as a change does, and its `prepareRequest` is called when its turn comes. Changes are made one at a time: while a change is
 * waiting or unfinished, a later add, update or remove is answered as busy and calls nothing. In a write which carries several codes, a status the
 * delegate answers for one code is that code's answer, and the next code is handled. A throw, or a rejection, ends the write as it ends any write a set
 * handler throws from: a {@link HapStatusError} answers the Home app with its status, and any other error as a communication failure. A change the
 * delegate finished before that stays, and counts as a change.
 *
 * The delegate's answer is checked against the codes as they stand when it arrives. Where {@link AccessCodeManagement.setAccessCodes} changed them
 * during the call and a success no longer fits them, the code is answered as failed with a warning.
 *
 * Each call is given a signal, which is aborted once HAP-NodeJS stops waiting for the write, when the Home app has been told it timed out, and when the
 * AccessCodeManagement is destroyed. A change not yet sent to the lock should not be sent once it is aborted. A call the delegate has not begun by then
 * is not made at all.
 *
 * HAP-NodeJS stops waiting for a call once its signal aborts, and answers the write at once. Until that call settles the delegate is not called again:
 * every later add, update or remove is answered as busy, and a list or a read is answered from the codes HAP-NodeJS holds, with no `prepareRequest`. A
 * call that never settles holds this until a restart. An add, update or remove that succeeds later is recorded by the checks a timely one meets, against
 * the codes as they then stand, and one that no longer fits them is skipped with a warning; a failure that arrives later changes nothing. Nothing is
 * recorded once the AccessCodeManagement is destroyed.
 *
 * @group Lock
 */
export interface AccessCodeManagementDelegate {
    /**
     * Called at each write's turn, a list and a read among them, before the write is handled. A change answered as busy is not handled, and no write
     * calls it while a call that timed out is unanswered. Throw a {@link HapStatusError} to answer the write with its status, for example while the lock
     * cannot be reached. Call {@link AccessCodeManagement.setAccessCodes} in it where the codes on the lock may have changed.
     *
     * @param operation - what the write asks for
     * @param signal - aborted once HAP-NodeJS stops waiting for the write
     */
    prepareRequest?(operation: AccessCodeOperation, signal: AbortSignal): void | Promise<void>;
    /**
     * Adds a code to the lock.
     *
     * @param accessCode - the code to add, which is within the lock's limits and not one of the codes held
     * @param signal - aborted once HAP-NodeJS stops waiting for the write
     * @returns the identifier the lock gave the code, which no other code may have, or the status of a code the lock did not store
     */
    handleAddRequest(accessCode: string, signal: AbortSignal): AccessCodeAddResult | Promise<AccessCodeAddResult>;
    /**
     * Changes a code on the lock.
     *
     * @param identifier - the identifier of the code, one of the codes held
     * @param accessCode - the new code, which is within the lock's limits and not one of the other codes held
     * @param signal - aborted once HAP-NodeJS stops waiting for the write
     * @returns nothing or {@link AccessCodeResponseStatus.SUCCESS} once the code is changed, or the status of a code the lock did not change
     */
    handleUpdateRequest(identifier: number, accessCode: string, signal: AbortSignal): AccessCodeResponseStatus | void | Promise<AccessCodeResponseStatus | void>;
    /**
     * Removes a code from the lock.
     *
     * @param identifier - the identifier of the code, one of the codes held
     * @param signal - aborted once HAP-NodeJS stops waiting for the write
     * @returns nothing or {@link AccessCodeResponseStatus.SUCCESS} once the code is removed, or the status of a code the lock did not remove
     */
    handleRemoveRequest(identifier: number, signal: AbortSignal): AccessCodeResponseStatus | void | Promise<AccessCodeResponseStatus | void>;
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
 * A lock which holds its codes itself, for example one reached through its maker's cloud, gives an {@link AccessCodeManagementDelegate}, which
 * changes the codes on the lock before the Home app is answered, and hands over the codes the lock holds with {@link setAccessCodes} whenever they
 * change outside the Home app.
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
 * @example
 * A lock which holds its codes itself: each change is made on the lock before the Home app is answered.
 *
 * ```ts
 * const cachedService = accessory.getService(Service.AccessCode);
 * const accessCodes = new AccessCodeManagement({
 *   accessCodes: await lock.listCodes(),
 *   service: cachedService,
 *   delegate: {
 *     prepareRequest: () => {
 *       if (!lock.reachable) {
 *         throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
 *       }
 *     },
 *     handleAddRequest: async (accessCode, signal) => ({ identifier: await lock.addCode(accessCode, { signal }) }),
 *     handleUpdateRequest: (identifier, accessCode, signal) => lock.changeCode(identifier, accessCode, { signal }),
 *     handleRemoveRequest: (identifier, signal) => lock.removeCode(identifier, { signal }),
 *   },
 * });
 * if (!cachedService) {
 *   accessory.addService(accessCodes.getService());
 * }
 *
 * // codes changed outside the Home app
 * lock.on('codes', (codes) => accessCodes.setAccessCodes(codes));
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
    private readonly delegate?;
    private readonly queue;
    private readonly pendingWrites;
    private changePending;
    private callUnanswered;
    private destroyed;
    private readonly codeListWarnings;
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
     * Replaces the codes held with the codes on the lock, for codes which changed outside the Home app.
     * Configuration State goes up when they differ. {@link AccessCodeManagementEvent.ACCESS_CODES_UPDATED} is not emitted: it tells of the changes
     * the Home app makes. An entry whose identifier is not a whole number of 0 or more is skipped, and of entries that share an identifier the last is
     * kept, each with a warning. After {@link destroy} it does nothing, since the service may belong to another AccessCodeManagement by then.
     *
     * @param accessCodes - every code on the lock
     */
    setAccessCodes(accessCodes: StoredAccessCode[]): void;
    /**
     * This destroys the AccessCodeManagement.
     * It unregisters the SET handler it has associated with the given AccessCode service.
     * It removes all event handlers which were registered to this object.
     * It aborts the signal of every write the delegate has not answered.
     * It releases the answers the control point holds for its writers.
     */
    destroy(): void;
    /**
     * Reads a code list, the constructor's and {@link setAccessCodes}' alike, in order: an entry whose identifier is not a whole number of 0 or more is
     * skipped, an entry whose identifier an earlier entry holds replaces it, and every other entry is taken. A list with a skipped or a repeated identifier
     * counts once toward the warning of code lists.
     */
    private readCodeList;
    /**
     * Warns of a code list read with skipped or repeated identifiers, by the rule of a repeated warning: at the first such list, and after it only once the
     * interval has passed since the last warning, then naming how many such lists were read since it, this one among them. Each identifier is named once,
     * as {@link renderIdentifier} renders it, so one that is not a number shows its type, and no code is named; the skipped codes are counted by entry.
     */
    private codeListWarning;
    /**
     * Reads a write: the operation as far as it can be read, and its requests, or none where the write cannot be read.
     */
    private decodeWrite;
    private handleControlPointWrite;
    /**
     * A write on a lock with a delegate: read and checked here, each change made by the delegate. A change, an add, an update or a remove, read while
     * another change is pending or a call is unanswered is answered as busy at once, with no timer armed and nothing marked. Every other readable write
     * arms its timer at its read, a change marks itself pending, and the write takes its turn on the queue. Its end, whatever it is, clears its timer, its
     * abort and its pending mark, and leaves an unanswered call to that call's settlement.
     */
    private handleDelegatedWrite;
    /**
     * A write's turn on the queue. A write aborted while it waited ends here with no call. While a call is unanswered, a change is answered as busy and a
     * list or a read is answered from the codes held, with no `prepareRequest`; otherwise `prepareRequest` is called first.
     */
    private runDelegatedWrite;
    private delegatedChange;
    /**
     * Makes one delegate call of a write and waits for it until it settles or the write's signal aborts, which only the write's timer and `destroy` do. No
     * call is made on a signal already aborted. A write's awaits are its turn and these waits, and each wait reads its signal before its call, so a write
     * whose signal aborted, during a wait or between two, ends at that wait or at its next one, with no further call. A synchronous throw rejects as any
     * other failure does, and a settled call answers its value or throws its own error, which keeps a {@link HapStatusError}'s status. At a cut the wait
     * throws the signal's reason, and the call's outcome, which never rejects, goes to the follower.
     */
    private boundedCall;
    /**
     * Follows a delegate call its write was cut from until the call settles: the call stands unanswered until then, which holds every later call off,
     * and a call still unanswered when that turn of the event loop ends is warned of once, unless the management is destroyed. A change's success that
     * arrives late meets its change's checks against the codes as they then stand: one that fits is recorded as its timely answer would be, and one the
     * codes refuse by then is skipped with a warning. A `prepareRequest`'s answer, a failure status, a throw and a rejection record nothing, and once the
     * management is destroyed nothing is recorded. A throw while the answer is recorded is logged. The call stands answered at the settlement, whatever
     * it is.
     */
    private followLate;
    /**
     * An add's success that arrived after its write was cut, or undefined for an answer that is no success, refused by the check a timely one meets.
     */
    private lateAdd;
    /**
     * An update's success that arrived after its write was cut, or undefined for an answer that is no success, refused by the check a timely one meets.
     */
    private lateUpdate;
    /**
     * A remove's success that arrived after its write was cut, or undefined for an answer that is no success. Nothing refuses it: an identifier the codes
     * do not hold when it arrives, the lock having reported the removal through {@link setAccessCodes} first, is already as the remove meant, its delete
     * does nothing, and the remove counts as a change, as a timely one does.
     */
    private lateRemove;
    /**
     * Records the delegate's answer to an add: a status answers a code the lock did not store, and an identifier the add's check takes holds the code from
     * then on, a code the lock already holds under it staying as it is. A success the check refuses answers the code with the refusal's status.
     */
    private recordAdd;
    /**
     * Why the codes as they stand when the answer arrives refuse an add the delegate answered with an identifier, timely or late, or `undefined` where they
     * take it. Codes that already hold this code under that identifier, as the lock reported through {@link setAccessCodes} during the call, take it. Any
     * other is refused by the add's own checks first, and then by the identifier: one that is not a whole number of 0 or more, or one another code holds,
     * is refused as unknown.
     */
    private addRefusal;
    /**
     * Why the codes as they stand when the answer arrives refuse an update the delegate answered as made, timely or late, by the update's own checks, or
     * `undefined` where they take it. Codes that already hold the new code under its identifier take it.
     */
    private updateRefusal;
    /**
     * Answers as failed a timely success the codes refuse, which holds nothing: one warning names the change and the refusal's cause, and the refusal's
     * status answers the code.
     */
    private refusedSuccess;
    /**
     * A status answering a code the delegate did not store. A success without an identifier is answered as unknown.
     */
    private failureStatus;
    /**
     * The name each warning opens with: the service's display name, or `Access Code` for a service with none, as the service the management builds is.
     */
    private warningName;
    private raiseConfigurationState;
    /**
     * The Home app changed the codes: Configuration State goes up, and the codes are emitted.
     */
    private codesChanged;
    private read;
    /**
     * @returns the answer to a code which cannot be added, or `undefined` for a code which can
     */
    private refuseAdd;
    /**
     * @returns the answer to a change which cannot be made, or `undefined` for one which can
     */
    private refuseUpdate;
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
