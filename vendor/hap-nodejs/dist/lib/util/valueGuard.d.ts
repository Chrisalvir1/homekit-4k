import type { CharacteristicValue, Nullable } from '../../types.js';
import type { Characteristic } from '../Characteristic.js';
/**
 * A characteristic's guard: it takes a value the characteristic has cleaned up and answers the value stored in its place.
 */
export type ValueGuard = (value: Nullable<CharacteristicValue>) => Nullable<CharacteristicValue>;
/**
 * The install `Characteristic` lends: it gives the one characteristic a clean-up step that runs the class's and answers the guard's value for its result,
 * and answers a disposable that takes that step away.
 */
export type GuardInstall = (characteristic: Characteristic, guard: ValueGuard) => Disposable;
/**
 * Takes the install `Characteristic` lends from its static block as the class loads.
 * @param lent - The install.
 */
export declare function lendGuardInstall(lent: GuardInstall): void;
/**
 * Sets a guard on one characteristic that holds none. The install is lent as the class loads, and a caller imports the class first, which is why it is always
 * lent here.
 * @param characteristic - The characteristic.
 * @param guard - The guard.
 * @returns A disposable that takes the guard away, the characteristic storing every value as written again.
 */
export declare function guardValues(characteristic: Characteristic, guard: ValueGuard): Disposable;
/**
 * Whether a characteristic stores a value as written: true for one with no guard, and for one with a guard, whether the guard answers the value as it is.
 * @param characteristic - The characteristic.
 * @param value - The value, as the characteristic would clean it up.
 * @returns Whether the value is stored as written.
 */
export declare function admitsValue(characteristic: Characteristic, value: Nullable<CharacteristicValue>): boolean;
