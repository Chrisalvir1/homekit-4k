import type { CameraBufferEvent } from '../capabilities/cameraBuffer.js';
import type { CameraReporter } from '../diagnostics/CameraReporter.js';
/**
 * The most events the queue holds before it drops the oldest.
 */
export declare const EVENT_QUEUE_CAPACITY = 256;
/**
 * How far past a restored high-water mark the counter starts, which is why a crash between saves of the mark never reuses a sequence number.
 */
export declare const SKIP_AHEAD: bigint;
type WithoutSequenceNumber<Event> = Event extends unknown ? Omit<Event, 'sequenceNumber'> : never;
/**
 * An event as it is handed to the queue, which numbers it.
 */
export type CameraBufferEventInput = WithoutSequenceNumber<CameraBufferEvent>;
/**
 * The camera event queue: in memory, bounded, and delivered at least once. One bigint counter numbers every event, the uint32 characteristic shows its low 32
 * bits, and a sequence number read from the characteristic is lifted back to the counter's range by serial-number arithmetic. A wrap never reorders
 * events. A query never removes an event, only an acknowledgement covering its number does, and a query is inclusive, because a hub deduplicates by sequence
 * number and a duplicate is always preferred over a loss.
 *
 * When the queue is full it drops the oldest events and surfaces the loss as one Out of Resources CMAF error per overflow episode, kept while its
 * episode is open, rather than a problem: a hub may never read the queue, and overflow is a working camera's normal state. The queue does no storage
 * and no notification: its owner persists {@link sequenceNumber} as the high-water mark, hands it back as the restored mark, and notifies the
 * characteristic with {@link characteristicValue}.
 */
export declare class CameraEventQueue {
    private readonly capacity;
    private readonly reporter;
    private counter;
    private readonly events;
    private episodeError?;
    /**
     * @param options - The queue's capacity, {@link EVENT_QUEUE_CAPACITY} by default, its camera's reporter, and the high-water mark its owner restored, if any.
     * @param options.capacity - The most events the queue holds, an integer of at least 2.
     * @param options.reporter - The camera's reporter, through which an overflow writes its debug event.
     * @param options.restoredMark - The counter's last persisted value.
     */
    constructor({ capacity, reporter, restoredMark }: {
        capacity?: number;
        reporter: CameraReporter;
        restoredMark?: bigint;
    });
    /**
     * The sequence number of the latest event, the high-water mark the queue's owner persists.
     */
    get sequenceNumber(): bigint;
    /**
     * The value of Buffer Event Sequence Number: the counter's low 32 bits.
     */
    get characteristicValue(): number;
    /**
     * Numbers an event and queues it, dropping the oldest events when the queue is full.
     * @param event - The event.
     * @returns The event's sequence number.
     */
    enqueue(event: CameraBufferEventInput): bigint;
    /**
     * The queued events numbered at or after a sequence number, in order. Nothing is removed.
     * @param sequenceNumber - The first sequence number wanted, as read from the event TLVs or the characteristic.
     * @param limit - The most events answered, or 0 for every one.
     * @returns The events, each frozen.
     */
    query(sequenceNumber: bigint, limit?: bigint): CameraBufferEvent[];
    /**
     * Removes the queued events numbered at or before a sequence number, which closes an open overflow episode once the queue has room again.
     * @param sequenceNumber - The last sequence number acknowledged.
     */
    acknowledge(sequenceNumber: bigint): void;
    private overflow;
    private store;
    private lift;
}
export {};
