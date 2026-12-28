import type { Characteristic } from '../../Characteristic.js';
import type { StateChangeDelegate } from '../../controller/index.js';
import type { StreamingEnabledChange } from '../OperatingModePolicy.js';
/**
 * One stream service's own Streaming Enabled: it reports each change to the service's hook with the service's sensor and place and the change's value and
 * reason, then calls the state-change delegate that persists it, and writes a restored value and the reset each under its own reason. A write or an
 * update that leaves the value as it stands reports nothing, while the owner's restore and reset report the value each writes. The owner registers
 * the listener at the point its own order needs and names what a change to false runs first, because the release of every held answer and the end of every
 * session must come before the hook and the delegate, whose throw would otherwise leave them undone: an owner whose policy listener ends its sessions
 * registers after that listener, and one that ends its own sessions passes that work to the listener.
 */
export declare class StreamingEnabledSwitch {
    private readonly characteristic;
    private readonly sensorUUID;
    private readonly where;
    private readonly onChange?;
    private stateChangeDelegate?;
    private ownChange?;
    /**
     * Holds one service's Streaming Enabled. The switch hears none of its changes until {@link listen} registers its listener.
     * @param characteristic - The service's Streaming Enabled.
     * @param sensorUUID - The video sensor the service streams, in lowercase, which each change reports.
     * @param where - Whether the service streams views at home or from away, which each change reports.
     * @param onChange - Called once for each change, before the state-change delegate.
     */
    constructor(characteristic: Characteristic, sensorUUID: string, where: StreamingEnabledChange['where'], onChange?: (change: StreamingEnabledChange) => void);
    /**
     * The value of Streaming Enabled.
     */
    get value(): boolean;
    /**
     * Registers the switch's listener of Streaming Enabled. A change that leaves the value as it stands runs nothing, unless it is the owner's own restore or
     * reset. A change to false runs `onDisabled` first; each change then reaches the hook, reporting the restore's or the reset's reason for the owner's own
     * writes and a write's or an update's for every other change, and then the state-change delegate.
     * @param onDisabled - What a change to false runs before the hook and the state-change delegate, for an owner that ends its own sessions.
     * @returns The registration, which the owner releases where it is destroyed, since an owner built later over the same service registers its own.
     */
    listen(onDisabled?: () => void): Disposable;
    /**
     * Writes a persisted value under the restore's reason, applying it only when it is a boolean.
     * @param value - The persisted value.
     */
    restore(value: unknown): void;
    /**
     * Writes the default, true, under the reset's reason.
     */
    reset(): void;
    /**
     * Sets the delegate a change of Streaming Enabled calls, which is how the owner persists it.
     * @param delegate - The delegate, or `undefined` to clear it.
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    private write;
}
