-- ============================================================
-- 0001_auth_schema.sql  (OnBench, slice 2a)
-- ============================================================
-- Creates profiles, consent_logs and audit_logs with row-level
-- security. Sign-up can only ever create 'client' or 'engineer'.
--
-- How to create the first admin:
--   1. Sign up normally (you start as 'client').
--   2. In the Supabase SQL editor run:
--        UPDATE public.profiles SET role = 'admin' WHERE email = '<your email>';
--      (The SQL editor has no logged-in user, so the role guard allows it.)
-- ============================================================

-- 1. Enum
CREATE TYPE public.user_role AS ENUM ('client', 'engineer', 'admin');

-- 2. Tables
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE,
  role public.user_role NOT NULL DEFAULT 'client',
  email text,
  email_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- NOTE: deleting a user who has consent logs will fail while user_id
-- uses the default NO ACTION. Decide on SET NULL or CASCADE later.
CREATE TABLE public.consent_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles,
  document text NOT NULL,
  version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  action text NOT NULL,
  target text,
  at timestamptz NOT NULL DEFAULT now()
);

-- 3. Sign-up: create the profile row
-- Reads raw_user_meta_data->>'role'. Only 'client' or 'engineer' are
-- accepted; anything else (including 'admin' or missing) becomes 'client'.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
DECLARE
  raw_role text;
  validated_role public.user_role;
BEGIN
  raw_role := coalesce(NEW.raw_user_meta_data->>'role', '');
  IF raw_role IN ('client', 'engineer') THEN
    validated_role := raw_role::public.user_role;
  ELSE
    validated_role := 'client'::public.user_role;
  END IF;

  INSERT INTO public.profiles (id, role, email, email_verified)
  VALUES (NEW.id, validated_role, NEW.email, (NEW.email_confirmed_at IS NOT NULL));

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 4. Keep email and email_verified in sync when Supabase confirms or
-- changes the email. Users cannot set these themselves.
CREATE OR REPLACE FUNCTION public.sync_profile_email()
RETURNS trigger AS $$
BEGIN
  UPDATE public.profiles
     SET email = NEW.email,
         email_verified = (NEW.email_confirmed_at IS NOT NULL)
   WHERE id = NEW.id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE TRIGGER on_auth_user_updated
  AFTER UPDATE OF email, email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_email();

-- 5. Admin check used by policies
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = auth.uid() AND role = 'admin'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = '';

-- 6. Role guard (defense in depth): a logged-in user can never change a
-- role. The SQL editor and service role (no auth.uid()) still can.
CREATE OR REPLACE FUNCTION public.prevent_role_change()
RETURNS trigger AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Cannot change the role column';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE OR REPLACE TRIGGER prevent_role_change_trigger
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_role_change();

-- 7. Audit rows can never be changed or deleted
CREATE OR REPLACE FUNCTION public.audit_logs_protect()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries cannot be modified';
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE OR REPLACE TRIGGER audit_logs_protect_trigger
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_protect();

-- ============================================================
-- Privileges (defense in depth, on top of RLS)
-- ============================================================
REVOKE ALL ON public.profiles FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;

REVOKE ALL ON public.consent_logs FROM anon, authenticated;
GRANT SELECT, INSERT ON public.consent_logs TO authenticated;

REVOKE ALL ON public.audit_logs FROM anon, authenticated;

-- ============================================================
-- Row-level security
-- ============================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- profiles: read own row. Protects each user's data from other users.
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid());

-- profiles: admins read all rows. Uses is_admin(), never auth.role().
CREATE POLICY "profiles_select_admin" ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- profiles: there is deliberately NO insert, update or delete policy
-- for users. With RLS on, that means those operations are denied.

-- consent_logs: insert only for yourself. Protects against forged consent.
CREATE POLICY "consent_logs_insert_own" ON public.consent_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- consent_logs: read only your own rows.
CREATE POLICY "consent_logs_select_own" ON public.consent_logs
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- consent_logs: no update or delete policy exists, so they are denied
-- (also revoked above). Consent records are immutable.

-- audit_logs: RLS is on with NO policies and all privileges revoked, so
-- anon and logged-in users can neither read nor write. Only the Supabase
-- service role (server side) bypasses RLS and can insert and read.