import { FREE_CANCELLATION_HOURS, PAYMENT_WINDOW_HOURS } from '../config/rules';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

// The payment deadline is at least this long before the session starts.
// Mirrors the slice 6 migration.
export const PAYMENT_DEADLINE_BUFFER_MINUTES = 30;

export type PaymentStatus = 'pending' | 'succeeded' | 'refunded' | 'cancelled';

export function isPaymentStatus(value: unknown): value is PaymentStatus {
  return (
    value === 'pending' || value === 'succeeded' || value === 'refunded' || value === 'cancelled'
  );
}

export function paymentStatusLabel(status: unknown): string {
  switch (status) {
    case 'pending':
      return 'Payment started, not completed';
    case 'succeeded':
      return 'Paid (held until the session)';
    case 'refunded':
      return 'Refunded';
    case 'cancelled':
      return 'Payment cancelled';
    default:
      return 'No payment yet';
  }
}

// When the client must pay by: 24 hours after acceptance, but never later
// than 30 minutes before the session starts.
export function paymentDeadline(acceptedAtIso: string, startIso: string): string {
  const byWindow = Date.parse(acceptedAtIso) + PAYMENT_WINDOW_HOURS * HOUR_MS;
  const byStart = Date.parse(startIso) - PAYMENT_DEADLINE_BUFFER_MINUTES * MINUTE_MS;
  return new Date(Math.min(byWindow, byStart)).toISOString();
}

// True while an accepted booking can still be paid.
export function canPayNow(
  state: string,
  paymentDueAt: string | null,
  startIso: string,
  now: Date = new Date()
): boolean {
  if (state !== 'accepted' || paymentDueAt === null) {
    return false;
  }
  return Date.parse(paymentDueAt) > now.getTime() && Date.parse(startIso) > now.getTime();
}

// A client may cancel a paid booking for a full refund only when the
// session starts more than 24 hours from now. An engineer may always cancel.
export function canClientCancelPaid(startIso: string, now: Date = new Date()): boolean {
  return Date.parse(startIso) > now.getTime() + FREE_CANCELLATION_HOURS * HOUR_MS;
}
