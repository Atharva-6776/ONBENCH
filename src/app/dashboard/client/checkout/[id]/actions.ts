'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '../../../../../domain/booking';
import { isUuid } from '../../../../../domain/engineerProfile';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';

export async function confirmFakePayment(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('client');

  const paymentId = formData.get('paymentId');
  if (!isUuid(paymentId)) {
    return { ok: false, message: 'Invalid payment.' };
  }

  // The database refuses this unless fake payments are switched on, and
  // unless the payment belongs to this client and is still payable.
  const supabase = await createClient();
  const { error } = await supabase.rpc('fake_confirm_payment', {
    p_payment_id: paymentId,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/client/bookings');
  redirect('/dashboard/client/bookings');
}
