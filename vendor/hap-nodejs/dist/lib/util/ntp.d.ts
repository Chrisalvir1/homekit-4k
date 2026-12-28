/**
 * Converts a wall clock time to NTP time in 32.32 fixed point: whole seconds since 1900-01-01 above 32 bits of fraction, the fraction floored. The value is
 * unreduced: it passes 2^64 on 2036-02-07 when the seconds pass 2^32, and a writer of a 64-bit NTP field reduces it modulo 2^64 for the era.
 * @param unixMilliseconds - The wall clock in whole milliseconds since the Unix epoch.
 * @returns The NTP time.
 */
export declare function ntpTime(unixMilliseconds: number): bigint;
/**
 * Serial arithmetic modulo 2^64: the signed distance from one NTP time to another. A span across the NTP era's wrap reads as the short way round.
 * @param from - The time the distance is read from.
 * @param to - The time the distance is read to.
 * @returns The distance, negative when `to` lies before `from`.
 */
export declare function distance(from: bigint, to: bigint): bigint;
/**
 * Converts a span of a track's ticks to an NTP time span in 32.32 fixed point, the fraction divided toward zero.
 * @param ticks - The span in the track's ticks.
 * @param timescale - The track's ticks in a second, never 0.
 * @returns The span in NTP units.
 */
export declare function ntpSpan(ticks: bigint, timescale: bigint): bigint;
/**
 * Converts a 64-bit NTP time to the wall clock it names nearest a wall clock the caller passes, which settles its era: the caller's wall clock moved by the
 * distance from that wall clock's own NTP time, rounded to the nearest millisecond, for a time before it as for one after. The NTP time {@link ntpTime}
 * gives a whole millisecond reads back as that millisecond.
 * @param ntp - The NTP time, read modulo 2^64.
 * @param near - The wall clock in whole milliseconds since the Unix epoch.
 * @returns The wall clock in whole milliseconds since the Unix epoch.
 */
export declare function wallClockOf(ntp: bigint, near: number): number;
