import { describe, expect, it } from 'vitest';
import {
  canClientCancelPaid,
  canPayNow,
  isPaymentStatus,
  paymentDeadline,
  paymentStatusLabel,
} from '../src/domain/payment';
import { fakePaymentProvider, getPaymentProvider } from '../src/lib/payments/provider';

describe('paymentDeadline', () => {
  it('is 24 hours after acceptance when the session is far away', () => {
    expect(paymentDeadline('2026-12-16T05:00:00.000Z', '2026-12-25T10:00:00.000Z')).toBe(
      '2026-12-17T05:00:00.000Z'
    );
  });
  it('is capped 30 minutes before the session', () => {
    expect(paymentDeadline('2026-12-16T05:00:00.000Z', '2026-12-16T12:00:00.000Z')).toBe(
      '2026-12-16T11:30:00.000Z'
    );
  });
});

describe('canPayNow', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');
  const start = '2026-12-20T10:00:00.000Z';

  it('allows an accepted booking inside its payment window', () => {
    expect(canPayNow('accepted', '2026-12-17T05:00:00.000Z', start, now)).toBe(true);
  });
  it('refuses after the deadline', () => {
    expect(canPayNow('accepted', '2026-12-16T05:00:00.000Z', start, now)).toBe(false);
    expect(canPayNow('accepted', '2026-12-16T04:00:00.000Z', start, now)).toBe(false);
  });
  it('refuses every other state and a missing deadline', () => {
    for (const state of ['requested', 'paid', 'declined', 'expired', 'cancelled']) {
      expect(canPayNow(state, '2026-12-17T05:00:00.000Z', start, now)).toBe(false);
    }
    expect(canPayNow('accepted', null, start, now)).toBe(false);
  });
  it('refuses once the session has started', () => {
    expect(canPayNow('accepted', '2026-12-17T05:00:00.000Z', '2026-12-16T04:00:00.000Z', now)).toBe(
      false
    );
  });
});

describe('canClientCancelPaid', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');
  it('allows more than 24 hours before the start', () => {
    expect(canClientCancelPaid('2026-12-17T05:00:01.000Z', now)).toBe(true);
    expect(canClientCancelPaid('2026-12-20T05:00:00.000Z', now)).toBe(true);
  });
  it('refuses at or inside 24 hours', () => {
    expect(canClientCancelPaid('2026-12-17T05:00:00.000Z', now)).toBe(false);
    expect(canClientCancelPaid('2026-12-16T12:00:00.000Z', now)).toBe(false);
  });
});

describe('payment status', () => {
  it('recognises the four statuses only', () => {
    for (const status of ['pending', 'succeeded', 'refunded', 'cancelled']) {
      expect(isPaymentStatus(status)).toBe(true);
    }
    expect(isPaymentStatus('failed')).toBe(false);
    expect(isPaymentStatus(null)).toBe(false);
  });
  it('has a label for each', () => {
    expect(paymentStatusLabel('succeeded')).toMatch(/held/);
    expect(paymentStatusLabel('refunded')).toBe('Refunded');
    expect(paymentStatusLabel(null)).toBe('No payment yet');
  });
});

describe('fake payment provider', () => {
  it('points at the checkout page of the payment', () => {
    expect(fakePaymentProvider.checkoutPath('abc')).toBe('/dashboard/client/checkout/abc');
    expect(getPaymentProvider().name).toBe('fake');
  });
});
