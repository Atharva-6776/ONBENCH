import { describe, expect, it } from 'vitest';
import {
  getConfirmationDeadline,
  getPayoutReleaseAt,
  isValidMeetingUrl,
} from '../src/domain/session';

describe('session domain helpers', () => {
  it('validates http(s) meeting URLs', () => {
    expect(isValidMeetingUrl('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(isValidMeetingUrl('http://localhost:3000/room')).toBe(true);
    expect(isValidMeetingUrl('javascript:alert(1)')).toBe(false);
    expect(isValidMeetingUrl('')).toBe(false);
    expect(isValidMeetingUrl('not a url')).toBe(false);
  });

  it('computes confirmation deadline 24h after completion', () => {
    const completedAt = new Date('2026-12-20T12:00:00Z');
    expect(getConfirmationDeadline(completedAt).toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });

  it('computes payout release 24h after confirmation', () => {
    const confirmedAt = new Date('2026-12-21T12:00:00Z');
    expect(getPayoutReleaseAt(confirmedAt).toISOString()).toBe('2026-12-22T12:00:00.000Z');
  });
});
