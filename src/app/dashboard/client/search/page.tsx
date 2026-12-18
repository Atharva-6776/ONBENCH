import Link from 'next/link';
import { formatIst, parseSearchParams } from '../../../../domain/availability';
import { requireRole } from '../../../../lib/auth';
import { createClient } from '../../../../lib/supabase/server';

interface SearchRow {
  engineer_id: string;
  headline: string;
  skills: string[];
  years_experience: number | null;
  hourly_rate_inr: number | null;
  next_available: string;
  open_slots: number;
}

type RawParams = Record<string, string | string[] | undefined>;

function shown(value: string | string[] | undefined): string {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' ? single : '';
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  await requireRole('client');
  const raw = await searchParams;
  const query = parseSearchParams(raw);

  let rows: SearchRow[] = [];
  let failure: string | null = null;
  if (query.errors.length === 0) {
    // The database function returns public fields only, never contact links.
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('search_engineers', {
      p_skill: query.skill,
      p_max_rate: query.maxRate,
      p_within_days: query.days,
    });
    if (error) {
      failure = error.message;
    } else {
      rows = (data ?? []) as SearchRow[];
    }
  }

  return (
    <main>
      <h1>Find an engineer</h1>
      <form method="get">
        <p>
          <label>
            Skill <input name="skill" defaultValue={shown(raw.skill)} />
          </label>{' '}
          <label>
            Max rate (INR per hour){' '}
            <input name="maxRate" defaultValue={shown(raw.maxRate)} inputMode="numeric" size={8} />
          </label>{' '}
          <label>
            Available within{' '}
            <input
              name="days"
              defaultValue={shown(raw.days) || String(query.days)}
              inputMode="numeric"
              size={3}
            />{' '}
            days
          </label>{' '}
          <button type="submit">Search</button>
        </p>
      </form>
      {query.errors.map((message) => (
        <p key={message} role="alert">
          {message}
        </p>
      ))}
      {failure ? <p role="alert">{failure}</p> : null}
      {query.errors.length === 0 && !failure && rows.length === 0 ? (
        <p>No verified engineers match. Try a wider search.</p>
      ) : null}
      <ul>
        {rows.map((row) => (
          <li key={row.engineer_id}>
            <Link href={`/dashboard/client/engineers/${row.engineer_id}`}>{row.headline}</Link>
            <br />
            Skills: {row.skills.join(', ')}. {row.years_experience ?? '?'} years.{' '}
            {row.hourly_rate_inr ?? '?'} INR per hour.
            <br />
            Next available: {formatIst(row.next_available)} ({row.open_slots} open slots)
          </li>
        ))}
      </ul>
      <p>
        <Link href="/dashboard/client">Back to dashboard</Link>
      </p>
    </main>
  );
}
