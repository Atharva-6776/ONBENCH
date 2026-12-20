import Link from 'next/link';
import SignOutButton from '../../../components/SignOutButton';
import { requireRole } from '../../../lib/auth';

export default async function ClientDashboard() {
  const { email, role } = await requireRole('client');

  return (
    <main>
      <h1>Client dashboard</h1>
      <p>Signed in as {email}</p>
      <p>Role: {role}</p>
      <p>
        <Link href="/dashboard/client/search">Find an engineer</Link>
      </p>
      <p>
        <Link href="/dashboard/client/bookings">My bookings</Link>
      </p>
      <SignOutButton />
    </main>
  );
}
