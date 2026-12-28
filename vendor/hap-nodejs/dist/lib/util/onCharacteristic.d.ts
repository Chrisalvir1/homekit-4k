import type { CharacteristicValue } from '../../types.js';
import type { Characteristic, CharacteristicChange, CharacteristicContext, CharacteristicGetCallback, CharacteristicSetCallback } from '../Characteristic.js';
import type { HAPConnection } from './eventedhttp.js';
interface CharacteristicListeners {
    change: (change: CharacteristicChange) => void;
    get: (callback: CharacteristicGetCallback, context: CharacteristicContext, connection?: HAPConnection) => void;
    set: (value: CharacteristicValue, callback: CharacteristicSetCallback, context: CharacteristicContext, connection?: HAPConnection) => void;
}
/**
 * Registers a listener of a characteristic's `get`, `set` or `change` event, answering a registration whose disposal removes it. This is how a camera
 * part listens on a service it can adopt: the part holds each registration on the stack it releases where it is destroyed, which means a part built
 * later over the same service is the only one that hears it.
 *
 * The listener is registered through the characteristic's `EventEmitter` base, since the characteristic's overloads of `on` take no event named by a type
 * parameter, and it is typed by the event all the same.
 * @param characteristic - The characteristic to listen on.
 * @param event - The event.
 * @param listener - The listener, typed by the event.
 * @returns The registration, whose disposal removes the listener.
 */
export declare function onCharacteristic<E extends keyof CharacteristicListeners>(characteristic: Characteristic, event: E, listener: CharacteristicListeners[E]): Disposable;
export {};
