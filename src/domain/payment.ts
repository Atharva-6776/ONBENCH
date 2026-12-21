import {
  FREE_CANCELLATION_HOURS,
  PAYMENT_WINDOW_HOURS,
  PLATFORM_FEE_PERCENT,
} from '../config/rules';

export function getPaymentDeadline(respondedAt: Date, startAt: Date): Date {
  const windowEnd = new Date(respondedAt.getTime() + PAYMENT_WINDOW_HOURS * 60 * 60 * 1000);
  return windowEnd.getTime() < startAt.getTime() ? windowEnd : startAt;
}

export function isPaymentWindowOpen(
  respondedAt: Date,
  startAt: Date,
  now: Date = new Date()
): boolean {
  return getPaymentDeadline(respondedAt, startAt).getTime() > now.getTime();
}

export function canClientCancelPaidBooking(startAt: Date, now: Date = new Date()): boolean {
  const cutoff = new Date(startAt.getTime() - FREE_CANCELLATION_HOURS * 60 * 60 * 1000);
  return now.getTime() < cutoff.getTime();
}

export function calculateEngineerPayoutInr(amountInr: number): number {
  const fee = Math.round((amountInr * PLATFORM_FEE_PERCENT) / 100);
  return amountInr - fee;
}
