import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const hasEnv = Boolean(url && anonKey && serviceKey);

interface TestUser {
  id: string;
  email: string;
  password: string;
  client: SupabaseClient;
}

function at(days: number, hour: number, minute = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hour, minute, 0, 0);
  return date.toISOString();
}

describe.skipIf(!hasEnv)('sessions and payouts integration (slice 7)', () => {
  let admin: SupabaseClient;
  let clientUser: TestUser;
  let engineerUser: TestUser;

  async function createTestUser(role: 'client' | 'engineer'): Promise<TestUser> {
    const email = `qa-sess-${role}-${randomUUID()}@example.com`;
    const password = 'qa-password-1234!';
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createErr || !created.user) {
      throw new Error(createErr?.message ?? 'Failed to create test user');
    }

    const id = created.user.id;
    await admin.from('profiles').update({ role }).eq('id', id);

    const userClient = createClient(url!, anonKey!);
    await userClient.auth.signInWithPassword({ email, password });

    return { id, email, password, client: userClient };
  }

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    clientUser = await createTestUser('client');
    engineerUser = await createTestUser('engineer');

    await admin.from('engineer_profiles').insert({
      user_id: engineerUser.id,
      headline: 'QA Session Engineer',
      bio: 'Test bio',
      skills: ['typescript'],
      years_experience: 5,
      hourly_rate_inr: 2000,
      verification_status: 'verified',
    });

    await admin.from('availability_slots').insert({
      engineer_id: engineerUser.id,
      start_at: at(3, 9, 0),
      end_at: at(3, 17, 0),
    });
  });

  afterAll(async () => {
    for (const u of [clientUser, engineerUser]) {
      if (u?.id) {
        await admin.auth.admin.deleteUser(u.id);
      }
    }
  });

  it('denies direct table access on public.payouts', async () => {
    const { error } = await engineerUser.client.from('payouts').select('*');
    expect(error).not.toBeNull();
  });

  it('handles meeting_url, completion, client confirmation, and payout release', async () => {
    const { data: bookingId } = await clientUser.client.rpc('request_booking', {
      p_engineer_id: engineerUser.id,
      p_start: at(3, 10, 0),
      p_end: at(3, 11, 0),
    });
    await engineerUser.client.rpc('accept_booking', { p_booking_id: bookingId });

    const { error: urlErr } = await engineerUser.client.rpc('set_meeting_url', {
      p_booking_id: bookingId,
      p_meeting_url: 'https://meet.google.com/abc-defg-hij',
    });
    expect(urlErr).toBeNull();

    const ref = `fake_pay_${randomUUID()}`;
    await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: ref,
    });
    await admin.rpc('confirm_payment', { p_provider_ref: ref });

    // Transition paid -> completed (allowed by bookings_guard)
    const { error: compErr } = await admin
      .from('bookings')
      .update({ state: 'completed', completed_at: new Date().toISOString() })
      .eq('id', bookingId);
    expect(compErr).toBeNull();

    const { error: confirmErr } = await clientUser.client.rpc('confirm_session', {
      p_booking_id: bookingId,
    });
    expect(confirmErr).toBeNull();

    // Simulate 24h holdback elapsed
    const pastRelease = new Date(Date.now() - 60 * 1000).toISOString();
    await admin.from('payouts').update({ release_at: pastRelease }).eq('booking_id', bookingId);

    await admin.rpc('sweep_session_timers');

    const { data: bookingRow } = await admin
      .from('bookings')
      .select('state')
      .eq('id', bookingId)
      .single();
    expect(bookingRow?.state).toBe('released');
  });
});
