-- ============================================================
-- 20261222000000_sessions_payouts.sql  (OnBench, slice 7)
-- ============================================================
-- Session handling: meeting_url, completion, auto-confirm,
-- and payout holdback timers.
-- ============================================================

CREATE TYPE public.payout_status AS ENUM ('pending', 'released');

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS meeting_url text,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

ALTER TABLE public.bookings
  DROP CONSTRAINT IF EXISTS bookings_meeting_url_len;
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_meeting_url_len
  CHECK (meeting_url IS NULL OR char_length(meeting_url) <= 500);

CREATE TABLE public.payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings (id) ON DELETE CASCADE,
  engineer_id uuid NOT NULL REFERENCES public.engineer_profiles (user_id) ON DELETE CASCADE,
  amount_inr integer NOT NULL CHECK (amount_inr >= 0),
  status public.payout_status NOT NULL DEFAULT 'pending',
  release_at timestamptz NOT NULL,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payouts_engineer_idx ON public.payouts (engineer_id, status);
CREATE INDEX payouts_release_idx ON public.payouts (status, release_at);

REVOKE ALL ON public.payouts FROM anon, authenticated;
ALTER TABLE public.payouts ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- Update bookings_guard() trigger for completed/confirmed/released
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bookings_guard()
RETURNS trigger AS $$
BEGIN
  IF NEW.client_id <> OLD.client_id
     OR NEW.engineer_id <> OLD.engineer_id
     OR NEW.start_at <> OLD.start_at
     OR NEW.end_at <> OLD.end_at
     OR NEW.duration_minutes <> OLD.duration_minutes
     OR NEW.rate_snapshot_inr <> OLD.rate_snapshot_inr
     OR NEW.amount_inr <> OLD.amount_inr
     OR NEW.platform_fee_inr <> OLD.platform_fee_inr THEN
    RAISE EXCEPTION 'booking details cannot be changed';
  END IF;

  IF NEW.state <> OLD.state AND NOT (
       (OLD.state = 'requested'
         AND NEW.state IN ('accepted', 'declined', 'expired', 'cancelled'))
    OR (OLD.state = 'accepted'
         AND NEW.state IN ('paid', 'expired', 'cancelled'))
    OR (OLD.state = 'paid'
         AND NEW.state IN ('cancelled', 'completed'))
    OR (OLD.state = 'completed'
         AND NEW.state = 'confirmed')
    OR (OLD.state = 'confirmed'
         AND NEW.state = 'released')
  ) THEN
    RAISE EXCEPTION 'a booking cannot change from % to %', OLD.state, NEW.state;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- ------------------------------------------------------------
-- Engineer: set or update meeting_url on accepted/paid booking
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_meeting_url(
  p_booking_id uuid,
  p_meeting_url text
) RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_url text := nullif(btrim(coalesce(p_meeting_url, '')), '');
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF v_url IS NULL OR char_length(v_url) > 500 OR v_url !~ '^https?://' THEN
    RAISE EXCEPTION 'a valid http(s) meeting URL is required';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.engineer_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state NOT IN ('accepted', 'paid') THEN
    RAISE EXCEPTION 'meeting link can only be set on accepted or paid bookings (status is %)', b.state;
  END IF;

  UPDATE public.bookings
     SET meeting_url = v_url
   WHERE id = b.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: confirm completed session and start 24h holdback
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_session(p_booking_id uuid)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  c_holdback_hours constant integer := 24;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.client_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state <> 'completed' THEN
    RAISE EXCEPTION 'only completed bookings can be confirmed (status is %)', b.state;
  END IF;

  UPDATE public.bookings
     SET state = 'confirmed',
         confirmed_at = now()
   WHERE id = b.id;

  INSERT INTO public.payouts (
    booking_id, engineer_id, amount_inr, status, release_at
  ) VALUES (
    b.id,
    b.engineer_id,
    b.amount_inr - b.platform_fee_inr,
    'pending',
    now() + make_interval(hours => c_holdback_hours)
  )
  ON CONFLICT (booking_id) DO NOTHING;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- System: sweep completion, auto-confirm, and payout release
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_session_timers()
RETURNS integer AS $$
DECLARE
  n_completed integer := 0;
  n_confirmed integer := 0;
  n_released integer := 0;
  c_confirm_hours constant integer := 24;
  c_holdback_hours constant integer := 24;
BEGIN
  -- 1. Paid -> Completed after session end
  UPDATE public.bookings
     SET state = 'completed',
         completed_at = now()
   WHERE state = 'paid' AND end_at <= now();
  GET DIAGNOSTICS n_completed = ROW_COUNT;

  -- 2. Completed -> Confirmed after 24h confirmation window
  WITH auto_confirmed AS (
    UPDATE public.bookings
       SET state = 'confirmed',
           confirmed_at = now()
     WHERE state = 'completed'
       AND completed_at + make_interval(hours => c_confirm_hours) <= now()
    RETURNING id, engineer_id, amount_inr, platform_fee_inr
  )
  INSERT INTO public.payouts (
    booking_id, engineer_id, amount_inr, status, release_at
  )
  SELECT ac.id,
         ac.engineer_id,
         ac.amount_inr - ac.platform_fee_inr,
         'pending',
         now() + make_interval(hours => c_holdback_hours)
    FROM auto_confirmed ac
  ON CONFLICT (booking_id) DO NOTHING;
  GET DIAGNOSTICS n_confirmed = ROW_COUNT;

  -- 3. Confirmed -> Released after 24h holdback
  WITH due_payouts AS (
    UPDATE public.payouts
       SET status = 'released',
           released_at = now(),
           updated_at = now()
     WHERE status = 'pending' AND release_at <= now()
    RETURNING booking_id
  )
  UPDATE public.bookings b
     SET state = 'released'
    FROM due_payouts dp
   WHERE b.id = dp.booking_id AND b.state = 'confirmed';
  GET DIAGNOSTICS n_released = ROW_COUNT;

  RETURN n_completed + n_confirmed + n_released;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.sweep_session_timers() FROM PUBLIC, anon, authenticated;
