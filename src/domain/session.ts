import { CONFIRMATION_WINDOW_HOURS, HOLDBACK_HOURS } from '../config/rules';

export function isValidMeetingUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getConfirmationDeadline(completedAt: Date): Date {
  return new Date(completedAt.getTime() + CONFIRMATION_WINDOW_HOURS * 60 * 60 * 1000);
}

export function getPayoutReleaseAt(confirmedAt: Date): Date {
  return new Date(confirmedAt.getTime() + HOLDBACK_HOURS * 60 * 60 * 1000);
}
