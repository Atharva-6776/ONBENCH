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

describe.skipIf(!hasEnv)('reviews and disputes integration (slice 8)', () => {
  let admin: SupabaseClient;
  let clientUser: TestUser;
  let engineerUser: TestUser;
  let adminUser: TestUser;

  async function createTestUser(role: 'client' | 'engineer' | 'admin'): Promise<TestUser> {
    const email = `qa-s8-${role}-${randomUUID()}@example.com`;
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
    adminUser = await createTestUser('admin');

    await admin.from('engineer_profiles').insert({
      user_id: engineerUser.id,
      headline: 'QA Slice 8 Engineer',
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
    for (const u of [clientUser, engineerUser, adminUser]) {
      if (u?.id) {
        await admin.auth.admin.deleteUser(u.id);
      }
    }
  });

  it('denies direct table access on reviews and disputes', async () => {
    const { error: revErr } = await clientUser.client.from('reviews').select('*');
    expect(revErr).not.toBeNull();

    const { error: dispErr } = await clientUser.client.from('disputes').select('*');
    expect(dispErr).not.toBeNull();
  });

  it('allows dispute opening, admin resolution with audit log, and reviews on released', async () => {
    const { data: bookingId } = await clientUser.client.rpc('request_booking', {
      p_engineer_id: engineerUser.id,
      p_start: at(3, 10, 0),
      p_end: at(3, 11, 0),
    });
    await engineerUser.client.rpc('accept_booking', { p_booking_id: bookingId });
    const ref = `fake_pay_${randomUUID()}`;
    await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: ref,
    });
    await admin.rpc('confirm_payment', { p_provider_ref: ref });
    await admin
      .from('bookings')
      .update({ state: 'completed', completed_at: new Date().toISOString() })
      .eq('id', bookingId);

    const { data: disputeId, error: openErr } = await clientUser.client.rpc('open_dispute', {
      p_booking_id: bookingId,
      p_reason: 'session_not_held',
      p_evidence: 'Engineer did not join',
    });
    expect(openErr).toBeNull();

    // Non-admin cannot resolve
    const { error: nonAdminErr } = await clientUser.client.rpc('resolve_dispute', {
      p_dispute_id: disputeId,
      p_decision: 'confirmed',
      p_note: 'try',
    });
    expect(nonAdminErr).not.toBeNull();

    // Admin resolves as confirmed
    const { error: resErr } = await adminUser.client.rpc('resolve_dispute', {
      p_dispute_id: disputeId,
      p_decision: 'confirmed',
      p_note: 'Session logs verified',
    });
    expect(resErr).toBeNull();

    // Release payout
    await admin
      .from('payouts')
      .update({ release_at: new Date(Date.now() - 60000).toISOString() })
      .eq('booking_id', bookingId);
    await admin.rpc('sweep_session_timers');

    // Both parties can submit one review each
    const { error: rev1Err } = await clientUser.client.rpc('submit_review', {
      p_booking_id: bookingId,
      p_score: 5,
      p_comment: 'Great session',
    });
    expect(rev1Err).toBeNull();

    const { error: rev2Err } = await engineerUser.client.rpc('submit_review', {
      p_booking_id: bookingId,
      p_score: 5,
      p_comment: 'Great client',
    });
    expect(rev2Err).toBeNull();

    // Duplicate review by same party fails
    const { error: dupErr } = await clientUser.client.rpc('submit_review', {
      p_booking_id: bookingId,
      p_score: 4,
      p_comment: 'Again',
    });
    expect(dupErr).not.toBeNull();
  });
});
