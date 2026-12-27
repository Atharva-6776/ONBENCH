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
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';
import { acceptBooking, cancelAsEngineer, declineBooking } from './actions';

interface BookingRow {
  booking_id: string;
  client_ref: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  engineer_payout_inr: number;
  state: string;
  state_reason: string | null;
  client_notes: string | null;
  expires_at: string;
  payment_due_at: string | null;
}

export default async function EngineerBookingsPage() {
  await requireRole('engineer');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('my_bookings');
  const now = new Date();

  const rows = ((data ?? []) as BookingRow[]).map((row) => ({
    row,
    state: (isBookingState(row.state)
      ? effectiveState(row.state, row.expires_at, now, row.payment_due_at)
      : 'cancelled') as BookingState,
    upcoming: Date.parse(row.start_at) > now.getTime(),
  }));

  const waiting = rows.filter((item) => item.state === 'requested');
  const upcoming = rows.filter(
    (item) => (item.state === 'accepted' || item.state === 'paid') && item.upcoming
  );
  const others = rows.filter(
    (item) =>
      item.state !== 'requested' &&
      !((item.state === 'accepted' || item.state === 'paid') && item.upcoming)
  );

  function describe(item: (typeof rows)[number]) {
    return (
      <>
        Client {item.row.client_ref}: {formatIst(item.row.start_at)} to {formatIst(item.row.end_at)}{' '}
        ({item.row.duration_minutes} minutes). You receive {formatInr(item.row.engineer_payout_inr)}
        .
        {item.row.client_notes ? (
          <>
            <br />
            Note from the client: {item.row.client_notes}
          </>
        ) : null}
      </>
    );
  }

  return (
    <main>
      <h1>Booking requests</h1>
      {error ? <p role="alert">{error.message}</p> : null}

      <h2>Waiting for your answer</h2>
      {waiting.length === 0 ? <p>No requests are waiting.</p> : null}
      <ul>
        {waiting.map((item) => (
          <li key={item.row.booking_id}>
            {describe(item)}
            <br />
            <BookingActionButton
              action={acceptBooking}
              bookingId={item.row.booking_id}
              label="Accept"
            />{' '}
            <BookingActionButton
              action={declineBooking}
              bookingId={item.row.booking_id}
              label="Decline"
              askReason
            />
          </li>
        ))}
      </ul>

      <h2>Accepted and upcoming</h2>
      {upcoming.length === 0 ? <p>Nothing accepted yet.</p> : null}
      <ul>
        {upcoming.map((item) => (
          <li key={item.row.booking_id}>
            {describe(item)}
            <br />
            {item.state === 'paid' ? (
              <strong>Paid. Held by OnBench until the session.</strong>
            ) : (
              <>
                Waiting for the client to pay
                {item.row.payment_due_at ? ` (deadline ${formatIst(item.row.payment_due_at)})` : ''}
                .
              </>
            )}
            <br />
            <BookingActionButton
              action={cancelAsEngineer}
              bookingId={item.row.booking_id}
              label="Cancel"
              askReason
            />
          </li>
        ))}
      </ul>
      <p>If you cancel a paid booking, the client is refunded in full.</p>

      <h2>History</h2>
      {others.length === 0 ? <p>Nothing here yet.</p> : null}
      <ul>
        {others.map((item) => (
          <li key={item.row.booking_id}>
            {describe(item)}
            <br />
            Status: {stateLabel(item.state)}
            {item.row.state_reason ? ` - ${item.row.state_reason}` : ''}
          </li>
        ))}
      </ul>
      <p>Payments are in test mode: no real money moves.</p>
      <p>
        <Link href="/dashboard/engineer">Back to dashboard</Link>
      </p>
    </main>
  );
}
