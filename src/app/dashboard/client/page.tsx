import SignOutButton from '../../../components/SignOutButton';
import { requireRole } from '../../../lib/auth';

export default async function ClientDashboard() {
  const { email, role } = await requireRole('client');

  return (
    <main>
      <h1>Client dashboard</h1>
      <p>Signed in as {email}</p>
      <p>Role: {role}</p>
      <SignOutButton />
    </main>
  );
}
