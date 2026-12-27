import { describe, expect, it } from 'vitest';
import {
  addMinutesIso,
  BOOKING_STATES,
  canTransition,
  computeBookingAmounts,
  effectiveState,
  formatInr,
  isAllowedDuration,
  isBookingState,
  stateLabel,
  validateBookingRequest,
} from '../src/domain/booking';

describe('computeBookingAmounts', () => {
  it('charges the hourly rate pro rata and takes 15 percent from the engineer', () => {
    expect(computeBookingAmounts(1200, 60)).toEqual({
      amountInr: 1200,
      platformFeeInr: 180,
      engineerPayoutInr: 1020,
    });
    expect(computeBookingAmounts(1200, 90)).toEqual({
      amountInr: 1800,
      platformFeeInr: 270,
      engineerPayoutInr: 1530,
    });
    expect(computeBookingAmounts(800, 30)).toEqual({
      amountInr: 400,
      platformFeeInr: 60,
      engineerPayoutInr: 340,
    });
  });
  it('prices a full day as 8 hours', () => {
    expect(computeBookingAmounts(1000, 480).amountInr).toBe(8000);
  });
  it('rounds halves up like the database does', () => {
    // 801 per hour for 30 minutes is 400.5, which rounds to 401.
    expect(computeBookingAmounts(801, 30).amountInr).toBe(401);
    // 10 INR with 15 percent fee is 1.5, which rounds to 2.
    expect(computeBookingAmounts(20, 30).platformFeeInr).toBe(2);
  });
  it('never makes the payout negative', () => {
    for (const rate of [100, 101, 999, 50000]) {
      for (const minutes of [30, 60, 90, 120, 480]) {
        const result = computeBookingAmounts(rate, minutes);
        expect(result.engineerPayoutInr).toBeGreaterThanOrEqual(0);
        expect(result.amountInr).toBe(result.platformFeeInr + result.engineerPayoutInr);
      }
    }
  });
});

describe('durations', () => {
  it('allows only 30, 60, 90, 120 and 480 minutes', () => {
    for (const minutes of [30, 60, 90, 120, 480]) {
      expect(isAllowedDuration(minutes)).toBe(true);
    }
    for (const minutes of [0, 15, 45, 150, 240, 481]) {
      expect(isAllowedDuration(minutes)).toBe(false);
    }
  });
  it('adds minutes to an ISO time', () => {
    expect(addMinutesIso('2026-12-20T10:00:00.000Z', 90)).toBe('2026-12-20T11:30:00.000Z');
  });
});

describe('validateBookingRequest', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');

  it('accepts a normal request', () => {
    expect(
      validateBookingRequest('2026-12-18T10:00:00.000Z', '2026-12-18T11:00:00.000Z', now)
    ).toBeNull();
  });
  it('accepts a full day', () => {
    expect(
      validateBookingRequest('2026-12-18T04:00:00.000Z', '2026-12-18T12:00:00.000Z', now)
    ).toBeNull();
  });
  it('rejects odd lengths', () => {
    expect(
      validateBookingRequest('2026-12-18T10:00:00.000Z', '2026-12-18T12:30:00.000Z', now)
    ).toMatch(/30, 60, 90 or 120/);
  });
  it('rejects times off the half hour', () => {
    expect(
      validateBookingRequest('2026-12-18T10:15:00.000Z', '2026-12-18T11:15:00.000Z', now)
    ).toMatch(/half hour/);
  });
  it('needs 2 hours of lead time', () => {
    expect(
      validateBookingRequest('2026-12-16T06:30:00.000Z', '2026-12-16T07:30:00.000Z', now)
    ).toMatch(/2 hours/);
    expect(
      validateBookingRequest('2026-12-16T07:00:00.000Z', '2026-12-16T08:00:00.000Z', now)
    ).toBeNull();
  });
  it('rejects the past and more than 60 days ahead', () => {
    expect(
      validateBookingRequest('2026-12-10T10:00:00.000Z', '2026-12-10T11:00:00.000Z', now)
    ).toMatch(/2 hours/);
    expect(
      validateBookingRequest('2027-03-01T10:00:00.000Z', '2027-03-01T11:00:00.000Z', now)
    ).toMatch(/60 days/);
  });
  it('rejects end before start and unparseable values', () => {
    expect(
      validateBookingRequest('2026-12-18T11:00:00.000Z', '2026-12-18T10:00:00.000Z', now)
    ).toMatch(/after the start/);
    expect(validateBookingRequest('nope', '', now)).toMatch(/valid/);
  });
});

describe('state machine', () => {
  it('allows exactly the transitions the database allows', () => {
    const allowed: [string, string][] = [
      ['requested', 'accepted'],
      ['requested', 'declined'],
      ['requested', 'expired'],
      ['requested', 'cancelled'],
      ['accepted', 'paid'],
      ['accepted', 'expired'],
      ['accepted', 'cancelled'],
      ['paid', 'cancelled'],
    ];
    for (const from of BOOKING_STATES) {
      for (const to of BOOKING_STATES) {
        const expected = allowed.some(([a, b]) => a === from && b === to);
        expect(canTransition(from, to)).toBe(expected);
      }
    }
  });
  it('lets paid bookings only be cancelled', () => {
    expect(canTransition('paid', 'cancelled')).toBe(true);
    expect(canTransition('paid', 'accepted')).toBe(false);
    expect(canTransition('paid', 'expired')).toBe(false);
  });
  it('treats declined, expired and cancelled as final', () => {
    for (const state of ['declined', 'expired', 'cancelled'] as const) {
      for (const to of BOOKING_STATES) {
        expect(canTransition(state, to)).toBe(false);
      }
    }
  });
});

describe('effectiveState', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');
  it('shows an unanswered old request as expired', () => {
    expect(effectiveState('requested', '2026-12-16T04:59:00.000Z', now)).toBe('expired');
    expect(effectiveState('requested', '2026-12-16T05:00:00.000Z', now)).toBe('expired');
  });
  it('shows an unpaid accepted booking past its deadline as expired', () => {
    const later = '2026-12-30T00:00:00.000Z';
    expect(effectiveState('accepted', later, now, '2026-12-16T04:00:00.000Z')).toBe('expired');
    expect(effectiveState('accepted', later, now, '2026-12-16T06:00:00.000Z')).toBe('accepted');
    expect(effectiveState('accepted', later, now, null)).toBe('accepted');
    expect(effectiveState('paid', later, now, '2026-12-16T04:00:00.000Z')).toBe('paid');
  });
  it('keeps a fresh request and every other state as it is', () => {
    expect(effectiveState('requested', '2026-12-16T06:00:00.000Z', now)).toBe('requested');
    expect(effectiveState('accepted', '2026-12-01T00:00:00.000Z', now)).toBe('accepted');
    expect(effectiveState('declined', '2026-12-01T00:00:00.000Z', now)).toBe('declined');
  });
});

describe('labels and formatting', () => {
  it('recognises booking states', () => {
    expect(isBookingState('accepted')).toBe(true);
    expect(isBookingState('paid')).toBe(true);
    expect(isBookingState('released')).toBe(false);
    expect(isBookingState(null)).toBe(false);
  });
  it('has a label for every state', () => {
    for (const state of BOOKING_STATES) {
      expect(stateLabel(state)).not.toBe('Unknown');
    }
    expect(stateLabel('nope')).toBe('Unknown');
  });
  it('formats rupees', () => {
    expect(formatInr(1200)).toMatch(/1,200/);
    expect(formatInr(1200)).toMatch(/₹/);
  });
});
