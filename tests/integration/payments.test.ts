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

describe.skipIf(!hasEnv)('payments integration (slice 6)', () => {
  let admin: SupabaseClient;
  let clientUser: TestUser;
  let otherClientUser: TestUser;
  let engineerUser: TestUser;

  async function createTestUser(role: 'client' | 'engineer'): Promise<TestUser> {
    const email = `qa-pay-${role}-${randomUUID()}@example.com`;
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
    const { error: signInErr } = await userClient.auth.signInWithPassword({
      email,
      password,
    });
    if (signInErr) {
      throw new Error(signInErr.message);
    }

    return { id, email, password, client: userClient };
  }

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    clientUser = await createTestUser('client');
    otherClientUser = await createTestUser('client');
    engineerUser = await createTestUser('engineer');

    await admin.from('engineer_profiles').insert({
      user_id: engineerUser.id,
      headline: 'QA Payment Engineer',
      bio: 'Test bio',
      skills: ['typescript'],
      years_experience: 5,
      hourly_rate_inr: 2000,
      verification_status: 'verified',
    });

    await admin.from('availability_slots').insert([
      {
        engineer_id: engineerUser.id,
        start_at: at(3, 9, 0),
        end_at: at(3, 17, 0),
      },
      {
        engineer_id: engineerUser.id,
        start_at: at(1, 9, 0),
        end_at: at(1, 17, 0),
      },
    ]);
  });

  afterAll(async () => {
    for (const u of [clientUser, otherClientUser, engineerUser]) {
      if (u?.id) {
        await admin.auth.admin.deleteUser(u.id);
      }
    }
  });

  it('denies direct table access on public.payments for anon and authenticated', async () => {
    const anonClient = createClient(url!, anonKey!);
    const { error: anonErr } = await anonClient.from('payments').select('*');
    expect(anonErr).not.toBeNull();

    const { error: authErr } = await clientUser.client.from('payments').select('*');
    expect(authErr).not.toBeNull();
  });

  it('prevents client from calling confirm_payment directly', async () => {
    const { error } = await clientUser.client.rpc('confirm_payment', {
      p_provider_ref: 'fake_pay_nonexistent',
    });
    expect(error).not.toBeNull();
  });

  it('allows client to start payment, service_role to confirm idempotently, and blocks double payment', async () => {
    const { data: bookingId, error: reqErr } = await clientUser.client.rpc('request_booking', {
      p_engineer_id: engineerUser.id,
      p_start: at(3, 10, 0),
      p_end: at(3, 11, 0),
    });
    expect(reqErr).toBeNull();

    const { error: accErr } = await engineerUser.client.rpc('accept_booking', {
      p_booking_id: bookingId,
    });
    expect(accErr).toBeNull();

    // Other client cannot pay someone else's booking
    const { error: otherErr } = await otherClientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: `fake_pay_${randomUUID()}`,
    });
    expect(otherErr).not.toBeNull();

    const ref = `fake_pay_${randomUUID()}`;
    const { error: startErr } = await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: ref,
    });
    expect(startErr).toBeNull();

    const { error: confErr1 } = await admin.rpc('confirm_payment', {
      p_provider_ref: ref,
    });
    expect(confErr1).toBeNull();

    // Idempotent second confirmation
    const { error: confErr2 } = await admin.rpc('confirm_payment', {
      p_provider_ref: ref,
    });
    expect(confErr2).toBeNull();

    // Cannot pay twice
    const { error: twiceErr } = await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: `fake_pay_${randomUUID()}`,
    });
    expect(twiceErr).not.toBeNull();

    // Client can cancel paid booking > 24h before start and get refunded
    const { error: cancelErr } = await clientUser.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: 'plans changed',
    });
    expect(cancelErr).toBeNull();

    const { data: payRow } = await admin
      .from('payments')
      .select('status')
      .eq('provider_ref', ref)
      .single();
    expect(payRow?.status).toBe('refunded');

    // Cannot pay a cancelled booking
    const { error: cancelledPayErr } = await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: `fake_pay_${randomUUID()}`,
    });
    expect(cancelledPayErr).not.toBeNull();
  });

  it('allows engineer to cancel a paid booking and refunds it', async () => {
    const { data: bookingId } = await clientUser.client.rpc('request_booking', {
      p_engineer_id: engineerUser.id,
      p_start: at(3, 12, 0),
      p_end: at(3, 13, 0),
    });
    await engineerUser.client.rpc('accept_booking', { p_booking_id: bookingId });
    const ref = `fake_pay_${randomUUID()}`;
    await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: ref,
    });
    await admin.rpc('confirm_payment', { p_provider_ref: ref });

    const { error: engCancelErr } = await engineerUser.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: 'unavailable',
    });
    expect(engCancelErr).toBeNull();

    const { data: payRow } = await admin
      .from('payments')
      .select('status')
      .eq('provider_ref', ref)
      .single();
    expect(payRow?.status).toBe('refunded');
  });

  it('expires unpaid accepted bookings past the 24h payment window', async () => {
    const { data: bookingId } = await clientUser.client.rpc('request_booking', {
      p_engineer_id: engineerUser.id,
      p_start: at(3, 14, 0),
      p_end: at(3, 15, 0),
    });
    await engineerUser.client.rpc('accept_booking', { p_booking_id: bookingId });

    // Backdate responded_at to 25 hours ago
    const past = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await admin.from('bookings').update({ responded_at: past }).eq('id', bookingId);

    await admin.rpc('sweep_expired_bookings');

    const { data: bookingRow } = await admin
      .from('bookings')
      .select('state')
      .eq('id', bookingId)
      .single();
    expect(bookingRow?.state).toBe('expired');

    // Cannot pay an expired booking
    const { error: expPayErr } = await clientUser.client.rpc('start_payment', {
      p_booking_id: bookingId,
      p_provider: 'fake',
      p_provider_ref: `fake_pay_${randomUUID()}`,
    });
    expect(expPayErr).not.toBeNull();
  });
});
