'use client';

import { useActionState } from 'react';
import { removeSlot, type SlotFormState } from './actions';

const initialState: SlotFormState = { ok: false, message: '' };

export default function RemoveSlotButton({ slotId }: { slotId: string }) {
  const [state, action, pending] = useActionState(removeSlot, initialState);

  return (
    <form action={action} style={{ display: 'inline' }}>
      <input type="hidden" name="slotId" value={slotId} />
      <button type="submit" disabled={pending}>
        {pending ? 'Removing...' : 'Remove'}
      </button>
      {state.message && !state.ok ? <span role="alert"> {state.message}</span> : null}
    </form>
  );
}
