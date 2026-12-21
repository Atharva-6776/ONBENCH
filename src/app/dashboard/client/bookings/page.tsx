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
import { canClientCancelPaidBooking } from '../../../../domain/payment';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';
import { cancelAsClient, confirmSession, startPayment } from './actions';

interface BookingRow {
  booking_id: string;
  engineer_id: string;
  headline: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  amount_inr: number;
  state: string;
  state_reason: string | null;
  client_notes: string | null;
  expires_at: string;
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
            ? effectiveState(row.state, row.expires_at, now)
            : 'cancelled';
          const upcoming = Date.parse(row.start_at) > now.getTime();
          const cancellable =
            ((state === 'requested' || state === 'accepted') && upcoming) ||
            (state === 'paid' && canClientCancelPaidBooking(new Date(row.start_at), now));
          const payable = state === 'accepted' && upcoming;

          return (
            <li key={row.booking_id}>
              <strong>{row.headline}</strong>
              <br />
              {formatIst(row.start_at)} to {formatIst(row.end_at)} ({row.duration_minutes} minutes),{' '}
              {formatInr(row.amount_inr)}
              <br />
              Status: {stateLabel(state)}
              {row.state_reason ? ` - ${row.state_reason}` : ''}
              {row.client_notes ? (
                <>
                  <br />
                  Your note: {row.client_notes}
                </>
              ) : null}
              {payable ? (
                <>
                  <br />
                  <form
                    action={async (fd) => {
                      'use server';
                      await startPayment({ ok: false, message: '' }, fd);
                    }}
                  >
                    <input type="hidden" name="bookingId" value={row.booking_id} />
                    <input type="hidden" name="amountInr" value={row.amount_inr} />
                    <button type="submit">Pay {formatInr(row.amount_inr)}</button>
                  </form>
                </>
              ) : null}
              {state === 'completed' ? (
                <>
                  <br />
                  <BookingActionButton
                    action={confirmSession}
                    bookingId={row.booking_id}
                    label="Confirm session"
                  />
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
      <p>Payment is not part of this version yet. Nothing is charged.</p>
      <p>
        <Link href="/dashboard/client">Back to dashboard</Link>
      </p>
    </main>
  );
}
