import Link from 'next/link';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';

interface QueueRow {
  engineer_id: string;
  email: string;
  headline: string;
  years_experience: number | null;
  hourly_rate_inr: number | null;
  submitted_at: string | null;
}

export default async function ReviewQueuePage() {
  await requireRole('admin');

  // The database function checks the admin role and writes an audit row.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_review_queue');
  const rows = (data ?? []) as QueueRow[];

  return (
    <main>
      <h1>Engineer review queue</h1>
      {error ? <p role="alert">{error.message}</p> : null}
      {rows.length === 0 && !error ? <p>No profiles are waiting.</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={row.engineer_id}>
            <Link href={`/dashboard/admin/queue/${row.engineer_id}`}>{row.email}</Link>
            {' - '}
            {row.headline} ({row.years_experience ?? '?'} years, {row.hourly_rate_inr ?? '?'}{' '}
            INR/hour)
          </li>
        ))}
      </ul>
      <p>
        <Link href="/dashboard/admin">Back to dashboard</Link>
      </p>
    </main>
  );
}
