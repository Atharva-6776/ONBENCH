'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from '../../../../domain/booking';
import { isUuid } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';

function readInput(formData: FormData): {
  id: string | null;
  reason: string | null;
} {
  const bookingId = formData.get('bookingId');
  const reasonValue = formData.get('reason');
  return {
    id: isUuid(bookingId) ? bookingId : null,
    reason: typeof reasonValue === 'string' ? reasonValue : null,
  };
}

export async function acceptBooking(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('engineer');
  const { id } = readInput(formData);
  if (!id) {
    return { ok: false, message: 'Invalid booking.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('accept_booking', { p_booking_id: id });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/bookings');
  return { ok: true, message: 'Accepted.' };
}

export async function declineBooking(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('engineer');
  const { id, reason } = readInput(formData);
  if (!id) {
    return { ok: false, message: 'Invalid booking.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('decline_booking', {
    p_booking_id: id,
    p_reason: reason,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/bookings');
  return { ok: true, message: 'Declined.' };
}

export async function cancelAsEngineer(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('engineer');
  const { id, reason } = readInput(formData);
  if (!id) {
    return { ok: false, message: 'Invalid booking.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('cancel_booking', {
    p_booking_id: id,
    p_reason: reason,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/bookings');
  return { ok: true, message: 'Cancelled.' };
}

export async function saveMeetingUrl(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('engineer');
  const { id } = readInput(formData);
  const urlValue = formData.get('meetingUrl');
  if (!id || typeof urlValue !== 'string') {
    return { ok: false, message: 'Invalid booking or meeting link.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('set_meeting_url', {
    p_booking_id: id,
    p_meeting_url: urlValue,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/bookings');
  revalidatePath('/dashboard/client/bookings');
  return { ok: true, message: 'Meeting link saved.' };
}
