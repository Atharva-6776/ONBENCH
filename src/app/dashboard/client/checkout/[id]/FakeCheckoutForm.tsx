'use client';

import { useActionState } from 'react';
import type { ActionState } from '../../../../../domain/booking';
import { confirmFakePayment } from './actions';

const initialState: ActionState = { ok: false, message: '' };

export default function FakeCheckoutForm({
  paymentId,
  amountLabel,
}: {
  paymentId: string;
  amountLabel: string;
}) {
  const [state, action, pending] = useActionState(confirmFakePayment, initialState);

  return (
    <form action={action}>
      <input type="hidden" name="paymentId" value={paymentId} />
      <button type="submit" disabled={pending}>
        {pending ? 'Paying...' : `Pay ${amountLabel} (test payment)`}
      </button>
      {state.message && !state.ok ? <p role="alert">{state.message}</p> : null}
    </form>
  );
}
