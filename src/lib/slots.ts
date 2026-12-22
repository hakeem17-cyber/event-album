// Wish slot release: the event's wish limit opens in equal hourly batches.
// Spec: "Wish slot release" in the build spec.

const HOUR_MS = 60 * 60 * 1000;

export type SlotConfig = {
  wishLimit: number;
  durationHours: number;
  startsAt: Date;
};

/** Slots open once `hoursStarted` hours of the event have begun. */
export function slotsAfterHours(wishLimit: number, durationHours: number, hoursStarted: number): number {
  if (durationHours <= 0 || wishLimit <= 0 || hoursStarted <= 0) return 0;
  if (hoursStarted >= durationHours) return wishLimit;
  return Math.floor((wishLimit * hoursStarted) / durationHours);
}

/** How many hours of the event have started at `now` (0 before the start). */
export function hoursStarted(config: SlotConfig, now: Date): number {
  const elapsed = now.getTime() - config.startsAt.getTime();
  if (elapsed < 0) return 0;
  return Math.min(config.durationHours, Math.floor(elapsed / HOUR_MS) + 1);
}

/** Slots released so far at `now`. */
export function slotsReleased(config: SlotConfig, now: Date): number {
  return slotsAfterHours(config.wishLimit, config.durationHours, hoursStarted(config, now));
}

/** The next release after `now`, or null when everything is already open. */
export function nextRelease(config: SlotConfig, now: Date): { at: Date; slots: number } | null {
  const started = hoursStarted(config, now);
  for (let h = started + 1; h <= config.durationHours; h++) {
    const added =
      slotsAfterHours(config.wishLimit, config.durationHours, h) -
      slotsAfterHours(config.wishLimit, config.durationHours, started);
    if (added > 0) {
      return { at: new Date(config.startsAt.getTime() + (h - 1) * HOUR_MS), slots: added };
    }
  }
  return null;
}

/** The full schedule, one row per hour of the event. */
export function releaseSchedule(config: SlotConfig): { at: Date; batch: number; total: number }[] {
  const rows = [];
  let previous = 0;
  for (let h = 1; h <= config.durationHours; h++) {
    const total = slotsAfterHours(config.wishLimit, config.durationHours, h);
    rows.push({ at: new Date(config.startsAt.getTime() + (h - 1) * HOUR_MS), batch: total - previous, total });
    previous = total;
  }
  return rows;
}

/**
 * The next release after `now` given how many slots are actually open, which can be
 * ahead of the schedule when the host opened a batch early.
 */
export function nextReleaseFrom(config: SlotConfig, now: Date, released: number): { at: Date; slots: number } | null {
  for (const row of releaseSchedule(config)) {
    if (row.at.getTime() > now.getTime() && row.total > released) return { at: row.at, slots: row.total - released };
  }
  return null;
}
