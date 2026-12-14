import { describe, expect, it } from 'vitest';
import { resolveAuthRedirect, roleGuard } from '../src/domain/auth';

describe('resolveAuthRedirect', () => {
  it('sends a logged-out user on /dashboard to /login', () => {
    expect(resolveAuthRedirect('/dashboard', false)).toBe('/login');
  });
  it('sends a logged-out user on a dashboard sub-page to /login', () => {
    expect(resolveAuthRedirect('/dashboard/admin', false)).toBe('/login');
  });
  it('sends a logged-in user on /login to /dashboard', () => {
    expect(resolveAuthRedirect('/login', true)).toBe('/dashboard');
  });
  it('sends a logged-in user on /signup to /dashboard', () => {
    expect(resolveAuthRedirect('/signup', true)).toBe('/dashboard');
  });
  it('lets a logged-in user stay on /login when the profile is missing', () => {
    expect(resolveAuthRedirect('/login', true, true)).toBeNull();
  });
  it('lets a logged-out user see /login and /signup', () => {
    expect(resolveAuthRedirect('/login', false)).toBeNull();
    expect(resolveAuthRedirect('/signup', false)).toBeNull();
  });
  it('lets a logged-in user stay on their dashboard', () => {
    expect(resolveAuthRedirect('/dashboard/client', true)).toBeNull();
  });
  it('does not protect public pages', () => {
    expect(resolveAuthRedirect('/', false)).toBeNull();
  });
  it('does not treat lookalike paths as the dashboard', () => {
    expect(resolveAuthRedirect('/dashboardx', false)).toBeNull();
  });
});

describe('roleGuard', () => {
  it('allows a matching role', () => {
    expect(roleGuard('admin', 'admin')).toBe(true);
  });
  it('blocks a mismatched role', () => {
    expect(roleGuard('client', 'admin')).toBe(false);
    expect(roleGuard('engineer', 'client')).toBe(false);
  });
  it('blocks unknown, empty and missing roles', () => {
    expect(roleGuard('superuser', 'admin')).toBe(false);
    expect(roleGuard(null, 'admin')).toBe(false);
    expect(roleGuard(undefined, 'client')).toBe(false);
  });
});
