'use client';

import { useActionState } from 'react';
import { reviewEngineer, type ReviewState } from './actions';

const initialState: ReviewState = { message: '' };

export default function ReviewForm({ engineerId }: { engineerId: string }) {
  const [state, action, pending] = useActionState(reviewEngineer, initialState);

  return (
    <form action={action}>
      <input type="hidden" name="engineerId" value={engineerId} />
      <fieldset disabled={pending}>
        <legend>Decision</legend>
        <p>
          <label>
            <input type="radio" name="decision" value="approve" /> Approve
          </label>{' '}
          <label>
            <input type="radio" name="decision" value="reject" /> Reject
          </label>
        </p>
        <p>
          <label>
            Note (required, 10 or more characters, when rejecting)
            <br />
            <textarea name="note" rows={4} cols={60} maxLength={1000} />
          </label>
        </p>
        <button type="submit">{pending ? 'Saving...' : 'Save decision'}</button>
      </fieldset>
      {state.message ? <p role="alert">{state.message}</p> : null}
    </form>
  );
}
