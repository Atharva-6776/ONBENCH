import Link from 'next/link';
import SignOutButton from '../../../components/SignOutButton';
import { requireRole } from '../../../lib/auth';

export default async function AdminDashboard() {
  const { email, role } = await requireRole('admin');

  return (
    <main>
      <h1>Admin dashboard</h1>
      <p>Signed in as {email}</p>
      <p>Role: {role}</p>
      <p>
        <Link href="/dashboard/admin/queue">Engineer review queue</Link>
      </p>
      <SignOutButton />
    </main>
  );
}
