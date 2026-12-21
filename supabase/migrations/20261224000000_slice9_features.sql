-- ============================================================
-- 20261224000000_slice9_features.sql  (OnBench, slice 9)
-- ============================================================
-- 1. Prepaid hour packs
-- 2. "Available now" sessions
-- 3. AI session notes (with consent)
-- 4. Team bookings
-- ============================================================

-- 1. Prepaid hour packs
CREATE TABLE public.hour_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  total_minutes integer NOT NULL CHECK (total_minutes > 0),
  remaining_minutes integer NOT NULL CHECK (remaining_minutes >= 0 AND remaining_minutes <= total_minutes),
  amount_inr integer NOT NULL CHECK (amount_inr >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON public.hour_packs FROM anon, authenticated;
ALTER TABLE public.hour_packs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.purchase_hour_pack(
  p_total_minutes integer,
  p_amount_inr integer
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  new_id uuid;
BEGIN
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr WHERE pr.id = uid AND pr.role = 'client'
  ) THEN
    RAISE EXCEPTION 'only clients can purchase hour packs' USING ERRCODE = '42501';
  END IF;

  IF p_total_minutes IS NULL OR p_total_minutes <= 0 OR p_total_minutes % 30 <> 0 THEN
    RAISE EXCEPTION 'hour pack minutes must be a positive multiple of 30';
  END IF;

  INSERT INTO public.hour_packs (
    client_id, total_minutes, remaining_minutes, amount_inr, expires_at
  ) VALUES (
    uid, p_total_minutes, p_total_minutes, p_amount_inr, now() + interval '180 days'
  ) RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- 2. "Available now" sessions
ALTER TABLE public.engineer_profiles
  ADD COLUMN IF NOT EXISTS available_now boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS available_now_until timestamptz;

CREATE OR REPLACE FUNCTION public.set_available_now(
  p_available boolean,
  p_minutes integer DEFAULT 60
) RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.engineer_profiles ep
     WHERE ep.user_id = uid AND ep.verification_status = 'verified'
  ) THEN
    RAISE EXCEPTION 'only verified engineers can set available now' USING ERRCODE = '42501';
  END IF;

  UPDATE public.engineer_profiles
     SET available_now = p_available,
         available_now_until = CASE
           WHEN p_available THEN now() + make_interval(mins => greatest(30, least(p_minutes, 240)))
           ELSE NULL
         END
   WHERE user_id = uid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- 3. AI session notes (with consent)
CREATE TABLE public.session_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings (id) ON DELETE CASCADE,
  summary text NOT NULL CHECK (char_length(summary) <= 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON public.session_notes FROM anon, authenticated;
ALTER TABLE public.session_notes ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.save_session_note(
  p_booking_id uuid,
  p_summary text
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id
     AND (k.client_id = uid OR k.engineer_id = uid);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.consent_logs c
     WHERE c.user_id = uid AND c.document = 'ai_session_notes'
  ) THEN
    RAISE EXCEPTION 'consent for ai_session_notes is required';
  END IF;

  INSERT INTO public.session_notes (booking_id, summary)
  VALUES (b.id, left(btrim(p_summary), 5000))
  ON CONFLICT (booking_id) DO UPDATE SET summary = EXCLUDED.summary
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- 4. Team bookings
CREATE TABLE public.team_booking_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings (id) ON DELETE CASCADE,
  member_email text NOT NULL CHECK (char_length(member_email) <= 320),
  added_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, member_email)
);

REVOKE ALL ON public.team_booking_members FROM anon, authenticated;
ALTER TABLE public.team_booking_members ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.add_team_member(
  p_booking_id uuid,
  p_member_email text
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_email text := lower(nullif(btrim(coalesce(p_member_email, '')), ''));
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF v_email IS NULL OR position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'a valid email is required';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.client_id = uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  INSERT INTO public.team_booking_members (booking_id, member_email, added_by)
  VALUES (b.id, v_email, uid)
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';
