import Link from 'next/link';
import BookingActionButton from '../../../../components/BookingActionButton';
import { formatIst } from '../../../../domain/availability';
import {
  effectiveState,
  formatInr,
  isBookingState,
  stateLabel,
  type BookingState,
} from '../../../../domain/booking';
import { canClientCancelPaid, canPayNow } from '../../../../domain/payment';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';
import { cancelAsClient, startPayment } from './actions';

interface BookingRow {
  booking_id: string;
  headline: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  amount_inr: number;
  state: string;
  state_reason: string | null;
  client_notes: string | null;
  expires_at: string;
  payment_due_at: string | null;
  payment_status: string | null;
  refund_amount_inr: number | null;
}

export default async function ClientBookingsPage() {
  await requireRole('client');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('my_bookings');
  const rows = (data ?? []) as BookingRow[];
  const now = new Date();

  return (
    <main>
      <h1>My bookings</h1>
      {error ? <p role="alert">{error.message}</p> : null}
      {rows.length === 0 && !error ? (
        <p>
          You have no bookings yet. <Link href="/dashboard/client/search">Find an engineer</Link>
        </p>
      ) : null}
      <ul>
        {rows.map((row) => {
          const state: BookingState = isBookingState(row.state)
            ? effectiveState(row.state, row.expires_at, now, row.payment_due_at)
            : 'cancelled';
          const upcoming = Date.parse(row.start_at) > now.getTime();
          const canPay = canPayNow(row.state, row.payment_due_at, row.start_at, now);
          const paidLocked =
            state === 'paid' && upcoming && !canClientCancelPaid(row.start_at, now);
          const cancellable =
            upcoming &&
            (state === 'requested' ||
              state === 'accepted' ||
              (state === 'paid' && canClientCancelPaid(row.start_at, now)));

          return (
            <li key={row.booking_id}>
              <strong>{row.headline}</strong>
              <br />
              {formatIst(row.start_at)} to {formatIst(row.end_at)} ({row.duration_minutes} minutes),{' '}
              {formatInr(row.amount_inr)}
              <br />
              Status: {stateLabel(state)}
              {row.state_reason ? ` - ${row.state_reason}` : ''}
              {row.payment_status === 'refunded' && row.refund_amount_inr !== null ? (
                <>
                  <br />
                  Refunded {formatInr(row.refund_amount_inr)}
                </>
              ) : null}
              {row.client_notes ? (
                <>
                  <br />
                  Your note: {row.client_notes}
                </>
              ) : null}
              {canPay ? (
                <>
                  <br />
                  Pay before {formatIst(row.payment_due_at as string)}, or the booking expires.{' '}
                  <BookingActionButton
                    action={startPayment}
                    bookingId={row.booking_id}
                    label="Pay now"
                  />
                </>
              ) : null}
              {paidLocked ? (
                <>
                  <br />
                  This session starts in less than 24 hours, so you can no longer cancel it
                  yourself.
                </>
              ) : null}
              {cancellable ? (
                <>
                  <br />
                  <BookingActionButton
                    action={cancelAsClient}
                    bookingId={row.booking_id}
                    label="Cancel"
                    askReason
                  />
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p>
        Payments are in test mode: no real money moves. A paid booking can be cancelled for a full
        refund more than 24 hours before it starts.
      </p>
      <p>
        <Link href="/dashboard/client">Back to dashboard</Link>
      </p>
    </main>
  );
}
