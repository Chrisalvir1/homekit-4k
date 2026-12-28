import type { CharacteristicValue, Nullable } from '../../types.js';
import type { Characteristic, CharacteristicContext } from '../Characteristic.js';
/**
 * The report `Characteristic` lends: it raises a change listener's thrown value as the characteristic's warning.
 */
export type ListenerReport = (characteristic: Characteristic, error: unknown) => void;
/**
 * Takes the report `Characteristic` lends from its static block as the class loads.
 * @param lent - The report.
 */
export declare function lendListenerReport(lent: ListenerReport): void;
/**
 * Updates a characteristic as `updateValue` does, and reports a change listener's throw as the characteristic's warning.
 * @param characteristic - The characteristic.
 * @param value - The new value.
 */
export declare function guardedUpdate(characteristic: Characteristic, value: Nullable<CharacteristicValue>): void;
/**
 * Sends a characteristic's value as an event notification, as `sendEventNotification` does, and reports a change listener's throw as the characteristic's
 * warning.
 * @param characteristic - The characteristic.
 * @param value - The value.
 * @param context - Passed to the listeners of the change event.
 */
export declare function guardedEventNotification(characteristic: Characteristic, value: CharacteristicValue, context?: CharacteristicContext): void;
