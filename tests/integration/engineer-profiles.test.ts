import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Integration tests for slice 3 (engineer profiles and the review queue).
// They run against your real Supabase project: npm run test:db
// Each run creates its own users and deletes them afterwards. Audit rows
// cannot be deleted, so each run leaves a few audit_logs rows behind.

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

const goodProfile = {
  p_headline: 'Backend engineer with Postgres focus',
  p_bio:
    'I have built and operated production backend systems for six years, mostly Python and Go services on AWS.',
  p_skills: ['Python', 'go', 'python', ' AWS '],
  p_years: 6,
  p_rate: 1200,
  p_github: 'https://github.com/someone',
  p_linkedin: '',
};

describe.skipIf(!hasEnv)('Engineer profiles and review queue', () => {
  const runId = Date.now();
  const createdIds: string[] = [];
  let service: SupabaseClient;
  let eng1: TestUser;
  let eng2: TestUser;
  let client: TestUser;
  let admin: TestUser;
  let anon: SupabaseClient;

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
    // Register for cleanup before anything else can fail.
    createdIds.push(data.user.id);
    return { id: data.user.id, email, password, client: anonClient() };
  }

  function anonClient(): SupabaseClient {
    return createClient(url as string, anonKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async function signIn(user: TestUser) {
    const { error } = await user.client.auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    if (error) {
      throw new Error(`could not sign in ${user.email}: ${error.message}`);
    }
  }

  async function statusOf(userId: string): Promise<string | undefined> {
    const { data } = await service
      .from('engineer_profiles')
      .select('verification_status')
      .eq('user_id', userId)
      .maybeSingle();
    return data?.verification_status;
  }

  beforeAll(async () => {
    service = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = anonClient();

    eng1 = await makeUser('eng1', 'engineer');
    eng2 = await makeUser('eng2', 'engineer');
    client = await makeUser('client', 'client');
    admin = await makeUser('admin', 'client');

    // Admins are never created by sign-up. Promote with the service role.
    const { error } = await service.from('profiles').update({ role: 'admin' }).eq('id', admin.id);
    if (error) {
      throw new Error(`could not promote admin: ${error.message}`);
    }

    for (const user of [eng1, eng2, client, admin]) {
      await signIn(user);
    }
  });

  afterAll(async () => {
    // Deleting the auth user cascades to the profile, the engineer profile
    // and its verification records.
    for (const id of createdIds) {
      await service.auth.admin.deleteUser(id);
    }
  });

  it('1. an engineer can save a profile and it is cleaned', async () => {
    const { error } = await eng1.client.rpc('save_engineer_profile', goodProfile);
    expect(error).toBeNull();

    const { data, error: readError } = await eng1.client
      .from('engineer_profiles')
      .select('skills, verification_status')
      .single();
    expect(readError).toBeNull();
    expect(data?.skills).toEqual(['aws', 'go', 'python']);
    expect(data?.verification_status).toBe('draft');
  });

  it('2. a client, an admin and a logged-out visitor cannot save a profile', async () => {
    const asClient = await client.client.rpc('save_engineer_profile', goodProfile);
    expect(asClient.error?.message).toMatch(/only engineers/);

    const asAdmin = await admin.client.rpc('save_engineer_profile', goodProfile);
    expect(asAdmin.error?.message).toMatch(/only engineers/);

    const asAnon = await anon.rpc('save_engineer_profile', goodProfile);
    expect(asAnon.error).not.toBeNull();

    const { data } = await service
      .from('engineer_profiles')
      .select('user_id')
      .in('user_id', [client.id, admin.id]);
    expect(data).toEqual([]);
  });

  it('3. an engineer cannot write the table or read verification records directly', async () => {
    const update = await eng1.client
      .from('engineer_profiles')
      .update({ verification_status: 'verified' })
      .eq('user_id', eng1.id);
    expect(update.error).not.toBeNull();

    const insert = await eng2.client
      .from('engineer_profiles')
      .insert({ user_id: eng2.id, verification_status: 'verified' });
    expect(insert.error).not.toBeNull();

    const del = await eng1.client.from('engineer_profiles').delete().eq('user_id', eng1.id);
    expect(del.error).not.toBeNull();

    const records = await eng1.client.from('verification_records').select('*');
    expect(records.error).not.toBeNull();

    expect(await statusOf(eng1.id)).toBe('draft');
    expect(await statusOf(eng2.id)).toBeUndefined();
  });

  it('4. database limits reject bad input', async () => {
    const badGithub = await eng1.client.rpc('save_engineer_profile', {
      ...goodProfile,
      p_github: 'https://evil.example/x',
    });
    expect(badGithub.error).not.toBeNull();

    const badRate = await eng1.client.rpc('save_engineer_profile', {
      ...goodProfile,
      p_rate: 50,
    });
    expect(badRate.error).not.toBeNull();

    const badYears = await eng1.client.rpc('save_engineer_profile', {
      ...goodProfile,
      p_years: 99,
    });
    expect(badYears.error).not.toBeNull();
  });

  it('5. an incomplete profile cannot be submitted', async () => {
    const saved = await eng2.client.rpc('save_engineer_profile', {
      ...goodProfile,
      p_bio: 'too short',
      p_github: '',
    });
    expect(saved.error).toBeNull();

    const submit = await eng2.client.rpc('submit_engineer_profile');
    expect(submit.error?.message).toMatch(/incomplete/);
    expect(await statusOf(eng2.id)).toBe('draft');

    const asClient = await client.client.rpc('submit_engineer_profile');
    expect(asClient.error?.message).toMatch(/only engineers/);
  });

  it('6. a complete profile is submitted and then locked', async () => {
    const submit = await eng1.client.rpc('submit_engineer_profile');
    expect(submit.error).toBeNull();
    expect(await statusOf(eng1.id)).toBe('in_review');

    const edit = await eng1.client.rpc('save_engineer_profile', goodProfile);
    expect(edit.error?.message).toMatch(/cannot be edited/);

    const again = await eng1.client.rpc('submit_engineer_profile');
    expect(again.error?.message).toMatch(/cannot be submitted/);
  });

  it('7. only admins can use the admin functions', async () => {
    for (const user of [eng1, client]) {
      const queue = await user.client.rpc('admin_review_queue');
      expect(queue.error?.message).toMatch(/admin only/);

      const profile = await user.client.rpc('admin_get_engineer_profile', {
        p_engineer_id: eng1.id,
      });
      expect(profile.error?.message).toMatch(/admin only/);

      const review = await user.client.rpc('admin_review_engineer', {
        p_engineer_id: eng1.id,
        p_decision: 'approve',
        p_note: null,
      });
      expect(review.error?.message).toMatch(/admin only/);
    }

    const anonQueue = await anon.rpc('admin_review_queue');
    expect(anonQueue.error).not.toBeNull();

    // Nobody approved themselves.
    expect(await statusOf(eng1.id)).toBe('in_review');
  });

  it('8. an engineer sees only their own row, and an admin has no direct table read', async () => {
    const own = await eng2.client.from('engineer_profiles').select('user_id');
    expect(own.error).toBeNull();
    expect(own.data?.map((row) => row.user_id)).toEqual([eng2.id]);

    const adminDirect = await admin.client.from('engineer_profiles').select('user_id');
    expect(adminDirect.data ?? []).toEqual([]);

    const anonDirect = await anon.from('engineer_profiles').select('user_id');
    expect(anonDirect.error).not.toBeNull();
  });

  it('9. an admin sees the queue and the profile, and the reads are audited', async () => {
    const queue = await admin.client.rpc('admin_review_queue');
    expect(queue.error).toBeNull();
    const ids = (queue.data as { engineer_id: string }[]).map((row) => row.engineer_id);
    expect(ids).toContain(eng1.id);
    expect(ids).not.toContain(eng2.id);

    const profile = await admin.client.rpc('admin_get_engineer_profile', {
      p_engineer_id: eng1.id,
    });
    expect(profile.error).toBeNull();
    const row = (profile.data as { bio: string; verification_status: string }[])[0];
    expect(row.bio.length).toBeGreaterThan(50);
    expect(row.verification_status).toBe('in_review');

    const { data: audit } = await service
      .from('audit_logs')
      .select('action, actor_id')
      .eq('target', eng1.id);
    const viewed = (audit ?? []).filter(
      (entry) => entry.action === 'admin_viewed_engineer_profile'
    );
    expect(viewed.length).toBeGreaterThanOrEqual(1);
    expect(viewed.every((entry) => entry.actor_id === admin.id)).toBe(true);
  });

  it('10. rejection needs a note, reaches the engineer, and the engineer can resubmit', async () => {
    const noNote = await admin.client.rpc('admin_review_engineer', {
      p_engineer_id: eng1.id,
      p_decision: 'reject',
      p_note: 'no',
    });
    expect(noNote.error?.message).toMatch(/note of at least 10/);

    const badDecision = await admin.client.rpc('admin_review_engineer', {
      p_engineer_id: eng1.id,
      p_decision: 'maybe',
      p_note: null,
    });
    expect(badDecision.error?.message).toMatch(/approve or reject/);

    const reject = await admin.client.rpc('admin_review_engineer', {
      p_engineer_id: eng1.id,
      p_decision: 'reject',
      p_note: 'Please link a real GitHub profile.',
    });
    expect(reject.error).toBeNull();

    const seen = await eng1.client
      .from('engineer_profiles')
      .select('verification_status, review_note')
      .single();
    expect(seen.data?.verification_status).toBe('rejected');
    expect(seen.data?.review_note).toMatch(/GitHub/);

    const notInReview = await admin.client.rpc('admin_review_engineer', {
      p_engineer_id: eng1.id,
      p_decision: 'approve',
      p_note: null,
    });
    expect(notInReview.error?.message).toMatch(/only profiles in review/);

    const edit = await eng1.client.rpc('save_engineer_profile', {
      ...goodProfile,
      p_headline: 'Backend engineer, Postgres and Go',
    });
    expect(edit.error).toBeNull();
    const resubmit = await eng1.client.rpc('submit_engineer_profile');
    expect(resubmit.error).toBeNull();
  });

  it('11. approval verifies the profile, locks it, and is recorded', async () => {
    const approve = await admin.client.rpc('admin_review_engineer', {
      p_engineer_id: eng1.id,
      p_decision: 'approve',
      p_note: 'Verified by call.',
    });
    expect(approve.error).toBeNull();
    expect(await statusOf(eng1.id)).toBe('verified');

    const edit = await eng1.client.rpc('save_engineer_profile', goodProfile);
    expect(edit.error?.message).toMatch(/cannot be edited/);

    const { data: records } = await service
      .from('verification_records')
      .select('result, reviewer_id')
      .eq('engineer_id', eng1.id)
      .order('at', { ascending: true });
    expect(records?.map((record) => record.result)).toEqual(['rejected', 'approved']);
    expect(records?.every((record) => record.reviewer_id === admin.id)).toBe(true);

    const { data: audit } = await service.from('audit_logs').select('action').eq('target', eng1.id);
    const actions = (audit ?? []).map((entry) => entry.action);
    expect(actions).toContain('engineer_profile_submitted');
    expect(actions).toContain('engineer_profile_rejected');
    expect(actions).toContain('engineer_profile_approved');
  });
});
