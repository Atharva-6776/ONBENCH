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

describe.skipIf(!hasEnv)('slice 9 features integration', () => {
  let admin: SupabaseClient;
  let clientUser: TestUser;
  let engineerUser: TestUser;

  async function createTestUser(role: 'client' | 'engineer'): Promise<TestUser> {
    const email = `qa-s9-${role}-${randomUUID()}@example.com`;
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
      headline: 'QA Slice 9 Engineer',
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

  it('supports hour packs, available_now, AI session notes with consent, and team bookings', async () => {
    const { data: packId, error: packErr } = await clientUser.client.rpc('purchase_hour_pack', {
      p_total_minutes: 300,
      p_amount_inr: 9000,
    });
    expect(packErr).toBeNull();
    expect(packId).toBeTruthy();

    const { error: availErr } = await engineerUser.client.rpc('set_available_now', {
      p_available: true,
      p_minutes: 60,
    });
    expect(availErr).toBeNull();

    const { data: bookingId } = await clientUser.client.rpc('request_booking', {
      p_engineer_id: engineerUser.id,
      p_start: at(3, 10, 0),
      p_end: at(3, 11, 0),
    });

    // Saving AI note without consent fails
    const { error: noConsentErr } = await clientUser.client.rpc('save_session_note', {
      p_booking_id: bookingId,
      p_summary: 'Discussed architecture',
    });
    expect(noConsentErr).not.toBeNull();

    // Grant consent and save note
    await clientUser.client.from('consent_logs').insert({
      user_id: clientUser.id,
      document: 'ai_session_notes',
      version: '1.0',
    });
    const { error: noteErr } = await clientUser.client.rpc('save_session_note', {
      p_booking_id: bookingId,
      p_summary: 'Discussed architecture',
    });
    expect(noteErr).toBeNull();

    // Add team member
    const { error: teamErr } = await clientUser.client.rpc('add_team_member', {
      p_booking_id: bookingId,
      p_member_email: 'teammate@example.com',
    });
    expect(teamErr).toBeNull();
  });
});
