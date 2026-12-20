import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatIst } from '../../../../../domain/availability';
import { isUuid } from '../../../../../domain/engineerProfile';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';
import RequestBookingForm from './RequestBookingForm';

interface PublicEngineer {
  engineer_id: string;
  headline: string;
  bio: string;
  skills: string[];
  years_experience: number | null;
  hourly_rate_inr: number | null;
}

interface WindowRow {
  start_at: string;
  end_at: string;
}

export default async function EngineerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('client');
  const { id } = await params;
  if (!isUuid(id)) {
    notFound();
  }

  // Both database functions return public fields only, and only for
  // verified engineers.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_public_engineer', {
    p_engineer_id: id,
  });
  if (error) {
    return (
      <main>
        <p role="alert">{error.message}</p>
      </main>
    );
  }
  const engineer = ((data ?? []) as PublicEngineer[])[0];
  if (!engineer) {
    notFound();
  }

  const { data: windowData } = await supabase.rpc('list_open_slots', {
    p_engineer_id: id,
  });
  const windows = (windowData ?? []) as WindowRow[];

  return (
    <main>
      <h1>{engineer.headline}</h1>
      <p>{engineer.bio}</p>
      <p>Skills: {engineer.skills.join(', ')}</p>
      <p>
        {engineer.years_experience ?? '?'} years of experience. {engineer.hourly_rate_inr ?? '?'}{' '}
        INR per hour.
      </p>
      <h2>Free time (India time)</h2>
      {windows.length === 0 ? <p>No free time right now.</p> : null}
      <ul>
        {windows.map((window) => (
          <li key={window.start_at}>
            {formatIst(window.start_at)} to {formatIst(window.end_at)}
          </li>
        ))}
      </ul>
      {windows.length > 0 && engineer.hourly_rate_inr ? (
        <RequestBookingForm engineerId={engineer.engineer_id} rateInr={engineer.hourly_rate_inr} />
      ) : null}
      <p>Payment is not part of this version yet. Nothing is charged.</p>
      <p>
        <Link href="/dashboard/client/search">Back to search</Link>
      </p>
    </main>
  );
}
