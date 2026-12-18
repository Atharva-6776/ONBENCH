import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatIst } from '../../../../../domain/availability';
import { isUuid } from '../../../../../domain/engineerProfile';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';

interface PublicEngineer {
  engineer_id: string;
  headline: string;
  bio: string;
  skills: string[];
  years_experience: number | null;
  hourly_rate_inr: number | null;
}

interface SlotRow {
  slot_id: string;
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

  const { data: slotData } = await supabase.rpc('list_open_slots', {
    p_engineer_id: id,
  });
  const slots = (slotData ?? []) as SlotRow[];

  return (
    <main>
      <h1>{engineer.headline}</h1>
      <p>{engineer.bio}</p>
      <p>Skills: {engineer.skills.join(', ')}</p>
      <p>
        {engineer.years_experience ?? '?'} years of experience. {engineer.hourly_rate_inr ?? '?'}{' '}
        INR per hour.
      </p>
      <h2>Open slots (India time)</h2>
      {slots.length === 0 ? <p>No upcoming slots.</p> : null}
      <ul>
        {slots.map((slot) => (
          <li key={slot.slot_id}>
            {formatIst(slot.start_at)} to {formatIst(slot.end_at)}
          </li>
        ))}
      </ul>
      <p>Booking is coming in the next update.</p>
      <p>
        <Link href="/dashboard/client/search">Back to search</Link>
      </p>
    </main>
  );
}
