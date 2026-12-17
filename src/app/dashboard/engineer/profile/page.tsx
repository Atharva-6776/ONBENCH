import Link from 'next/link';
import { canEditProfile, statusLabel } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';
import ProfileForm from './ProfileForm';

export default async function EngineerProfilePage() {
  const { email } = await requireRole('engineer');

  // The database policy lets an engineer read only their own row.
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from('engineer_profiles')
    .select(
      'headline, bio, skills, years_experience, hourly_rate_inr, github_url, linkedin_url, verification_status, review_note'
    )
    .maybeSingle();

  const status = profile?.verification_status ?? null;
  const editable = profile === null || canEditProfile(status);

  return (
    <main>
      <h1>My engineer profile</h1>
      <p>Signed in as {email}</p>
      <p>Status: {statusLabel(status)}</p>
      {status === 'rejected' && profile?.review_note ? (
        <p role="alert">Reviewer note: {profile.review_note}</p>
      ) : null}
      {!editable ? <p>This profile is locked while its status is not draft or rejected.</p> : null}
      <ProfileForm
        values={{
          headline: profile?.headline ?? '',
          bio: profile?.bio ?? '',
          skills: Array.isArray(profile?.skills) ? profile.skills.join(', ') : '',
          years: profile?.years_experience?.toString() ?? '',
          rate: profile?.hourly_rate_inr?.toString() ?? '',
          github: profile?.github_url ?? '',
          linkedin: profile?.linkedin_url ?? '',
        }}
        editable={editable}
        hasSavedProfile={profile !== null}
      />
      <p>
        <Link href="/dashboard/engineer">Back to dashboard</Link>
      </p>
    </main>
  );
}
