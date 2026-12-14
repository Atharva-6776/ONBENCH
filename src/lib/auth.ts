import { redirect } from 'next/navigation';
import { roleGuard } from '../domain/auth';
import { homePathForRole, isRole, type Role } from '../domain/roles';
import { createClient } from './supabase/server';

// Reads the logged-in user and their role from public.profiles on the
// server. The role is never taken from the browser, a cookie or a form.
export async function getSessionProfile(): Promise<{
  email: string;
  role: Role;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (!profile || !isRole(profile.role)) {
    redirect('/login?error=profile');
  }

  return { email: user.email ?? '', role: profile.role };
}

// For role pages: sends users with a different role to their own home.
export async function requireRole(required: Role): Promise<{ email: string; role: Role }> {
  const session = await getSessionProfile();
  if (!roleGuard(session.role, required)) {
    redirect(homePathForRole(session.role));
  }
  return session;
}
