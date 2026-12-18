'use client';

import { useActionState } from 'react';
import { addSlot, type SlotFormState } from './actions';

const initialState: SlotFormState = { ok: false, message: '' };

export default function SlotForm() {
  const [state, action, pending] = useActionState(addSlot, initialState);

  return (
    <form action={action}>
      <fieldset disabled={pending}>
        <legend>Add a slot (India time, IST)</legend>
        <p>
          <label>
            Date <input type="date" name="date" required />
          </label>
        </p>
        <p>
          <label>
            From <input type="time" name="start" step={1800} required />
          </label>{' '}
          <label>
            To <input type="time" name="end" step={1800} required />
          </label>
        </p>
        <button type="submit">{pending ? 'Adding...' : 'Add slot'}</button>
      </fieldset>
      {state.message ? <p role={state.ok ? 'status' : 'alert'}>{state.message}</p> : null}
    </form>
  );
}
