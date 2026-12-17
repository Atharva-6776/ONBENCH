import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isUuid, statusLabel } from '../../../../../domain/engineerProfile';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';
import ReviewForm from './ReviewForm';

interface EngineerRow {
  engineer_id: string;
  email: string;
  headline: string;
  bio: string;
  skills: string[];
  years_experience: number | null;
  hourly_rate_inr: number | null;
  github_url: string | null;
  linkedin_url: string | null;
  verification_status: string;
  review_note: string | null;
  submitted_at: string | null;
}

export default async function ReviewEngineerPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('admin');
  const { id } = await params;
  if (!isUuid(id)) {
    notFound();
  }

  // The database function checks the admin role and writes an audit row.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_get_engineer_profile', {
    p_engineer_id: id,
  });
  const profile = ((data ?? []) as EngineerRow[])[0];

  if (error) {
    return (
      <main>
        <p role="alert">{error.message}</p>
      </main>
    );
  }
  if (!profile) {
    notFound();
  }

  return (
    <main>
      <h1>Review: {profile.email}</h1>
      <p>Status: {statusLabel(profile.verification_status)}</p>
      <p>
        <strong>{profile.headline}</strong>
      </p>
      <p>{profile.bio}</p>
      <p>Skills: {profile.skills.join(', ')}</p>
      <p>
        Experience: {profile.years_experience ?? '?'} years. Rate: {profile.hourly_rate_inr ?? '?'}{' '}
        INR per hour.
      </p>
      <p>GitHub: {profile.github_url ?? 'not given'}</p>
      <p>LinkedIn: {profile.linkedin_url ?? 'not given'}</p>
      {profile.verification_status === 'in_review' ? (
        <ReviewForm engineerId={profile.engineer_id} />
      ) : (
        <p>This profile is not waiting for review.</p>
      )}
      <p>
        <Link href="/dashboard/admin/queue">Back to the queue</Link>
      </p>
    </main>
  );
}
