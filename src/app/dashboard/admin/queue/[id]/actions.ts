'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isUuid, validateReview } from '../../../../../domain/engineerProfile';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';

export interface ReviewState {
  message: string;
}

export async function reviewEngineer(
  _previous: ReviewState,
  formData: FormData
): Promise<ReviewState> {
  await requireRole('admin');

  const engineerId = formData.get('engineerId');
  const decision = formData.get('decision');
  const noteValue = formData.get('note');
  const note = typeof noteValue === 'string' ? noteValue.trim() : '';

  if (!isUuid(engineerId)) {
    return { message: 'Invalid engineer id.' };
  }
  const problem = validateReview(decision, note);
  if (problem) {
    return { message: problem };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_review_engineer', {
    p_engineer_id: engineerId,
    p_decision: decision,
    p_note: note,
  });

  if (error) {
    return { message: error.message };
  }

  revalidatePath('/dashboard/admin/queue');
  redirect('/dashboard/admin/queue');
}
