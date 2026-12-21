export function canConsumeHourPack(
  remainingMinutes: number,
  requestedMinutes: number,
  expiresAt: Date,
  now: Date = new Date()
): boolean {
  return (
    expiresAt.getTime() > now.getTime() &&
    requestedMinutes > 0 &&
    remainingMinutes >= requestedMinutes
  );
}

export function isAvailableNowActive(
  availableNow: boolean,
  until: Date | null,
  now: Date = new Date()
): boolean {
  if (!availableNow || !until) {
    return false;
  }
  return until.getTime() > now.getTime();
}
