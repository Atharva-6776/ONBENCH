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

  return (
    <main>
      <h1>Engineer dashboard</h1>
      <p>Signed in as {email}</p>
      <p>Role: {role}</p>
      <p>Verification: {statusLabel(profile?.verification_status ?? null)}</p>
      <p>
        <Link href="/dashboard/engineer/profile">Edit my profile</Link>
      </p>
      <SignOutButton />
    </main>
  );
}
