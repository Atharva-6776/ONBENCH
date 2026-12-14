'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { createClient } from '../../lib/supabase/browser';

type SignupRole = 'client' | 'engineer';

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<SignupRole>('client');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      // The role goes in options.data, which the database trigger reads as
      // raw_user_meta_data. The database ignores anything except
      // 'client' or 'engineer'.
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { role } },
      });

      if (signUpError) {
        setError(signUpError.message);
        return;
      }

      if (data.session) {
        router.push('/dashboard');
        router.refresh();
      } else {
        setNotice('Check your email to confirm your account, then log in.');
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sign-up failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main>
      <h1>Create your OnBench account</h1>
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
              minLength={8}
              required
            />
          </label>
        </p>
        <p>
          <label>
            I am a{' '}
            <select
              value={role}
              onChange={(event) =>
                setRole(event.target.value === 'engineer' ? 'engineer' : 'client')
              }
            >
              <option value="client">client</option>
              <option value="engineer">engineer</option>
            </select>
          </label>
        </p>
        <button type="submit" disabled={loading}>
          {loading ? 'Creating account...' : 'Sign up'}
        </button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
      <p>
        Already have an account? <Link href="/login">Log in</Link>
      </p>
    </main>
  );
}
