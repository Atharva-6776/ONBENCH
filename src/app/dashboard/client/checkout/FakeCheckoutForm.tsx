'use client';

import { useActionState } from 'react';
import type { ActionState } from '../../../../domain/booking';
import { confirmFakePayment } from './actions';

const INITIAL_STATE: ActionState = { ok: false, message: '' };

export default function FakeCheckoutForm({ providerRef }: { providerRef: string }) {
  const [state, formAction, pending] = useActionState(confirmFakePayment, INITIAL_STATE);

  return (
    <form action={formAction}>
      <input type="hidden" name="ref" value={providerRef} />
      <button type="submit" disabled={pending}>
        {pending ? 'Confirming...' : 'Confirm Fake Payment'}
      </button>
      {state.message ? <p role="alert">{state.message}</p> : null}
    </form>
  );
}
