'use server';

import { revalidatePath } from 'next/cache';
import { istToUtcIso } from '../../../../../domain/availability';
import {
  addMinutesIso,
  isAllowedDuration,
  validateBookingRequest,
  type ActionState,
} from '../../../../../domain/booking';
import { isUuid } from '../../../../../domain/engineerProfile';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export async function requestBooking(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  await requireRole('client');

  const engineerId = formData.get('engineerId');
  if (!isUuid(engineerId)) {
    return { ok: false, message: 'Invalid engineer.' };
  }

  const minutes = Number.parseInt(text(formData, 'minutes'), 10);
  if (!isAllowedDuration(minutes)) {
    return { ok: false, message: 'Choose a session length.' };
  }

  const startIso = istToUtcIso(text(formData, 'date'), text(formData, 'start'));
  if (!startIso) {
    return { ok: false, message: 'Enter a date and a start time.' };
  }
  const endIso = addMinutesIso(startIso, minutes);

  const problem = validateBookingRequest(startIso, endIso);
  if (problem) {
    return { ok: false, message: problem };
  }

  // The database checks the role, the engineer's free time and every rule again.
  const supabase = await createClient();
  const { error } = await supabase.rpc('request_booking', {
    p_engineer_id: engineerId,
    p_start: startIso,
    p_end: endIso,
    p_note: text(formData, 'note') || null,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/client/bookings');
  return {
    ok: true,
    message: 'Request sent. The engineer has 24 hours to answer. See My bookings.',
  };
}
