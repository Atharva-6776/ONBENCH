'use server';

import { revalidatePath } from 'next/cache';
import { istToUtcIso, validateSlot } from '../../../../domain/availability';
import { isUuid } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';

export interface SlotFormState {
  ok: boolean;
  message: string;
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export async function addSlot(
  _previous: SlotFormState,
  formData: FormData
): Promise<SlotFormState> {
  await requireRole('engineer');

  const date = text(formData, 'date');
  const startIso = istToUtcIso(date, text(formData, 'start'));
  const endIso = istToUtcIso(date, text(formData, 'end'));
  if (!startIso || !endIso) {
    return {
      ok: false,
      message: 'Enter a date, a start time and an end time.',
    };
  }

  const problem = validateSlot(startIso, endIso);
  if (problem) {
    return { ok: false, message: problem };
  }

  // The database checks the role, verification and every rule again.
  const supabase = await createClient();
  const { error } = await supabase.rpc('add_availability_slot', {
    p_start: startIso,
    p_end: endIso,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/availability');
  return { ok: true, message: 'Slot added.' };
}

export async function removeSlot(
  _previous: SlotFormState,
  formData: FormData
): Promise<SlotFormState> {
  await requireRole('engineer');

  const slotId = formData.get('slotId');
  if (!isUuid(slotId)) {
    return { ok: false, message: 'Invalid slot.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('remove_availability_slot', {
    p_slot_id: slotId,
  });
  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/availability');
  return { ok: true, message: 'Slot removed.' };
}
