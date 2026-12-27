import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeBookingAmounts } from '../../src/domain/booking';

// Integration tests for slice 6 (payments with the fake provider).
// They run against your real Supabase project: npm run test:db
// The tests switch the setting payments_mode between 'fake' and 'live',
// and put it back to what it was when they finish.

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

function nextHalfHour(offsetMs: number): Date {
  return new Date(Math.ceil((Date.now() + offsetMs) / 1_800_000) * 1_800_000);
}

describe.skipIf(!hasEnv)('Payments with the fake provider', () => {
  const runId = Date.now();
  const createdIds: string[] = [];
  let service: SupabaseClient;
  let anon: SupabaseClient;
  let engA: TestUser;
  let c1: TestUser;
  let c2: TestUser;
  let originalMode = 'live';
  let b1: string;
  let pay1: string;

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

  async function setMode(mode: 'fake' | 'live') {
    const { error } = await service
      .from('app_settings')
      .update({ value: mode })
      .eq('key', 'payments_mode');
    if (error) {
      throw new Error(`could not set payments mode: ${error.message}`);
    }
  }

  const request = (user: TestUser, start: string, end: string) =>
    user.client.rpc('request_booking', {
      p_engineer_id: engA.id,
      p_start: start,
      p_end: end,
      p_note: null,
    });

  const accept = (id: string) => engA.client.rpc('accept_booking', { p_booking_id: id });
  const startPay = (user: TestUser, bookingId: string) =>
    user.client.rpc('start_payment', { p_booking_id: bookingId });
  const confirm = (user: TestUser, paymentId: string) =>
    user.client.rpc('fake_confirm_payment', { p_payment_id: paymentId });

  const booking = async (id: string) => {
    const { data } = await service.from('bookings').select('*').eq('id', id).single();
    return data as Record<string, unknown> | null;
  };
  const payments = async (bookingId: string) => {
    const { data } = await service
      .from('payments')
      .select('*')
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: true });
    return (data ?? []) as Record<string, unknown>[];
  };
  const windows = async (user: TestUser) => {
    const { data } = await user.client.rpc('list_open_slots', {
      p_engineer_id: engA.id,
    });
    return ((data ?? []) as { start_at: string; end_at: string }[]).map(
      (row) =>
        `${new Date(row.start_at).toISOString().slice(11, 16)}-${new Date(row.end_at).toISOString().slice(11, 16)}`
    );
  };

  beforeAll(async () => {
    service = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = anonClient();

    const current = await service
      .from('app_settings')
      .select('value')
      .eq('key', 'payments_mode')
      .single();
    originalMode = (current.data?.value as string) ?? 'live';

    engA = await makeUser('pay-eng', 'engineer');
    c1 = await makeUser('pay-client1', 'client');
    c2 = await makeUser('pay-client2', 'client');

    const profile = await service.from('engineer_profiles').insert({
      user_id: engA.id,
      headline: 'Payments test engineer',
      bio: 'b'.repeat(60),
      skills: [`pay${runId}`],
      years_experience: 5,
      hourly_rate_inr: 1200,
      github_url: `https://github.com/run${runId}`,
      verification_status: 'verified',
    });
    if (profile.error) {
      throw new Error(`could not create profile: ${profile.error.message}`);
    }

    const near = nextHalfHour(5 * 3_600_000);
    const slots = await service.from('availability_slots').insert([
      { engineer_id: engA.id, start_at: at(3, 10), end_at: at(3, 16) },
      { engineer_id: engA.id, start_at: at(4, 10), end_at: at(4, 12) },
      {
        engineer_id: engA.id,
        start_at: near.toISOString(),
        end_at: new Date(near.getTime() + 4 * 3_600_000).toISOString(),
      },
    ]);
    if (slots.error) {
      throw new Error(`could not add slots: ${slots.error.message}`);
    }
  });

  afterAll(async () => {
    await setMode(originalMode as 'fake' | 'live');
    for (const id of createdIds) {
      await service.auth.admin.deleteUser(id);
    }
  });

  it('1. accepting sets a deadline, and only the client can start a payment', async () => {
    const requested = await request(c1, at(3, 11), at(3, 12));
    expect(requested.error).toBeNull();
    b1 = requested.data as string;

    const early = await startPay(c1, b1);
    expect(early.error?.message).toMatch(/only accepted/);

    expect((await accept(b1)).error).toBeNull();
    const row = await booking(b1);
    const dueMs = Date.parse(row?.payment_due_at as string);
    const acceptedMs = Date.parse(row?.responded_at as string);
    expect(Math.abs(dueMs - acceptedMs - 24 * 3_600_000)).toBeLessThan(5000);

    expect((await startPay(c2, b1)).error?.message).toMatch(/not found/);
    expect((await startPay(engA, b1)).error?.message).toMatch(/only clients/);
    expect((await anon.rpc('start_payment', { p_booking_id: b1 })).error).not.toBeNull();

    const started = await startPay(c1, b1);
    expect(started.error).toBeNull();
    pay1 = started.data as string;
    const rows = await payments(b1);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].amount_inr).toBe(computeBookingAmounts(1200, 60).amountInr);

    const again = await startPay(c1, b1);
    expect(again.data).toBe(pay1);
    expect(await payments(b1)).toHaveLength(1);
  });

  it('2. the fake confirmation is refused while the mode is live', async () => {
    await setMode('live');
    const result = await confirm(c1, pay1);
    expect(result.error?.message).toMatch(/switched off/);
    expect((await booking(b1))?.state).toBe('accepted');
  });

  it('3. only the owner can confirm, and confirming twice is harmless', async () => {
    await setMode('fake');

    expect((await confirm(c2, pay1)).error?.message).toMatch(/not found/);
    expect((await confirm(engA, pay1)).error?.message).toMatch(/only clients/);
    expect((await anon.rpc('fake_confirm_payment', { p_payment_id: pay1 })).error).not.toBeNull();
    const unknown = await confirm(c1, randomUUID());
    expect(unknown.error?.message).toMatch(/not found/);

    expect((await confirm(c1, pay1)).error).toBeNull();
    expect((await booking(b1))?.state).toBe('paid');
    const rows = await payments(b1);
    expect(rows[0].status).toBe('succeeded');
    expect(rows[0].paid_at).not.toBeNull();

    expect((await confirm(c1, pay1)).error).toBeNull();
    expect(await payments(b1)).toHaveLength(1);

    expect((await startPay(c1, b1)).error?.message).toMatch(/only accepted/);
  });

  it('4. paid time stays blocked, and each side sees the right fields', async () => {
    const free = await windows(c2);
    expect(free).toContain('10:00-11:00');
    expect(free).toContain('12:00-16:00');
    expect(free).not.toContain('10:00-16:00');

    const over = await request(c2, at(3, 11), at(3, 12));
    expect(over.error?.message).toMatch(/not available/);

    const clientRows = (await c1.client.rpc('my_bookings')).data as Record<string, unknown>[];
    const clientRow = clientRows.find((r) => r.booking_id === b1);
    expect(clientRow?.state).toBe('paid');
    expect(clientRow?.payment_status).toBe('succeeded');
    expect(clientRow?.payment_id).toBe(pay1);

    const engineerRows = (await engA.client.rpc('my_bookings')).data as Record<string, unknown>[];
    const engineerRow = engineerRows.find((r) => r.booking_id === b1);
    expect(engineerRow?.payment_status).toBe('succeeded');
    expect(engineerRow?.payment_id).toBeNull();
    expect(engineerRow?.engineer_payout_inr).toBe(
      computeBookingAmounts(1200, 60).engineerPayoutInr
    );
    expect(JSON.stringify(engineerRows)).not.toContain(c1.email);
  });

  it("5. nobody can touch the payment tables or read someone else's payment", async () => {
    for (const table of ['payments', 'app_settings']) {
      for (const user of [c1, engA]) {
        expect((await user.client.from(table).select('*')).error).not.toBeNull();
        expect(
          (
            await user.client
              .from(table)
              .update({ updated_at: new Date().toISOString() })
              .neq('updated_at', '1970-01-01')
          ).error
        ).not.toBeNull();
        expect(
          (await user.client.from(table).delete().neq('updated_at', '1970-01-01')).error
        ).not.toBeNull();
      }
      expect((await anon.from(table).select('*')).error).not.toBeNull();
    }

    const own = await c1.client.rpc('my_payment', { p_payment_id: pay1 });
    expect((own.data as { amount_inr: number }[])[0].amount_inr).toBe(1200);
    const other = await c2.client.rpc('my_payment', { p_payment_id: pay1 });
    expect(other.data).toEqual([]);
    const engineer = await engA.client.rpc('my_payment', {
      p_payment_id: pay1,
    });
    expect(engineer.data).toEqual([]);
  });

  it('6. a client cancelling a paid booking more than 24 hours ahead is refunded', async () => {
    const cancel = await c1.client.rpc('cancel_booking', {
      p_booking_id: b1,
      p_reason: 'Plans changed',
    });
    expect(cancel.error).toBeNull();
    expect((await booking(b1))?.state).toBe('cancelled');
    const rows = await payments(b1);
    expect(rows[0].status).toBe('refunded');
    expect(rows[0].refund_amount_inr).toBe(rows[0].amount_inr);
    expect(rows[0].refunded_at).not.toBeNull();
    expect(await windows(c2)).toContain('10:00-16:00');
  });

  it('7. an engineer cancelling a paid booking refunds it, but nothing is refunded in live mode', async () => {
    const requested = await request(c2, at(3, 13), at(3, 14));
    expect(requested.error).toBeNull();
    const id = requested.data as string;
    expect((await accept(id)).error).toBeNull();
    const payId = (await startPay(c2, id)).data as string;
    expect((await confirm(c2, payId)).error).toBeNull();
    expect((await booking(id))?.state).toBe('paid');

    await setMode('live');
    const refused = await engA.client.rpc('cancel_booking', {
      p_booking_id: id,
    });
    expect(refused.error?.message).toMatch(/refunds are not available/);
    expect((await booking(id))?.state).toBe('paid');
    expect((await payments(id))[0].status).toBe('succeeded');

    await setMode('fake');
    const cancel = await engA.client.rpc('cancel_booking', {
      p_booking_id: id,
      p_reason: 'Sick',
    });
    expect(cancel.error).toBeNull();
    const rows = await payments(id);
    expect(rows[0].status).toBe('refunded');
    expect(rows[0].refund_amount_inr).toBe(1200);
  });

  it('8. inside 24 hours the client cannot cancel a paid booking, and the deadline is capped', async () => {
    const start = nextHalfHour(5 * 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    const requested = await request(c1, start.toISOString(), end.toISOString());
    expect(requested.error).toBeNull();
    const id = requested.data as string;
    expect((await accept(id)).error).toBeNull();

    const row = await booking(id);
    const gap = Date.parse(row?.start_at as string) - Date.parse(row?.payment_due_at as string);
    expect(Math.abs(gap - 30 * 60_000)).toBeLessThan(1000);

    const payId = (await startPay(c1, id)).data as string;
    expect((await confirm(c1, payId)).error).toBeNull();

    const refused = await c1.client.rpc('cancel_booking', { p_booking_id: id });
    expect(refused.error?.message).toMatch(/more than 24 hours/);
    expect((await booking(id))?.state).toBe('paid');
    expect((await payments(id))[0].status).toBe('succeeded');

    const byEngineer = await engA.client.rpc('cancel_booking', {
      p_booking_id: id,
    });
    expect(byEngineer.error).toBeNull();
    expect((await payments(id))[0].status).toBe('refunded');
  });

  it('9. after the deadline an unpaid booking cannot be paid, holds no time, and is swept', async () => {
    const insert = await service
      .from('bookings')
      .insert({
        client_id: c1.id,
        engineer_id: engA.id,
        start_at: at(4, 10),
        end_at: at(4, 11),
        duration_minutes: 60,
        rate_snapshot_inr: 1200,
        amount_inr: 1200,
        platform_fee_inr: 180,
        expires_at: at(5, 10),
        state: 'accepted',
        payment_due_at: new Date(Date.now() - 60_000).toISOString(),
        responded_at: new Date(Date.now() - 86_400_000).toISOString(),
      })
      .select('id')
      .single();
    expect(insert.error).toBeNull();
    const id = insert.data?.id as string;
    const pending = await service
      .from('payments')
      .insert({ booking_id: id, amount_inr: 1200 })
      .select('id')
      .single();
    expect(pending.error).toBeNull();

    expect((await startPay(c1, id)).error?.message).toMatch(/deadline has passed/);
    expect((await confirm(c1, pending.data?.id as string)).error?.message).toMatch(
      /deadline has passed/
    );
    expect(await windows(c2)).toContain('10:00-12:00');

    expect((await c1.client.rpc('sweep_expired_bookings')).error).not.toBeNull();
    const swept = await service.rpc('sweep_expired_bookings');
    expect(swept.error).toBeNull();
    expect((await booking(id))?.state).toBe('expired');
    expect((await payments(id))[0].status).toBe('cancelled');
  });

  it('10. the database itself blocks illegal changes', async () => {
    const rows = await payments(b1);
    const paymentId = rows[0].id as string;

    const reopen = await service.from('payments').update({ status: 'pending' }).eq('id', paymentId);
    expect(reopen.error?.message).toMatch(/cannot change from/);

    const amount = await service.from('payments').update({ amount_inr: 1 }).eq('id', paymentId);
    expect(amount.error?.message).toMatch(/cannot be changed/);

    const revive = await service.from('bookings').update({ state: 'accepted' }).eq('id', b1);
    expect(revive.error?.message).toMatch(/cannot change from/);

    const requested = await request(c2, at(4, 11), at(4, 12));
    expect(requested.error).toBeNull();
    const id = requested.data as string;
    expect((await accept(id)).error).toBeNull();
    const deadline = await service
      .from('bookings')
      .update({
        payment_due_at: new Date(Date.now() + 9 * 86_400_000).toISOString(),
      })
      .eq('id', id);
    expect(deadline.error?.message).toMatch(/deadline cannot be changed/);

    const twice = await service.from('payments').insert([
      { booking_id: id, amount_inr: 1200, status: 'succeeded' },
      { booking_id: id, amount_inr: 1200, status: 'succeeded' },
    ]);
    expect(twice.error).not.toBeNull();
  });
});
