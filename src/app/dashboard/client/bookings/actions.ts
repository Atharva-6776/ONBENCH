'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '../../../../domain/booking';
import { isUuid } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { getPaymentProvider } from '../../../../lib/payments';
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
  const amountInr = Number(formData.get('amountInr') ?? '0');
  if (!isUuid(bookingId) || !Number.isFinite(amountInr) || amountInr <= 0) {
    return { ok: false, message: 'Invalid booking.' };
  }

  const provider = getPaymentProvider();
  const checkout = await provider.createCheckout({
    bookingId,
    amountInr,
    returnUrl: '/dashboard/client/bookings',
    cancelUrl: '/dashboard/client/bookings',
  });

  const supabase = await createClient();
  const { error } = await supabase.rpc('start_payment', {
    p_booking_id: bookingId,
    p_provider: provider.name,
    p_provider_ref: checkout.providerRef,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  redirect(checkout.checkoutUrl);
}

export async function confirmSession(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('client');

  const bookingId = formData.get('bookingId');
  if (!isUuid(bookingId)) {
    return { ok: false, message: 'Invalid booking.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('confirm_session', {
    p_booking_id: bookingId,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/client/bookings');
  revalidatePath('/dashboard/engineer/bookings');
  return { ok: true, message: 'Session confirmed.' };
}
