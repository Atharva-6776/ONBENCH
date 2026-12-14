function isProtectedPath(pathname: string): boolean {
  return pathname === '/dashboard' || pathname.startsWith('/dashboard/');
}

function isAuthPage(pathname: string): boolean {
  return pathname === '/login' || pathname === '/signup';
}

// Returns the path to redirect to, or null when the request may continue.
// profileError is true when the URL has ?error=profile. In that case a
// logged-in user may stay on /login so the page can sign them out.
export function resolveAuthRedirect(
  pathname: string,
  isLoggedIn: boolean,
  profileError = false
): string | null {
  if (!isLoggedIn && isProtectedPath(pathname)) {
    return '/login';
  }
  if (isLoggedIn && isAuthPage(pathname) && !profileError) {
    return '/dashboard';
  }
  return null;
}

// True only when the user's role exactly matches the required role.
export function roleGuard(userRole: unknown, requiredRole: string): boolean {
  return typeof userRole === 'string' && userRole === requiredRole;
}
