import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
import { Characteristic } from '../Characteristic.js';
import { Service } from '../Service.js';
import * as tlv from '../util/tlv.js';
var AccessCodeSupportedConfigurationTypes;
(function (AccessCodeSupportedConfigurationTypes) {
    AccessCodeSupportedConfigurationTypes[AccessCodeSupportedConfigurationTypes["CHARACTER_SET"] = 1] = "CHARACTER_SET";
    AccessCodeSupportedConfigurationTypes[AccessCodeSupportedConfigurationTypes["MINIMUM_VALUE_LENGTH"] = 2] = "MINIMUM_VALUE_LENGTH";
    AccessCodeSupportedConfigurationTypes[AccessCodeSupportedConfigurationTypes["MAXIMUM_VALUE_LENGTH"] = 3] = "MAXIMUM_VALUE_LENGTH";
    AccessCodeSupportedConfigurationTypes[AccessCodeSupportedConfigurationTypes["MAXIMUM_ACCESS_CODES"] = 4] = "MAXIMUM_ACCESS_CODES";
})(AccessCodeSupportedConfigurationTypes || (AccessCodeSupportedConfigurationTypes = {}));
var AccessCodeControlTypes;
(function (AccessCodeControlTypes) {
    AccessCodeControlTypes[AccessCodeControlTypes["OPERATION_TYPE"] = 1] = "OPERATION_TYPE";
    AccessCodeControlTypes[AccessCodeControlTypes["REQUEST"] = 2] = "REQUEST";
    AccessCodeControlTypes[AccessCodeControlTypes["RESPONSE"] = 3] = "RESPONSE";
})(AccessCodeControlTypes || (AccessCodeControlTypes = {}));
var AccessCodeControlRequestTypes;
(function (AccessCodeControlRequestTypes) {
    AccessCodeControlRequestTypes[AccessCodeControlRequestTypes["IDENTIFIER"] = 1] = "IDENTIFIER";
    AccessCodeControlRequestTypes[AccessCodeControlRequestTypes["ACCESS_CODE"] = 2] = "ACCESS_CODE";
})(AccessCodeControlRequestTypes || (AccessCodeControlRequestTypes = {}));
var AccessCodeControlResponseTypes;
(function (AccessCodeControlResponseTypes) {
    AccessCodeControlResponseTypes[AccessCodeControlResponseTypes["IDENTIFIER"] = 1] = "IDENTIFIER";
    AccessCodeControlResponseTypes[AccessCodeControlResponseTypes["ACCESS_CODE"] = 2] = "ACCESS_CODE";
    AccessCodeControlResponseTypes[AccessCodeControlResponseTypes["FLAGS"] = 3] = "FLAGS";
    AccessCodeControlResponseTypes[AccessCodeControlResponseTypes["STATUS_CODE"] = 4] = "STATUS_CODE";
})(AccessCodeControlResponseTypes || (AccessCodeControlResponseTypes = {}));
/** The only character set HomeKit defines: the digits 0 to 9. */
const CHARACTER_SET_ARABIC_NUMERALS = 0x01;
var AccessCodeOperation;
(function (AccessCodeOperation) {
    AccessCodeOperation[AccessCodeOperation["LIST"] = 1] = "LIST";
    AccessCodeOperation[AccessCodeOperation["READ"] = 2] = "READ";
    AccessCodeOperation[AccessCodeOperation["ADD"] = 3] = "ADD";
    AccessCodeOperation[AccessCodeOperation["UPDATE"] = 4] = "UPDATE";
    AccessCodeOperation[AccessCodeOperation["REMOVE"] = 5] = "REMOVE";
})(AccessCodeOperation || (AccessCodeOperation = {}));
/**
 * The result of one access code operation, as sent back to the Home app.
 *
 * @group Lock
 */
export var AccessCodeResponseStatus;
(function (AccessCodeResponseStatus) {
    AccessCodeResponseStatus[AccessCodeResponseStatus["SUCCESS"] = 0] = "SUCCESS";
    AccessCodeResponseStatus[AccessCodeResponseStatus["UNKNOWN"] = 1] = "UNKNOWN";
    AccessCodeResponseStatus[AccessCodeResponseStatus["EXCEEDED_MAXIMUM_ALLOWED_ACCESS_CODES"] = 2] = "EXCEEDED_MAXIMUM_ALLOWED_ACCESS_CODES";
    AccessCodeResponseStatus[AccessCodeResponseStatus["TOO_MANY_BULK_OPERATIONS"] = 3] = "TOO_MANY_BULK_OPERATIONS";
    AccessCodeResponseStatus[AccessCodeResponseStatus["DUPLICATE"] = 4] = "DUPLICATE";
    AccessCodeResponseStatus[AccessCodeResponseStatus["SMALLER_THAN_MINIMUM_LENGTH"] = 5] = "SMALLER_THAN_MINIMUM_LENGTH";
    AccessCodeResponseStatus[AccessCodeResponseStatus["LARGER_THAN_MAXIMUM_LENGTH"] = 6] = "LARGER_THAN_MAXIMUM_LENGTH";
    AccessCodeResponseStatus[AccessCodeResponseStatus["INVALID_CHARACTER"] = 7] = "INVALID_CHARACTER";
    AccessCodeResponseStatus[AccessCodeResponseStatus["INVALID_REQUEST"] = 8] = "INVALID_REQUEST";
    AccessCodeResponseStatus[AccessCodeResponseStatus["DOES_NOT_EXIST"] = 9] = "DOES_NOT_EXIST";
})(AccessCodeResponseStatus || (AccessCodeResponseStatus = {}));
/**
 * @group Lock
 */
export var AccessCodeManagementEvent;
(function (AccessCodeManagementEvent) {
    AccessCodeManagementEvent["ACCESS_CODES_UPDATED"] = "update-access-codes";
})(AccessCodeManagementEvent || (AccessCodeManagementEvent = {}));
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
export class AccessCodeManagement extends EventEmitter {
    accessCodeService;
    minimumLength;
    maximumLength;
    maximumAccessCodes;
    accessCodes = new Map();
    /**
     * A counter which goes up by one whenever the codes change.
     * How the Home app uses the Configuration State characteristic is not confirmed; a change counter is the usual meaning.
     */
    configurationState = 0;
    /**
     * Instantiates a new AccessCodeManagement.
     *
     * @param {AccessCodeManagementOptions} options - the limits of the lock, the codes it holds and your own AccessCode service
     */
    constructor(options = {}) {
        super();
        this.minimumLength = options.minimumLength ?? 4;
        this.maximumLength = options.maximumLength ?? 8;
        this.maximumAccessCodes = options.maximumAccessCodes ?? 16;
        for (const { identifier, accessCode } of options.accessCodes ?? []) {
            this.accessCodes.set(identifier, accessCode);
        }
        this.accessCodeService = options.service || new Service.AccessCode();
        this.setupServiceHandlers();
    }
    /**
     * @returns the AccessCode service
     */
    getService() {
        return this.accessCodeService;
    }
    /**
     * @returns the codes stored on the lock, in the order of their identifiers
     */
    getAccessCodes() {
        return [...this.accessCodes]
            .sort(([a], [b]) => a - b)
            .map(([identifier, accessCode]) => ({ identifier, accessCode }));
    }
    /**
     * Whether a code typed on the keypad is one of the stored codes.
     *
     * @param accessCode - the code which was typed
     */
    hasAccessCode(accessCode) {
        return [
            ...this.accessCodes.values(),
        ].includes(accessCode);
    }
    /**
     * This destroys the AccessCodeManagement.
     * It unregisters the SET handler it has associated with the given AccessCode service.
     * It removes all event handlers which were registered to this object.
     */
    destroy() {
        this.removeAllListeners();
        this.accessCodeService.getCharacteristic(Characteristic.AccessCodeControlPoint).removeOnSet();
    }
    handleControlPointWrite(value) {
        let operation;
        let results;
        let changed = false;
        try {
            const objects = tlv.decodeWithLists(Buffer.from(value, 'base64'));
            const operationData = objects[AccessCodeControlTypes.OPERATION_TYPE];
            operation = operationData
                ? tlv.readVariableUIntLE(operationData)
                : undefined;
            const requestData = objects[AccessCodeControlTypes.REQUEST];
            const requests = (requestData === undefined
                ? []
                : Array.isArray(requestData)
                    ? requestData
                    : [requestData])
                .map((data) => {
                const fields = tlv.decode(data);
                const identifier = fields[AccessCodeControlRequestTypes.IDENTIFIER];
                return {
                    identifier: identifier
                        ? tlv.readVariableUIntLE(identifier)
                        : undefined,
                    accessCode: fields[AccessCodeControlRequestTypes.ACCESS_CODE]?.toString('utf8'),
                };
            });
            switch (operation) {
                case AccessCodeOperation.LIST:
                    results = this.getAccessCodes().map(code => ({ ...code, status: AccessCodeResponseStatus.SUCCESS }));
                    break;
                case AccessCodeOperation.READ:
                    results = requests.map(({ identifier }) => this.read(identifier));
                    break;
                case AccessCodeOperation.ADD:
                    results = requests.map(({ accessCode }) => this.add(accessCode));
                    break;
                case AccessCodeOperation.UPDATE:
                    results = requests.map(({ identifier, accessCode }) => this.update(identifier, accessCode));
                    break;
                case AccessCodeOperation.REMOVE:
                    results = requests.map(({ identifier }) => this.remove(identifier));
                    break;
                default:
                    results = [
                        { status: AccessCodeResponseStatus.INVALID_REQUEST },
                    ];
            }
            // READ never changes anything, and LIST has no requests
            changed = operation !== AccessCodeOperation.LIST && operation !== AccessCodeOperation.READ
                && results.some(result => result.status === AccessCodeResponseStatus.SUCCESS);
        }
        catch {
            results = [
                { status: AccessCodeResponseStatus.INVALID_REQUEST },
            ];
        }
        if (changed) {
            this.configurationState = this.configurationState >= 0xFFFF
                ? 1
                : this.configurationState + 1;
            this.accessCodeService.updateCharacteristic(Characteristic.ConfigurationState, this.configurationState);
            const accessCodes = this.getAccessCodes();
            setTimeout(() => {
                // the codes of this write, not the state at the time the timer fires: another write may have followed by then
                this.emit(AccessCodeManagementEvent.ACCESS_CODES_UPDATED, accessCodes);
            }, 0).unref();
        }
        return this.encodeResponse(operation, results).toString('base64');
    }
    read(identifier) {
        const accessCode = identifier === undefined
            ? undefined
            : this.accessCodes.get(identifier);
        return accessCode === undefined
            ? { identifier, status: AccessCodeResponseStatus.DOES_NOT_EXIST }
            : { identifier, accessCode, status: AccessCodeResponseStatus.SUCCESS };
    }
    add(accessCode) {
        const invalid = this.validate(accessCode);
        if (invalid !== undefined || accessCode === undefined) {
            return { accessCode, status: invalid ?? AccessCodeResponseStatus.INVALID_REQUEST };
        }
        if (this.accessCodes.size >= this.maximumAccessCodes) {
            return { accessCode, status: AccessCodeResponseStatus.EXCEEDED_MAXIMUM_ALLOWED_ACCESS_CODES };
        }
        let identifier = 0;
        while (this.accessCodes.has(identifier)) {
            identifier++;
        }
        this.accessCodes.set(identifier, accessCode);
        return { identifier, accessCode, status: AccessCodeResponseStatus.SUCCESS };
    }
    update(identifier, accessCode) {
        if (identifier === undefined || !this.accessCodes.has(identifier)) {
            return { identifier, status: AccessCodeResponseStatus.DOES_NOT_EXIST };
        }
        const invalid = this.validate(accessCode, identifier);
        if (invalid !== undefined || accessCode === undefined) {
            return { identifier, status: invalid ?? AccessCodeResponseStatus.INVALID_REQUEST };
        }
        this.accessCodes.set(identifier, accessCode);
        return { identifier, accessCode, status: AccessCodeResponseStatus.SUCCESS };
    }
    remove(identifier) {
        const result = this.read(identifier);
        if (result.status === AccessCodeResponseStatus.SUCCESS && identifier !== undefined) {
            this.accessCodes.delete(identifier);
        }
        return result;
    }
    /**
     * @returns the status for a code which cannot be stored, or `undefined` for a code which can
     */
    validate(accessCode, ignoreIdentifier) {
        if (accessCode === undefined) {
            return AccessCodeResponseStatus.INVALID_REQUEST;
        }
        if (!/^\d*$/.test(accessCode)) {
            return AccessCodeResponseStatus.INVALID_CHARACTER;
        }
        if (accessCode.length < this.minimumLength) {
            return AccessCodeResponseStatus.SMALLER_THAN_MINIMUM_LENGTH;
        }
        if (accessCode.length > this.maximumLength) {
            return AccessCodeResponseStatus.LARGER_THAN_MAXIMUM_LENGTH;
        }
        for (const [identifier, existing] of this.accessCodes) {
            if (existing === accessCode && identifier !== ignoreIdentifier) {
                return AccessCodeResponseStatus.DUPLICATE;
            }
        }
        return undefined;
    }
    encodeResponse(operation, results) {
        const responses = results.map((result) => {
            const fields = [];
            if (result.identifier !== undefined) {
                fields.push(tlv.encode(AccessCodeControlResponseTypes.IDENTIFIER, tlv.writeVariableUIntLE(result.identifier)));
            }
            if (result.accessCode !== undefined) {
                fields.push(tlv.encode(AccessCodeControlResponseTypes.ACCESS_CODE, result.accessCode));
            }
            fields.push(tlv.encode(AccessCodeControlResponseTypes.FLAGS, 0), tlv.encode(AccessCodeControlResponseTypes.STATUS_CODE, result.status));
            return Buffer.concat(fields);
        });
        return Buffer.concat([
            // the operation is echoed: Apple's HomeKit daemon is reported to crash on an answer without it
            tlv.encode(AccessCodeControlTypes.OPERATION_TYPE, operation ?? 0),
            // an empty list is no entry at all, not an entry of zero length
            ...(responses.length > 0
                ? [
                    tlv.encode(AccessCodeControlTypes.RESPONSE, responses),
                ]
                : []),
        ]);
    }
    setupServiceHandlers() {
        this.accessCodeService.getCharacteristic(Characteristic.AccessCodeSupportedConfiguration)
            .updateValue(Buffer.concat([
            tlv.encode(AccessCodeSupportedConfigurationTypes.CHARACTER_SET, CHARACTER_SET_ARABIC_NUMERALS),
            tlv.encode(AccessCodeSupportedConfigurationTypes.MINIMUM_VALUE_LENGTH, this.minimumLength),
            tlv.encode(AccessCodeSupportedConfigurationTypes.MAXIMUM_VALUE_LENGTH, this.maximumLength),
            tlv.encode(AccessCodeSupportedConfigurationTypes.MAXIMUM_ACCESS_CODES, this.maximumAccessCodes),
        ]).toString('base64'));
        this.accessCodeService.getCharacteristic(Characteristic.ConfigurationState)
            .updateValue(this.configurationState);
        this.accessCodeService.getCharacteristic(Characteristic.AccessCodeControlPoint)
            .onSet(value => this.handleControlPointWrite(value))
            .updateValue('');
    }
}
//# sourceMappingURL=AccessCodeManagement.js.map