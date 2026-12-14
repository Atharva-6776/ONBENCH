'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { createClient } from '../../lib/supabase/browser';

export default function LoginForm({ profileError }: { profileError: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // A user with no profile row cannot use the app. Sign them out here in the
  // browser so the session cookies are really cleared.
  useEffect(() => {
    if (profileError) {
      void createClient().auth.signOut();
    }
  }, [profileError]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signInError) {
        setError(signInError.message);
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Log in failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main>
      <h1>Log in to OnBench</h1>
      {profileError ? (
        <p role="alert">
          Your account has no profile. You have been signed out. Please contact support.
        </p>
      ) : null}
      <form onSubmit={handleSubmit}>
        <p>
          <label>
            Email{' '}
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
        </p>
        <p>
          <label>
            Password{' '}
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
        </p>
        <button type="submit" disabled={loading}>
          {loading ? 'Logging in...' : 'Log in'}
        </button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      <p>
        New here? <Link href="/signup">Create an account</Link>
      </p>
    </main>
  );
}
