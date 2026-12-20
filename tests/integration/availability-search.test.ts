import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Integration tests for slice 4 (availability and search).
// They run against your real Supabase project: npm run test:db
// Each run creates its own users and deletes them afterwards.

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

// A time `days` from now at the given UTC hour, on the hour.
function at(days: number, hour: number, minute = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hour, minute, 0, 0);
  return date.toISOString();
}

describe.skipIf(!hasEnv)('Availability and search', () => {
  const runId = Date.now();
  // Unique skills keep these tests apart from any real data in the project.
  const skill = `sk${runId}`;
  const createdIds: string[] = [];
  let service: SupabaseClient;
  let anon: SupabaseClient;
  let engA: TestUser;
  let engB: TestUser;
  let engC: TestUser;
  let client: TestUser;
  let slotA: string;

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

  async function makeProfile(
    user: TestUser,
    status: string,
    rate: number,
    skills: string[],
    headline: string
  ) {
    // The service role writes the profile directly, as an admin approval would.
    const { error } = await service.from('engineer_profiles').insert({
      user_id: user.id,
      headline,
      bio: 'b'.repeat(60),
      skills,
      years_experience: 5,
      hourly_rate_inr: rate,
      github_url: `https://github.com/run${runId}`,
      verification_status: status,
    });
    if (error) {
      throw new Error(`could not create profile: ${error.message}`);
    }
  }

  const addSlot = (user: TestUser, start: string, end: string) =>
    user.client.rpc('add_availability_slot', { p_start: start, p_end: end });

  const search = (
    user: TestUser,
    params: {
      p_skill?: string | null;
      p_max_rate?: number | null;
      p_within_days?: number;
    }
  ) =>
    user.client.rpc('search_engineers', {
      p_skill: skill,
      p_max_rate: null,
      p_within_days: 14,
      ...params,
    });

  beforeAll(async () => {
    service = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = anonClient();

    engA = await makeUser('slot-a', 'engineer');
    engB = await makeUser('slot-b', 'engineer');
    engC = await makeUser('slot-c', 'engineer');
    client = await makeUser('slot-client', 'client');

    await makeProfile(engA, 'verified', 1500, [skill, `${skill}a`], 'Engineer A');
    await makeProfile(engB, 'verified', 800, [skill, `${skill}b`], 'Engineer B');
    await makeProfile(engC, 'draft', 500, [skill], 'Engineer C unverified');
  });

  afterAll(async () => {
    // Deleting the auth user cascades to the profile and its slots.
    for (const id of createdIds) {
      await service.auth.admin.deleteUser(id);
    }
  });

  it('1. a verified engineer can add slots, and the rules are enforced', async () => {
    const first = await addSlot(engA, at(2, 10), at(2, 12));
    expect(first.error).toBeNull();
    slotA = first.data as string;

    const overlap = await addSlot(engA, at(2, 11), at(2, 13));
    expect(overlap.error?.message).toMatch(/overlaps/);

    const adjacent = await addSlot(engA, at(2, 12), at(2, 13));
    expect(adjacent.error).toBeNull();

    const sameTimeOtherEngineer = await addSlot(engB, at(2, 10), at(2, 12));
    expect(sameTimeOtherEngineer.error).toBeNull();

    const farSlot = await addSlot(engB, at(40, 10), at(40, 12));
    expect(farSlot.error).toBeNull();

    const past = await addSlot(engA, at(-1, 10), at(-1, 12));
    expect(past.error?.message).toMatch(/future/);

    const quarter = await addSlot(engA, at(3, 10, 15), at(3, 12));
    expect(quarter.error?.message).toMatch(/hour or half hour/);

    const long = await addSlot(engA, at(3, 6), at(3, 15));
    expect(long.error?.message).toMatch(/at most 8 hours/);

    const backwards = await addSlot(engA, at(3, 12), at(3, 10));
    expect(backwards.error?.message).toMatch(/after the start/);

    const tooFar = await addSlot(engA, at(70, 10), at(70, 12));
    expect(tooFar.error?.message).toMatch(/60 days/);
  });

  it('2. an unverified engineer, a client and a logged-out visitor cannot add slots', async () => {
    const unverified = await addSlot(engC, at(4, 10), at(4, 12));
    expect(unverified.error?.message).toMatch(/only verified/);

    const asClient = await addSlot(client, at(4, 10), at(4, 12));
    expect(asClient.error?.message).toMatch(/only verified/);

    const asAnon = await anon.rpc('add_availability_slot', {
      p_start: at(4, 10),
      p_end: at(4, 12),
    });
    expect(asAnon.error).not.toBeNull();

    const { data } = await service
      .from('availability_slots')
      .select('id')
      .in('engineer_id', [engC.id, client.id]);
    expect(data).toEqual([]);
  });

  it('3. nobody can write slots directly, and reads are limited to your own', async () => {
    for (const user of [engA, client]) {
      const insert = await user.client.from('availability_slots').insert({
        engineer_id: engA.id,
        start_at: at(9, 10),
        end_at: at(9, 11),
      });
      expect(insert.error).not.toBeNull();

      const del = await user.client.from('availability_slots').delete().eq('id', slotA);
      expect(del.error).not.toBeNull();
    }

    const own = await engA.client.from('availability_slots').select('engineer_id');
    expect(own.error).toBeNull();
    expect(own.data?.length).toBeGreaterThanOrEqual(2);
    expect(own.data?.every((row) => row.engineer_id === engA.id)).toBe(true);

    const asClient = await client.client.from('availability_slots').select('id');
    expect(asClient.data ?? []).toEqual([]);

    const asAnon = await anon.from('availability_slots').select('id');
    expect(asAnon.error).not.toBeNull();
  });

  it('4. only the owner can remove an upcoming slot', async () => {
    const byOther = await engB.client.rpc('remove_availability_slot', {
      p_slot_id: slotA,
    });
    expect(byOther.error?.message).toMatch(/not found/);

    const byClient = await client.client.rpc('remove_availability_slot', {
      p_slot_id: slotA,
    });
    expect(byClient.error?.message).toMatch(/not found/);

    const stillThere = await service.from('availability_slots').select('id').eq('id', slotA);
    expect(stillThere.data).toHaveLength(1);

    const temp = await addSlot(engA, at(5, 10), at(5, 11));
    expect(temp.error).toBeNull();
    const own = await engA.client.rpc('remove_availability_slot', {
      p_slot_id: temp.data,
    });
    expect(own.error).toBeNull();
  });

  it('5. search shows verified engineers with slots, filtered, and only public fields', async () => {
    // An unverified engineer with a slot (written by the service role) must not appear.
    const planted = await service.from('availability_slots').insert({
      engineer_id: engC.id,
      start_at: at(2, 14),
      end_at: at(2, 15),
    });
    expect(planted.error).toBeNull();

    const all = await search(client, {});
    expect(all.error).toBeNull();
    const rows = all.data as Record<string, unknown>[];
    const ids = rows.map((row) => row.engineer_id);
    expect(ids).toContain(engA.id);
    expect(ids).toContain(engB.id);
    expect(ids).not.toContain(engC.id);
    expect(Object.keys(rows[0]).sort()).toEqual([
      'bio',
      'engineer_id',
      'headline',
      'hourly_rate_inr',
      'next_available',
      'open_slots',
      'skills',
      'years_experience',
    ]);
    // A's two slots are back to back, so free time merges them into one window.
    expect(rows.find((row) => row.engineer_id === engA.id)?.open_slots).toBe(1);

    const onlyA = await search(client, { p_skill: `${skill}a` });
    expect((onlyA.data as { engineer_id: string }[]).map((r) => r.engineer_id)).toEqual([engA.id]);

    const partial = await search(client, { p_skill: skill.slice(0, -2) });
    expect(partial.data).toEqual([]);

    const cheap = await search(client, { p_max_rate: 1000 });
    expect((cheap.data as { engineer_id: string }[]).map((r) => r.engineer_id)).toEqual([engB.id]);

    const near = await search(client, { p_within_days: 14 });
    expect(
      (near.data as { engineer_id: string; open_slots: number }[]).find(
        (r) => r.engineer_id === engB.id
      )?.open_slots
    ).toBe(1);
    const wide = await search(client, { p_within_days: 60 });
    expect(
      (wide.data as { engineer_id: string; open_slots: number }[]).find(
        (r) => r.engineer_id === engB.id
      )?.open_slots
    ).toBe(2);

    const hostile = await search(client, {
      p_skill: "'; drop table public.profiles; --",
    });
    expect(hostile.error).toBeNull();
    expect(hostile.data).toEqual([]);
  });

  it('6. engineers and logged-out visitors cannot search', async () => {
    const asEngineer = await search(engA, {});
    expect(asEngineer.error?.message).toMatch(/only clients/);

    const asAnon = await anon.rpc('search_engineers', { p_skill: skill });
    expect(asAnon.error).not.toBeNull();
  });

  it('7. a client sees a verified engineer and their slots, but no contact details', async () => {
    const profile = await client.client.rpc('get_public_engineer', {
      p_engineer_id: engA.id,
    });
    expect(profile.error).toBeNull();
    const rows = profile.data as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('email');
    expect(rows[0]).not.toHaveProperty('github_url');
    expect(rows[0]).not.toHaveProperty('linkedin_url');

    const slots = await client.client.rpc('list_open_slots', {
      p_engineer_id: engA.id,
    });
    expect(slots.error).toBeNull();
    const list = slots.data as { start_at: string; end_at: string }[];
    // The two back-to-back slots are shown as one free window.
    expect(list).toHaveLength(1);
    expect(new Date(list[0].start_at).toISOString()).toBe(at(2, 10));
    expect(new Date(list[0].end_at).toISOString()).toBe(at(2, 13));

    const unverified = await client.client.rpc('get_public_engineer', {
      p_engineer_id: engC.id,
    });
    expect(unverified.data).toEqual([]);
    const noSlots = await client.client.rpc('list_open_slots', {
      p_engineer_id: engC.id,
    });
    expect(noSlots.data).toEqual([]);

    const asEngineer = await engA.client.rpc('list_open_slots', {
      p_engineer_id: engB.id,
    });
    expect(asEngineer.error?.message).toMatch(/only clients/);
    const asAnon = await anon.rpc('get_public_engineer', {
      p_engineer_id: engA.id,
    });
    expect(asAnon.error).not.toBeNull();
  });

  it('8. pausing an engineer hides them at once and stops new slots', async () => {
    const paused = await service
      .from('engineer_profiles')
      .update({ verification_status: 'paused' })
      .eq('user_id', engA.id);
    expect(paused.error).toBeNull();

    const result = await search(client, { p_skill: `${skill}a` });
    expect(result.data).toEqual([]);

    const add = await addSlot(engA, at(20, 10), at(20, 11));
    expect(add.error?.message).toMatch(/only verified/);
  });
});
