import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeBookingAmounts } from '../../src/domain/booking';

// Integration tests for slice 5 (bookings and the state machine).
// They run against your real Supabase project: npm run test:db
// Each run creates its own users and deletes them afterwards. Deleting a
// user also deletes their bookings.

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

interface BookingRow {
  booking_id: string;
  my_role: string;
  client_ref: string;
  amount_inr: number;
  engineer_payout_inr: number;
  state: string;
  state_reason: string | null;
}

// A time `days` from now at the given UTC hour.
function at(days: number, hour: number, minute = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hour, minute, 0, 0);
  return date.toISOString();
}

describe.skipIf(!hasEnv)('Bookings and the state machine', () => {
  const runId = Date.now();
  const skill = `bk${runId}`;
  const createdIds: string[] = [];
  let service: SupabaseClient;
  let anon: SupabaseClient;
  let engA: TestUser;
  let engB: TestUser;
  let engC: TestUser;
  let c1: TestUser;
  let c2: TestUser;
  let b1: string;
  let b90: string;
  let bOverlap: string;
  let bFresh: string;

  function anonClient(): SupabaseClient {
    return createClient(url as string, anonKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async function makeUser(label: string, role: string): Promise<TestUser> {
    const email = `run${runId}-${label}@onbench-test.invalid`;
    const password = `pw-${randomUUID()}`;
    const { data, error } = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { role },
    });
    if (error || !data.user) {
      throw new Error(`could not create ${label}: ${error?.message}`);
    }
    createdIds.push(data.user.id);
    const user = { id: data.user.id, email, password, client: anonClient() };
    const { error: signInError } = await user.client.auth.signInWithPassword({
      email,
      password,
    });
    if (signInError) {
      throw new Error(`could not sign in ${label}: ${signInError.message}`);
    }
    return user;
  }

  async function makeEngineer(user: TestUser, status: string, rate: number, headline: string) {
    const { error } = await service.from('engineer_profiles').insert({
      user_id: user.id,
      headline,
      bio: 'b'.repeat(60),
      skills: [skill],
      years_experience: 5,
      hourly_rate_inr: rate,
      github_url: `https://github.com/run${runId}`,
      verification_status: status,
    });
    if (error) {
      throw new Error(`could not create profile: ${error.message}`);
    }
  }

  async function addSlot(user: TestUser, start: string, end: string) {
    const { error } = await service
      .from('availability_slots')
      .insert({ engineer_id: user.id, start_at: start, end_at: end });
    if (error) {
      throw new Error(`could not add slot: ${error.message}`);
    }
  }

  const request = (
    user: TestUser,
    engineer: TestUser,
    start: string,
    end: string,
    note: string | null = null
  ) =>
    user.client.rpc('request_booking', {
      p_engineer_id: engineer.id,
      p_start: start,
      p_end: end,
      p_note: note,
    });

  const mine = async (user: TestUser) => {
    const { data, error } = await user.client.rpc('my_bookings');
    expect(error).toBeNull();
    return (data ?? []) as BookingRow[];
  };

  const windows = async (user: TestUser, engineer: TestUser) => {
    const { data } = await user.client.rpc('list_open_slots', {
      p_engineer_id: engineer.id,
    });
    return ((data ?? []) as { start_at: string; end_at: string }[]).map(
      (row) =>
        `${new Date(row.start_at).toISOString().slice(11, 16)}-${new Date(row.end_at).toISOString().slice(11, 16)}`
    );
  };

  const stateOf = async (bookingId: string): Promise<string | undefined> => {
    const { data } = await service
      .from('bookings')
      .select('state')
      .eq('id', bookingId)
      .maybeSingle();
    return data?.state;
  };

  beforeAll(async () => {
    service = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = anonClient();

    engA = await makeUser('bk-a', 'engineer');
    engB = await makeUser('bk-b', 'engineer');
    engC = await makeUser('bk-c', 'engineer');
    c1 = await makeUser('bk-client1', 'client');
    c2 = await makeUser('bk-client2', 'client');

    await makeEngineer(engA, 'verified', 1200, 'Engineer A');
    await makeEngineer(engB, 'verified', 800, 'Engineer B');
    await makeEngineer(engC, 'draft', 500, 'Engineer C unverified');

    // A has two back-to-back slots (one merged window) and another day.
    await addSlot(engA, at(3, 10), at(3, 14));
    await addSlot(engA, at(3, 14), at(3, 16));
    await addSlot(engA, at(5, 10), at(5, 12));
    await addSlot(engB, at(3, 10), at(3, 12));
    await addSlot(engC, at(3, 10), at(3, 12));
  });

  afterAll(async () => {
    for (const id of createdIds) {
      await service.auth.admin.deleteUser(id);
    }
  });

  it('1. a client can request a booking and the amounts are right', async () => {
    const result = await request(c1, engA, at(3, 11), at(3, 12), 'Need help with indexes');
    expect(result.error).toBeNull();
    b1 = result.data as string;

    const rows = await mine(c1);
    const row = rows.find((item) => item.booking_id === b1);
    const expected = computeBookingAmounts(1200, 60);
    expect(row?.state).toBe('requested');
    expect(row?.amount_inr).toBe(expected.amountInr);
    expect(row?.engineer_payout_inr).toBe(expected.engineerPayoutInr);

    const ninety = await request(c1, engA, at(3, 12, 30), at(3, 14));
    expect(ninety.error).toBeNull();
    b90 = ninety.data as string;
    const row90 = (await mine(c1)).find((item) => item.booking_id === b90);
    expect(row90?.amount_inr).toBe(computeBookingAmounts(1200, 90).amountInr);

    const half = await request(c1, engB, at(3, 10), at(3, 10, 30));
    expect(half.error).toBeNull();
    const rowB = (await mine(c1)).find((item) => item.booking_id === half.data);
    expect(rowB?.amount_inr).toBe(computeBookingAmounts(800, 30).amountInr);
    expect(rowB?.engineer_payout_inr).toBe(computeBookingAmounts(800, 30).engineerPayoutInr);

    // A second client may request an overlapping time: requests block nothing.
    const overlap = await request(c2, engA, at(3, 13), at(3, 14));
    expect(overlap.error).toBeNull();
    bOverlap = overlap.data as string;
  });

  it('2. bad requests are rejected', async () => {
    const outside = await request(c2, engA, at(3, 15, 30), at(3, 16, 30));
    expect(outside.error?.message).toMatch(/not available/);

    const noSlots = await request(c2, engA, at(4, 10), at(4, 11));
    expect(noSlots.error?.message).toMatch(/not available/);

    const odd = await request(c2, engA, at(3, 10), at(3, 10, 45));
    expect(odd.error?.message).toMatch(/half hour/);

    const long = await request(c2, engA, at(3, 10), at(3, 12, 30));
    expect(long.error?.message).toMatch(/30, 60, 90 or 120/);

    const past = await request(c2, engA, at(-1, 10), at(-1, 11));
    expect(past.error?.message).toMatch(/at least 2 hours/);

    const far = await request(c2, engA, at(70, 10), at(70, 11));
    expect(far.error?.message).toMatch(/60 days/);

    const note = await request(c2, engA, at(3, 10), at(3, 11), 'x'.repeat(501));
    expect(note.error?.message).toMatch(/500 characters/);

    const unverified = await request(c2, engC, at(3, 10), at(3, 11));
    expect(unverified.error?.message).toMatch(/not available/);

    const asEngineer = await request(engB, engA, at(3, 10), at(3, 11));
    expect(asEngineer.error?.message).toMatch(/only clients/);

    const asAnon = await anon.rpc('request_booking', {
      p_engineer_id: engA.id,
      p_start: at(3, 10),
      p_end: at(3, 11),
    });
    expect(asAnon.error).not.toBeNull();
  });

  it('3. each person sees only their own bookings, and engineers never see an email', async () => {
    const forEngineer = await mine(engA);
    const row = forEngineer.find((item) => item.booking_id === b1);
    expect(row?.my_role).toBe('engineer');
    expect(row?.client_ref).toHaveLength(8);
    expect(row).not.toHaveProperty('email');
    expect(row).not.toHaveProperty('client_id');
    expect(JSON.stringify(forEngineer)).not.toContain(c1.email);

    const other = await mine(engB);
    expect(other.some((item) => item.booking_id === b1)).toBe(false);

    const otherClient = await mine(c2);
    expect(otherClient.some((item) => item.booking_id === b1)).toBe(false);
    expect(otherClient.some((item) => item.booking_id === bOverlap)).toBe(true);

    for (const user of [c1, engA]) {
      const read = await user.client.from('bookings').select('*');
      expect(read.error).not.toBeNull();
      const update = await user.client.from('bookings').update({ state: 'accepted' }).eq('id', b1);
      expect(update.error).not.toBeNull();
      const del = await user.client.from('bookings').delete().eq('id', b1);
      expect(del.error).not.toBeNull();
    }
    const asAnon = await anon.rpc('my_bookings');
    expect(asAnon.error).not.toBeNull();
  });

  it('4. requests take no time away, and only the engineer can accept', async () => {
    expect(await windows(c2, engA)).toEqual(['10:00-16:00', '10:00-12:00']);

    const byClient = await c1.client.rpc('accept_booking', {
      p_booking_id: b1,
    });
    expect(byClient.error?.message).toMatch(/not found/);
    const byOther = await engB.client.rpc('accept_booking', {
      p_booking_id: b1,
    });
    expect(byOther.error?.message).toMatch(/not found/);
    const byAnon = await anon.rpc('accept_booking', { p_booking_id: b1 });
    expect(byAnon.error).not.toBeNull();
    expect(await stateOf(b1)).toBe('requested');
  });

  it('5. accepting takes the time, declines overlapping requests, and frees it again on cancel', async () => {
    const accept = await engA.client.rpc('accept_booking', {
      p_booking_id: b1,
    });
    expect(accept.error).toBeNull();
    expect(await stateOf(b1)).toBe('accepted');

    // c2's 13:00-14:00 request does not overlap 11:00-12:00, so it stays.
    expect(await stateOf(bOverlap)).toBe('requested');

    expect(await windows(c2, engA)).toEqual(['10:00-11:00', '12:00-16:00', '10:00-12:00']);

    const over = await request(c2, engA, at(3, 10, 30), at(3, 11, 30));
    expect(over.error?.message).toMatch(/not available/);

    // A booking can span the two back-to-back slots.
    const across = await request(c2, engA, at(3, 15), at(3, 16));
    expect(across.error).toBeNull();

    const again = await engA.client.rpc('accept_booking', { p_booking_id: b1 });
    expect(again.error?.message).toMatch(/only requested/);

    // Accepting 12:30-14:00 auto-declines the overlapping 13:00-14:00 request.
    const second = await engA.client.rpc('accept_booking', {
      p_booking_id: b90,
    });
    expect(second.error).toBeNull();
    expect(await stateOf(bOverlap)).toBe('declined');
    const declined = (await mine(c2)).find((item) => item.booking_id === bOverlap);
    expect(declined?.state_reason).toMatch(/given to another booking/);

    const search = await c1.client.rpc('search_engineers', {
      p_skill: skill,
      p_max_rate: null,
      p_within_days: 14,
    });
    expect(search.error).toBeNull();
    const rowA = (search.data as { engineer_id: string; open_slots: number }[]).find(
      (item) => item.engineer_id === engA.id
    );
    expect(rowA?.open_slots).toBeGreaterThanOrEqual(2);

    const otherClientCancel = await c2.client.rpc('cancel_booking', {
      p_booking_id: b1,
    });
    expect(otherClientCancel.error?.message).toMatch(/not found/);

    const cancel = await c1.client.rpc('cancel_booking', {
      p_booking_id: b1,
      p_reason: 'Plans changed',
    });
    expect(cancel.error).toBeNull();
    const cancelled = (await mine(c1)).find((item) => item.booking_id === b1);
    expect(cancelled?.state).toBe('cancelled');
    expect(cancelled?.state_reason).toMatch(/cancelled by the client: Plans changed/);
    expect((await windows(c2, engA)).join(',')).toContain('10:00-12:30');

    const twice = await c1.client.rpc('cancel_booking', { p_booking_id: b1 });
    expect(twice.error?.message).toMatch(/only requested, accepted or paid/);
    const reaccept = await engA.client.rpc('accept_booking', {
      p_booking_id: b1,
    });
    expect(reaccept.error?.message).toMatch(/only requested/);
  });

  it('6. engineers decline requests, and cancel only accepted bookings', async () => {
    const fresh = await request(c2, engA, at(5, 11), at(5, 12));
    expect(fresh.error).toBeNull();
    bFresh = fresh.data as string;

    const byClient = await c1.client.rpc('decline_booking', {
      p_booking_id: bFresh,
    });
    expect(byClient.error?.message).toMatch(/not found/);

    const cancelRequest = await engA.client.rpc('cancel_booking', {
      p_booking_id: bFresh,
    });
    expect(cancelRequest.error?.message).toMatch(/decline requests/);

    const decline = await engA.client.rpc('decline_booking', {
      p_booking_id: bFresh,
      p_reason: 'Not a good time',
    });
    expect(decline.error).toBeNull();
    const row = (await mine(c2)).find((item) => item.booking_id === bFresh);
    expect(row?.state).toBe('declined');
    expect(row?.state_reason).toBe('Not a good time');

    const cancelAccepted = await engA.client.rpc('cancel_booking', {
      p_booking_id: b90,
      p_reason: 'Sick',
    });
    expect(cancelAccepted.error).toBeNull();
    expect(await stateOf(b90)).toBe('cancelled');
  });

  it('7. unanswered requests expire, and only the service role can sweep', async () => {
    const insert = await service
      .from('bookings')
      .insert({
        client_id: c1.id,
        engineer_id: engA.id,
        start_at: at(5, 10),
        end_at: at(5, 11),
        duration_minutes: 60,
        rate_snapshot_inr: 1200,
        amount_inr: 1200,
        platform_fee_inr: 180,
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .select('id')
      .single();
    expect(insert.error).toBeNull();
    const expiredId = insert.data?.id as string;

    const accept = await engA.client.rpc('accept_booking', {
      p_booking_id: expiredId,
    });
    expect(accept.error?.message).toMatch(/expired/);

    const byUser = await c1.client.rpc('sweep_expired_bookings');
    expect(byUser.error).not.toBeNull();

    const swept = await service.rpc('sweep_expired_bookings');
    expect(swept.error).toBeNull();
    expect(swept.data as number).toBeGreaterThanOrEqual(1);
    expect(await stateOf(expiredId)).toBe('expired');
  });

  it('8. the database itself blocks illegal changes', async () => {
    const reopen = await service.from('bookings').update({ state: 'accepted' }).eq('id', b1);
    expect(reopen.error?.message).toMatch(/cannot change from/);

    const amount = await service.from('bookings').update({ amount_inr: 1 }).eq('id', b1);
    expect(amount.error?.message).toMatch(/cannot be changed/);

    // Two accepted bookings for one engineer can never overlap.
    const nb = await request(c2, engA, at(5, 10), at(5, 11));
    expect(nb.error).toBeNull();
    const nbAccept = await engA.client.rpc('accept_booking', {
      p_booking_id: nb.data,
    });
    expect(nbAccept.error).toBeNull();
    const overlap = await service.from('bookings').insert({
      client_id: c1.id,
      engineer_id: engA.id,
      start_at: at(5, 10, 30),
      end_at: at(5, 11, 30),
      duration_minutes: 60,
      rate_snapshot_inr: 1200,
      amount_inr: 1200,
      platform_fee_inr: 180,
      expires_at: at(4, 10),
      payment_due_at: at(4, 11),
      state: 'accepted',
    });
    expect(overlap.error).not.toBeNull();

    const odd = await service.from('bookings').insert({
      client_id: c1.id,
      engineer_id: engA.id,
      start_at: at(6, 10),
      end_at: at(6, 10, 45),
      duration_minutes: 45,
      rate_snapshot_inr: 1200,
      amount_inr: 900,
      platform_fee_inr: 135,
      expires_at: at(5, 10),
    });
    expect(odd.error).not.toBeNull();
  });

  it('9. a paused engineer cannot be booked or accept bookings', async () => {
    const pending = await request(c1, engB, at(3, 11), at(3, 12));
    expect(pending.error).toBeNull();

    const paused = await service
      .from('engineer_profiles')
      .update({ verification_status: 'paused' })
      .eq('user_id', engB.id);
    expect(paused.error).toBeNull();

    const book = await request(c2, engB, at(3, 10), at(3, 11));
    expect(book.error?.message).toMatch(/not available/);

    const accept = await engB.client.rpc('accept_booking', {
      p_booking_id: pending.data,
    });
    expect(accept.error?.message).toMatch(/only verified/);

    const search = await c1.client.rpc('search_engineers', {
      p_skill: skill,
      p_max_rate: 900,
      p_within_days: 14,
    });
    expect((search.data as { engineer_id: string }[]).map((r) => r.engineer_id)).not.toContain(
      engB.id
    );
  });
});
