import Link from 'next/link';
import SignOutButton from '../../../components/SignOutButton';
import { statusLabel } from '../../../domain/engineerProfile';
import { requireRole } from '../../../lib/auth';
import { createClient } from '../../../lib/supabase/server';

export default async function EngineerDashboard() {
  const { email, role } = await requireRole('engineer');

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from('engineer_profiles')
    .select('verification_status')
    .maybeSingle();
  const status = profile?.verification_status ?? null;

  return (
    <main>
      <h1>Engineer dashboard</h1>
      <p>Signed in as {email}</p>
      <p>Role: {role}</p>
      <p>Verification: {statusLabel(status)}</p>
      <p>
        <Link href="/dashboard/engineer/profile">Edit my profile</Link>
      </p>
      {status === 'verified' ? (
        <>
          <p>
            <Link href="/dashboard/engineer/availability">My availability</Link>
          </p>
          <p>
            <Link href="/dashboard/engineer/bookings">Booking requests</Link>
          </p>
        </>
      ) : null}
      <SignOutButton />
    </main>
  );
}
