import { PLATFORM_FEE_PERCENT } from '../config/rules';

// These limits mirror the checks in the slice 5 migration.
export const BOOKING_RULES = {
  allowedMinutes: [30, 60, 90, 120, 480],
  minLeadHours: 2,
  maxDaysAhead: 60,
  maxOpenRequests: 5,
  noteMax: 500,
} as const;

export const DURATION_OPTIONS = [
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '60 minutes' },
  { minutes: 90, label: '90 minutes' },
  { minutes: 120, label: '120 minutes' },
  { minutes: 480, label: 'Full day (8 hours)' },
] as const;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const STEP_MS = 30 * 60 * 1000;

export type BookingState =
  | 'requested'
  | 'accepted'
  | 'paid'
  | 'completed'
  | 'confirmed'
  | 'released'
  | 'reviewed'
  | 'no_show'
  | 'disputed'
  | 'refunded'
  | 'partially_released'
  | 'declined'
  | 'expired'
  | 'cancelled';

export const BOOKING_STATES: readonly BookingState[] = [
  'requested',
  'accepted',
  'paid',
  'completed',
  'confirmed',
  'released',
  'reviewed',
  'no_show',
  'disputed',
  'refunded',
  'partially_released',
  'declined',
  'expired',
  'cancelled',
];

// The shared result type for every booking button and form.
export interface ActionState {
  ok: boolean;
  message: string;
}

export function isBookingState(value: unknown): value is BookingState {
  return typeof value === 'string' && (BOOKING_STATES as readonly string[]).includes(value);
}

// Mirrors the state machine guard in the database.
const ALLOWED_TRANSITIONS: Record<BookingState, readonly BookingState[]> = {
  requested: ['accepted', 'declined', 'expired', 'cancelled'],
  accepted: ['paid', 'expired', 'cancelled'],
  paid: ['cancelled', 'completed', 'no_show'],
  completed: ['confirmed', 'disputed'],
  confirmed: ['released'],
  released: ['reviewed'],
  reviewed: [],
  no_show: [],
  disputed: ['confirmed', 'refunded', 'partially_released'],
  refunded: [],
  partially_released: [],
  declined: [],
  expired: [],
  cancelled: [],
};

export function canTransition(from: BookingState, to: BookingState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

// A request nobody answered in time counts as expired even before the
// scheduled sweep has saved that fact.
export function effectiveState(
  state: BookingState,
  expiresAt: string,
  now: Date = new Date()
): BookingState {
  if (state === 'requested' && Date.parse(expiresAt) <= now.getTime()) {
    return 'expired';
  }
  return state;
}

export function stateLabel(state: unknown): string {
  switch (state) {
    case 'requested':
      return 'Waiting for the engineer';
    case 'accepted':
      return 'Accepted';
    case 'paid':
      return 'Paid (held)';
    case 'completed':
      return 'Completed (awaiting confirmation)';
    case 'confirmed':
      return 'Confirmed (payout pending)';
    case 'released':
      return 'Released';
    case 'reviewed':
      return 'Reviewed';
    case 'no_show':
      return 'No-show (refunded)';
    case 'disputed':
      return 'Disputed';
    case 'refunded':
      return 'Refunded';
    case 'partially_released':
      return 'Partially released';
    case 'declined':
      return 'Declined';
    case 'expired':
      return 'Expired (no answer in time)';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Unknown';
  }
}

// Whole-number division that rounds halves up, like the database's round().
function roundDiv(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

export interface BookingAmounts {
  amountInr: number;
  platformFeeInr: number;
  engineerPayoutInr: number;
}

// The client pays the full amount. The platform fee is taken out of what
// the engineer receives. Must match request_booking() in the database.
export function computeBookingAmounts(rateInr: number, minutes: number): BookingAmounts {
  const amountInr = roundDiv(rateInr * minutes, 60);
  const platformFeeInr = roundDiv(amountInr * PLATFORM_FEE_PERCENT, 100);
  return {
    amountInr,
    platformFeeInr,
    engineerPayoutInr: amountInr - platformFeeInr,
  };
}

export function isAllowedDuration(minutes: number): boolean {
  return (BOOKING_RULES.allowedMinutes as readonly number[]).includes(minutes);
}

export function addMinutesIso(startIso: string, minutes: number): string {
  return new Date(Date.parse(startIso) + minutes * 60 * 1000).toISOString();
}

// Returns an error message, or null when the request looks acceptable.
// The database checks everything again, including the engineer's free time.
export function validateBookingRequest(
  startIso: string,
  endIso: string,
  now: Date = new Date()
): string | null {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);

  if (Number.isNaN(start) || Number.isNaN(end)) {
    return 'Enter a valid date and start time.';
  }
  if (end <= start) {
    return 'The end time must be after the start time.';
  }
  if (start % STEP_MS !== 0 || end % STEP_MS !== 0) {
    return 'Times must be on the hour or half hour.';
  }
  if (!isAllowedDuration((end - start) / 60000)) {
    return 'Choose 30, 60, 90 or 120 minutes, or a full day.';
  }
  if (start < now.getTime() + BOOKING_RULES.minLeadHours * HOUR_MS) {
    return `A booking must start at least ${BOOKING_RULES.minLeadHours} hours from now.`;
  }
  if (start > now.getTime() + BOOKING_RULES.maxDaysAhead * DAY_MS) {
    return `Bookings can be at most ${BOOKING_RULES.maxDaysAhead} days ahead.`;
  }
  return null;
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}
