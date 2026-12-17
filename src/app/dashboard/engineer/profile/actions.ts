'use server';

import { revalidatePath } from 'next/cache';
import { parseOptionalInt, parseSkills, validateProfile } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';

export interface FormState {
  ok: boolean;
  message: string;
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export async function saveProfile(_previous: FormState, formData: FormData): Promise<FormState> {
  await requireRole('engineer');

  const input = {
    headline: text(formData, 'headline'),
    bio: text(formData, 'bio'),
    skills: parseSkills(text(formData, 'skills')),
    yearsExperience: parseOptionalInt(text(formData, 'years')),
    hourlyRateInr: parseOptionalInt(text(formData, 'rate')),
    githubUrl: text(formData, 'github'),
    linkedinUrl: text(formData, 'linkedin'),
  };

  const errors = validateProfile(input);
  if (errors.length > 0) {
    return { ok: false, message: errors.join(' ') };
  }

  // The database checks the role, the status and every limit again.
  const supabase = await createClient();
  const { error } = await supabase.rpc('save_engineer_profile', {
    p_headline: input.headline,
    p_bio: input.bio,
    p_skills: input.skills,
    p_years: input.yearsExperience,
    p_rate: input.hourlyRateInr,
    p_github: input.githubUrl,
    p_linkedin: input.linkedinUrl,
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/profile');
  revalidatePath('/dashboard/engineer');
  return { ok: true, message: 'Profile saved.' };
}

export async function submitProfile(): Promise<FormState> {
  await requireRole('engineer');

  const supabase = await createClient();
  const { error } = await supabase.rpc('submit_engineer_profile');

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/dashboard/engineer/profile');
  revalidatePath('/dashboard/engineer');
  return { ok: true, message: 'Submitted for review.' };
}
