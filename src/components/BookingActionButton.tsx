'use client';

import { useActionState } from 'react';
import type { ActionState } from '../domain/booking';

type BookingAction = (previous: ActionState, formData: FormData) => Promise<ActionState>;

const initialState: ActionState = { ok: false, message: '' };

// One button that runs a server action on a booking, optionally with a reason.
export default function BookingActionButton({
  action,
  bookingId,
  label,
  askReason = false,
}: {
  action: BookingAction;
  bookingId: string;
  label: string;
  askReason?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);

  return (
    <form action={formAction} style={{ display: 'inline' }}>
      <input type="hidden" name="bookingId" value={bookingId} />
      {askReason ? (
        <input name="reason" placeholder="Reason (optional)" maxLength={300} size={24} />
      ) : null}{' '}
      <button type="submit" disabled={pending}>
        {pending ? 'Working...' : label}
      </button>
      {state.message && !state.ok ? <span role="alert"> {state.message}</span> : null}
    </form>
  );
}
