'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '../../../../domain/booking';
import { requireRole } from '../../../../lib/auth';
import { getPaymentProvider } from '../../../../lib/payments';
import { createAdminClient } from '../../../../lib/supabase/admin';

export async function confirmFakePayment(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('client');

  const ref = formData.get('ref');
  if (typeof ref !== 'string' || !ref.startsWith('fake_pay_')) {
    return { ok: false, message: 'Invalid payment reference.' };
  }

  const provider = getPaymentProvider();
  const result = await provider.confirmPayment({ providerRef: ref });
  if (result.status !== 'succeeded') {
    return { ok: false, message: 'Payment was not confirmed.' };
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc('confirm_payment', {
    p_provider_ref: ref,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/client/bookings');
  revalidatePath('/dashboard/engineer/bookings');
  redirect('/dashboard/client/bookings');
}
