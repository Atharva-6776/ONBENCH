import { redirect } from 'next/navigation';
import { homePathForRole } from '../../domain/roles';
import { getSessionProfile } from '../../lib/auth';

export default async function DashboardPage() {
  const { role } = await getSessionProfile();
  redirect(homePathForRole(role));
}
