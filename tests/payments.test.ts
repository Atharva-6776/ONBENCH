import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  calculateEngineerPayoutInr,
  canClientCancelPaidBooking,
  getPaymentDeadline,
  isPaymentWindowOpen,
} from '../src/domain/payment';
import { FakePaymentProvider, verifyWebhookSignature } from '../src/lib/payments';

describe('payment domain helpers', () => {
  it('caps payment deadline at startAt when startAt is sooner than 24h', () => {
    const respondedAt = new Date('2026-12-20T10:00:00Z');
    const startAt = new Date('2026-12-20T18:00:00Z');
    expect(getPaymentDeadline(respondedAt, startAt).toISOString()).toBe(startAt.toISOString());
  });

  it('uses respondedAt + 24h when startAt is more than 24h away', () => {
    const respondedAt = new Date('2026-12-20T10:00:00Z');
    const startAt = new Date('2026-12-22T10:00:00Z');
    expect(getPaymentDeadline(respondedAt, startAt).toISOString()).toBe('2026-12-21T10:00:00.000Z');
  });

  it('checks whether payment window is open', () => {
    const respondedAt = new Date('2026-12-20T10:00:00Z');
    const startAt = new Date('2026-12-22T10:00:00Z');
    expect(isPaymentWindowOpen(respondedAt, startAt, new Date('2026-12-21T09:59:59Z'))).toBe(true);
    expect(isPaymentWindowOpen(respondedAt, startAt, new Date('2026-12-21T10:00:00Z'))).toBe(false);
  });

  it('allows client to cancel paid booking only more than 24h before start', () => {
    const startAt = new Date('2026-12-22T10:00:00Z');
    expect(canClientCancelPaidBooking(startAt, new Date('2026-12-21T09:59:59Z'))).toBe(true);
    expect(canClientCancelPaidBooking(startAt, new Date('2026-12-21T10:00:00Z'))).toBe(false);
  });

  it('calculates engineer payout as 85% of booking amount', () => {
    expect(calculateEngineerPayoutInr(1000)).toBe(850);
    expect(calculateEngineerPayoutInr(2000)).toBe(1700);
  });
});

describe('FakePaymentProvider', () => {
  it('creates checkout, confirms payment, and refunds', async () => {
    const provider = new FakePaymentProvider();
    const checkout = await provider.createCheckout({
      bookingId: 'b-1',
      amountInr: 1500,
      returnUrl: '/dashboard/client/bookings',
      cancelUrl: '/dashboard/client/bookings',
    });

    expect(checkout.providerRef).toMatch(/^fake_pay_/);
    expect(checkout.checkoutUrl).toContain(checkout.providerRef);

    const confirmed = await provider.confirmPayment({
      providerRef: checkout.providerRef,
    });
    expect(confirmed).toEqual({ status: 'succeeded' });

    const refunded = await provider.refund({
      providerRef: checkout.providerRef,
      amountInr: 1500,
    });
    expect(refunded.status).toBe('refunded');
    expect(refunded.refundRef).toMatch(/^fake_ref_/);
  });
});

describe('verifyWebhookSignature', () => {
  it('accepts a valid HMAC-SHA256 signature and rejects invalid ones', () => {
    const body = JSON.stringify({ event: 'payment.captured' });
    const secret = 'test_webhook_secret';
    const validSig = createHmac('sha256', secret).update(body).digest('hex');

    expect(verifyWebhookSignature(body, validSig, secret)).toBe(true);
    expect(verifyWebhookSignature(body, 'bad_sig', secret)).toBe(false);
    expect(verifyWebhookSignature(body, validSig, '')).toBe(false);
  });
});
