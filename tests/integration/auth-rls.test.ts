import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  cleanupUsers,
  createAnonClient,
  createServiceClient,
  createTestUser,
  hasIntegrationEnv,
  type TestUser,
} from './helpers';

describe.skipIf(!hasIntegrationEnv)('Auth & RLS integration tests', () => {
  const runId = `run${Date.now()}`;
  const createdUserIds: string[] = [];

  let serviceClient: SupabaseClient;
  let anonClient: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let adminUser: TestUser;

  beforeAll(async () => {
    serviceClient = createServiceClient();
    anonClient = createAnonClient();

    userA = await createTestUser(serviceClient, runId, 'a');
    createdUserIds.push(userA.id);

    userB = await createTestUser(serviceClient, runId, 'b');
    createdUserIds.push(userB.id);

    adminUser = await createTestUser(serviceClient, runId, 'admin');
    createdUserIds.push(adminUser.id);

    const { error: promoteError } = await serviceClient
      .from('profiles')
      .update({ role: 'admin' })
      .eq('id', adminUser.id);

    if (promoteError) {
      throw new Error(`Failed to promote admin user: ${promoteError.message}`);
    }
  });

  afterAll(async () => {
    await cleanupUsers(serviceClient, createdUserIds);
  });

  it('1. sign-up cannot produce an admin', async () => {
    // Public signUp rejects @onbench-test.invalid with email_address_invalid.
    // Using auth.admin.createUser still exercises the database trigger because
    // it reads raw_user_meta_data on any insert into auth.users.
    const cases: Array<{
      label: string;
      roleOption?: string;
      expectedRole: 'client' | 'engineer';
    }> = [
      { label: 'signup-admin', roleOption: 'admin', expectedRole: 'client' },
      {
        label: 'signup-garbage',
        roleOption: 'garbage',
        expectedRole: 'client',
      },
      { label: 'signup-missing', expectedRole: 'client' },
      { label: 'signup-client', roleOption: 'client', expectedRole: 'client' },
      {
        label: 'signup-engineer',
        roleOption: 'engineer',
        expectedRole: 'engineer',
      },
    ];

    const created: Array<{
      userId: string;
      expectedRole: 'client' | 'engineer';
    }> = [];

    for (const c of cases) {
      const email = `${runId}-${c.label}@onbench-test.invalid`;
      const password = `Test!${randomBytes(16).toString('hex')}`;

      const { data, error } = await serviceClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        ...(c.roleOption !== undefined ? { user_metadata: { role: c.roleOption } } : {}),
      });

      if (data.user) {
        createdUserIds.push(data.user.id);
      }

      expect(error).toBeNull();
      expect(data.user).not.toBeNull();

      created.push({
        userId: data.user!.id,
        expectedRole: c.expectedRole,
      });
    }

    for (const item of created) {
      const { data: profile, error: profileError } = await serviceClient
        .from('profiles')
        .select('id, role')
        .eq('id', item.userId)
        .single();

      expect(profileError).toBeNull();
      expect(profile).not.toBeNull();
      expect(profile?.role).toBe(item.expectedRole);
    }
  });

  it('2. user A cannot read user B profile and selecting all returns only A', async () => {
    const { data: bData, error: bError } = await userA.client
      .from('profiles')
      .select('*')
      .eq('id', userB.id);

    expect(bError).toBeNull();
    expect(bData).toEqual([]);

    const { data: allData, error: allError } = await userA.client.from('profiles').select('*');

    expect(allError).toBeNull();
    expect(allData).toHaveLength(1);
    expect(allData?.[0].id).toBe(userA.id);
  });

  it('3. user A cannot change their own role or email_verified', async () => {
    const { error: updateError } = await userA.client
      .from('profiles')
      .update({ role: 'admin', email_verified: false })
      .eq('id', userA.id);

    expect(updateError).not.toBeNull();

    const { data: profile, error: readError } = await serviceClient
      .from('profiles')
      .select('role, email_verified')
      .eq('id', userA.id)
      .single();

    expect(readError).toBeNull();
    expect(profile?.role).toBe('client');
    expect(profile?.email_verified).toBe(true);
  });

  it('4. user A cannot insert or delete rows in profiles', async () => {
    const fakeId = '00000000-0000-4000-8000-000000000001';
    const { error: insertError } = await userA.client
      .from('profiles')
      .insert({ id: fakeId, role: 'client', email: 'fake@onbench-test.invalid' });

    expect(insertError).not.toBeNull();

    const { error: deleteError } = await userA.client.from('profiles').delete().eq('id', userA.id);

    expect(deleteError).not.toBeNull();

    const { data: aProfile } = await serviceClient
      .from('profiles')
      .select('id')
      .eq('id', userA.id)
      .single();

    expect(aProfile?.id).toBe(userA.id);
  });

  it('5. admin can read all test profiles', async () => {
    const { data, error } = await adminUser.client
      .from('profiles')
      .select('id')
      .in('id', [userA.id, userB.id, adminUser.id]);

    expect(error).toBeNull();
    const ids = (data ?? []).map((row) => row.id);
    expect(ids).toContain(userA.id);
    expect(ids).toContain(userB.id);
    expect(ids).toContain(adminUser.id);
  });

  it('6. consent_logs: own insert/read allowed; cross-user and update/delete denied', async () => {
    const { data: insertedA, error: insertAError } = await userA.client
      .from('consent_logs')
      .insert({ user_id: userA.id, document: 'terms', version: 'v1' })
      .select('*')
      .single();

    expect(insertAError).toBeNull();
    expect(insertedA?.user_id).toBe(userA.id);

    const { data: readA, error: readAError } = await userA.client
      .from('consent_logs')
      .select('*')
      .eq('id', insertedA!.id);

    expect(readAError).toBeNull();
    expect(readA).toHaveLength(1);

    const { error: insertForBError } = await userA.client
      .from('consent_logs')
      .insert({ user_id: userB.id, document: 'terms', version: 'v1' });

    expect(insertForBError).not.toBeNull();

    const { data: insertedB, error: insertBError } = await userB.client
      .from('consent_logs')
      .insert({ user_id: userB.id, document: 'privacy', version: 'v1' })
      .select('id')
      .single();

    expect(insertBError).toBeNull();

    const { data: readBByA, error: readBByAError } = await userA.client
      .from('consent_logs')
      .select('*')
      .eq('id', insertedB!.id);

    expect(readBByAError).toBeNull();
    expect(readBByA).toEqual([]);

    const { error: updateAError } = await userA.client
      .from('consent_logs')
      .update({ version: 'v2' })
      .eq('id', insertedA!.id);

    expect(updateAError).not.toBeNull();

    const { error: deleteAError } = await userA.client
      .from('consent_logs')
      .delete()
      .eq('id', insertedA!.id);

    expect(deleteAError).not.toBeNull();

    const { data: verifiedA, error: verifyError } = await serviceClient
      .from('consent_logs')
      .select('version')
      .eq('id', insertedA!.id)
      .single();

    expect(verifyError).toBeNull();
    expect(verifiedA?.version).toBe('v1');
  });

  it('7. audit_logs: anon and user denied; service can insert/read; nobody can update or delete', async () => {
    const { error: anonReadError } = await anonClient.from('audit_logs').select('*');
    expect(anonReadError).not.toBeNull();

    const { error: anonInsertError } = await anonClient
      .from('audit_logs')
      .insert({ action: `${runId}-anon`, target: 'none' });
    expect(anonInsertError).not.toBeNull();

    const { error: userReadError } = await userA.client.from('audit_logs').select('*');
    expect(userReadError).not.toBeNull();

    const { error: userInsertError } = await userA.client
      .from('audit_logs')
      .insert({ action: `${runId}-userA`, target: 'none' });
    expect(userInsertError).not.toBeNull();

    const marker = `${runId}-audit-marker`;
    const { data: inserted, error: serviceInsertError } = await serviceClient
      .from('audit_logs')
      .insert({ actor_id: userA.id, action: marker, target: 'test' })
      .select('*')
      .single();

    expect(serviceInsertError).toBeNull();
    expect(inserted?.action).toBe(marker);

    const { data: readBack, error: serviceReadError } = await serviceClient
      .from('audit_logs')
      .select('*')
      .eq('id', inserted!.id)
      .single();

    expect(serviceReadError).toBeNull();
    expect(readBack?.action).toBe(marker);

    const { error: serviceUpdateError } = await serviceClient
      .from('audit_logs')
      .update({ action: 'tampered' })
      .eq('id', inserted!.id);

    expect(serviceUpdateError?.message).toContain('Audit log entries cannot be modified');

    const { error: serviceDeleteError } = await serviceClient
      .from('audit_logs')
      .delete()
      .eq('id', inserted!.id);

    expect(serviceDeleteError?.message).toContain('Audit log entries cannot be modified');
  });

  it('8. logged-out anon client cannot read profiles or consent_logs', async () => {
    const { error: profilesError } = await anonClient.from('profiles').select('*');
    expect(profilesError).not.toBeNull();

    const { error: consentError } = await anonClient.from('consent_logs').select('*');
    expect(consentError).not.toBeNull();
  });

  it('9. positive control: user A can read their own profile', async () => {
    const { data, error } = await userA.client
      .from('profiles')
      .select('id, role')
      .eq('id', userA.id)
      .single();

    expect(error).toBeNull();
    expect(data?.id).toBe(userA.id);
    expect(data?.role).toBe('client');
  });
});
