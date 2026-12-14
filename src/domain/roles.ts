export type Role = 'client' | 'engineer' | 'admin';

export function isRole(value: unknown): value is Role {
  return value === 'client' || value === 'engineer' || value === 'admin';
}

export function homePathForRole(role: unknown): string {
  switch (role) {
    case 'client':
      return '/dashboard/client';
    case 'engineer':
      return '/dashboard/engineer';
    case 'admin':
      return '/dashboard/admin';
    default:
      return '/dashboard';
  }
}
