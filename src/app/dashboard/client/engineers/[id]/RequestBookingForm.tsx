'use client';

import { useActionState } from 'react';
import {
  computeBookingAmounts,
  DURATION_OPTIONS,
  formatInr,
  type ActionState,
} from '../../../../../domain/booking';
import { requestBooking } from './actions';

const initialState: ActionState = { ok: false, message: '' };

export default function RequestBookingForm({
  engineerId,
  rateInr,
}: {
  engineerId: string;
  rateInr: number;
}) {
  const [state, action, pending] = useActionState(requestBooking, initialState);

  return (
    <form action={action}>
      <input type="hidden" name="engineerId" value={engineerId} />
      <fieldset disabled={pending}>
        <legend>Request a booking (India time, IST)</legend>
        <p>
          <label>
            Date <input type="date" name="date" required />
          </label>{' '}
          <label>
            Start <input type="time" name="start" step={1800} required />
          </label>
        </p>
        <p>
          <label>
            Length{' '}
            <select name="minutes" defaultValue="60">
              {DURATION_OPTIONS.map((option) => (
                <option key={option.minutes} value={option.minutes}>
                  {option.label} (
                  {formatInr(computeBookingAmounts(rateInr, option.minutes).amountInr)})
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Note for the engineer (optional)
            <br />
            <textarea name="note" rows={3} cols={50} maxLength={500} />
          </label>
        </p>
        <button type="submit">{pending ? 'Sending...' : 'Send request'}</button>
      </fieldset>
      {state.message ? <p role={state.ok ? 'status' : 'alert'}>{state.message}</p> : null}
    </form>
  );
}
