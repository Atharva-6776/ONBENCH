'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '../../../../domain/booking';
import { isUuid } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { getPaymentProvider } from '../../../../lib/payments/provider';
import { createClient } from '../../../../lib/supabase/server';

export async function cancelAsClient(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('client');

  const bookingId = formData.get('bookingId');
  const reasonValue = formData.get('reason');
  if (!isUuid(bookingId)) {
    return { ok: false, message: 'Invalid booking.' };
  }

  // The database decides whether this booking can be cancelled, and refunds
  // a paid one. A paid booking inside 24 hours of the start is refused.
  const supabase = await createClient();
  const { error } = await supabase.rpc('cancel_booking', {
    p_booking_id: bookingId,
    p_reason: typeof reasonValue === 'string' ? reasonValue : null,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/client/bookings');
  return { ok: true, message: 'Cancelled.' };
}

export async function startPayment(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('client');

  const bookingId = formData.get('bookingId');
  if (!isUuid(bookingId)) {
    return { ok: false, message: 'Invalid booking.' };
  }

  // The database creates the payment and takes the amount from the booking.
  // The browser never sends an amount or a payment reference.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('start_payment', {
    p_booking_id: bookingId,
  });
  if (error) {
    return { ok: false, message: error.message };
  }
  if (!isUuid(data)) {
    return { ok: false, message: 'Could not start the payment.' };
  }

  redirect(getPaymentProvider().checkoutPath(data));
}
