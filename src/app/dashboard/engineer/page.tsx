import SignOutButton from '../../../components/SignOutButton';
import { requireRole } from '../../../lib/auth';

export default async function EngineerDashboard() {
  const { email, role } = await requireRole('engineer');

  return (
    <main>
      <h1>Engineer dashboard</h1>
      <p>Signed in as {email}</p>
      <p>Role: {role}</p>
      <SignOutButton />
    </main>
  );
}
