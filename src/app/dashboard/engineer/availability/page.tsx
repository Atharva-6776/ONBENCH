import Link from 'next/link';
import { formatIst } from '../../../../domain/availability';
import { statusLabel } from '../../../../domain/engineerProfile';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';
import RemoveSlotButton from './RemoveSlotButton';
import SlotForm from './SlotForm';

interface SlotRow {
  id: string;
  start_at: string;
  end_at: string;
}

export default async function AvailabilityPage() {
  await requireRole('engineer');

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from('engineer_profiles')
    .select('verification_status')
    .maybeSingle();

  if (profile?.verification_status !== 'verified') {
    return (
      <main>
        <h1>My availability</h1>
        <p>
          Only verified engineers can add availability. Your status:{' '}
          {statusLabel(profile?.verification_status ?? null)}.
        </p>
        <p>
          <Link href="/dashboard/engineer">Back to dashboard</Link>
        </p>
      </main>
    );
  }

  // The database policy lets an engineer read only their own slots.
  const { data } = await supabase
    .from('availability_slots')
    .select('id, start_at, end_at')
    .gt('start_at', new Date().toISOString())
    .order('start_at', { ascending: true });
  const slots = (data ?? []) as SlotRow[];

  return (
    <main>
      <h1>My availability</h1>
      <p>
        Clients can find you in search only while you have upcoming slots. All times are India time
        (IST).
      </p>
      <SlotForm />
      <h2>Upcoming slots</h2>
      {slots.length === 0 ? <p>You have no upcoming slots.</p> : null}
      <ul>
        {slots.map((slot) => (
          <li key={slot.id}>
            {formatIst(slot.start_at)} to {formatIst(slot.end_at)}{' '}
            <RemoveSlotButton slotId={slot.id} />
          </li>
        ))}
      </ul>
      <p>
        <Link href="/dashboard/engineer">Back to dashboard</Link>
      </p>
    </main>
  );
}
