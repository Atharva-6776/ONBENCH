import { describe, expect, it } from 'vitest';
import { canConsumeHourPack, isAvailableNowActive } from '../src/domain/slice9';

describe('slice 9 domain helpers', () => {
  it('checks hour pack balance and expiry', () => {
    const now = new Date('2026-12-21T10:00:00Z');
    const future = new Date('2027-01-21T10:00:00Z');
    const past = new Date('2026-12-20T10:00:00Z');

    expect(canConsumeHourPack(120, 60, future, now)).toBe(true);
    expect(canConsumeHourPack(30, 60, future, now)).toBe(false);
    expect(canConsumeHourPack(120, 60, past, now)).toBe(false);
  });

  it('checks available now active window', () => {
    const now = new Date('2026-12-21T10:00:00Z');
    expect(isAvailableNowActive(true, new Date('2026-12-21T11:00:00Z'), now)).toBe(true);
    expect(isAvailableNowActive(true, new Date('2026-12-21T09:00:00Z'), now)).toBe(false);
    expect(isAvailableNowActive(false, new Date('2026-12-21T11:00:00Z'), now)).toBe(false);
  });
});
