import { describe, expect, it } from 'vitest';
import { homePathForRole, isRole } from '../src/domain/roles';

describe('homePathForRole', () => {
  it('sends a client to /dashboard/client', () => {
    expect(homePathForRole('client')).toBe('/dashboard/client');
  });
  it('sends an engineer to /dashboard/engineer', () => {
    expect(homePathForRole('engineer')).toBe('/dashboard/engineer');
  });
  it('sends an admin to /dashboard/admin', () => {
    expect(homePathForRole('admin')).toBe('/dashboard/admin');
  });
  it('sends an unknown role to /dashboard', () => {
    expect(homePathForRole('superuser')).toBe('/dashboard');
  });
  it('sends a missing role to /dashboard', () => {
    expect(homePathForRole(null)).toBe('/dashboard');
    expect(homePathForRole(undefined)).toBe('/dashboard');
  });
});

describe('isRole', () => {
  it('accepts the three roles', () => {
    expect(isRole('client')).toBe(true);
    expect(isRole('engineer')).toBe(true);
    expect(isRole('admin')).toBe(true);
  });
  it('rejects anything else', () => {
    expect(isRole('Admin')).toBe(false);
    expect(isRole('')).toBe(false);
    expect(isRole(null)).toBe(false);
  });
});
