import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const hasIntegrationEnv = Boolean(supabaseUrl && supabaseAnonKey && supabaseServiceKey);

if (!hasIntegrationEnv) {
  console.warn(
    'Skipping DB integration tests: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY must all be set.'
  );
}

export function createServiceClient(): SupabaseClient {
  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error('Missing Supabase URL or service role key');
  }
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createAnonClient(): SupabaseClient {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Missing Supabase URL or anon key');
  }
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export interface TestUser {
  id: string;
  email: string;
  client: SupabaseClient;
}

export async function createTestUser(
  serviceClient: SupabaseClient,
  runId: string,
  label: string,
  role?: 'client' | 'engineer'
): Promise<TestUser> {
  const email = `${runId}-${label}@onbench-test.invalid`;
  const password = `Test!${randomBytes(16).toString('hex')}`;

  const { data: created, error: createError } = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: role ? { role } : undefined,
  });

  if (createError || !created.user) {
    throw new Error(
      `Failed to create test user ${label}: ${createError?.message ?? 'unknown error'}`
    );
  }

  const client = createAnonClient();
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password,
  });

  if (signInError) {
    throw new Error(`Failed to sign in test user ${label}: ${signInError.message}`);
  }

  return {
    id: created.user.id,
    email,
    client,
  };
}

export async function cleanupUsers(
  serviceClient: SupabaseClient,
  userIds: string[]
): Promise<void> {
  if (userIds.length === 0) return;

  await serviceClient.from('consent_logs').delete().in('user_id', userIds);

  for (const userId of userIds) {
    await serviceClient.auth.admin.deleteUser(userId);
  }
}
