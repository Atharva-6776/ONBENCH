-- ============================================================
-- 20261217000000_bookings.sql  (OnBench, slice 5)
-- ============================================================
-- Booking requests and the booking state machine (no payment yet).
--
-- Flow: a client requests part of an engineer's free time; the engineer
-- accepts or declines; either side may cancel an accepted booking.
--
-- Design:
--   * Nobody can read or write the bookings table directly. Every action
--     goes through the functions below, which check the caller's role,
--     the booking's state and the engineer's free time.
--   * Only ACCEPTED bookings take time away from an engineer. Requests do
--     not block anything, but accepting one automatically declines any
--     other request that overlaps it.
--   * The database refuses overlapping accepted bookings (constraint) and
--     illegal state changes (trigger), even if the functions were bypassed.
--   * Free time is the engineer's slots, merged, minus accepted bookings.
--   * Engineers never see a client's email. Clients never see an
--     engineer's contact links.
--   * Never edit an applied migration. Change the schema in a new file.
--
-- The numbers below mirror src/config/rules.ts and src/domain/booking.ts:
--   fee 15 percent, response window 24 hours, minimum lead time 2 hours,
--   at most 5 open requests per client, lengths 30/60/90/120 minutes or 480.
-- ============================================================

CREATE TYPE public.booking_state AS ENUM
  ('requested', 'accepted', 'declined', 'expired', 'cancelled');

CREATE TABLE public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  engineer_id uuid NOT NULL REFERENCES public.engineer_profiles (user_id) ON DELETE CASCADE,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL,
  rate_snapshot_inr integer NOT NULL,
  amount_inr integer NOT NULL,
  platform_fee_inr integer NOT NULL,
  state public.booking_state NOT NULL DEFAULT 'requested',
  state_reason text,
  client_notes text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookings_order CHECK (end_at > start_at),
  CONSTRAINT bookings_half_hours CHECK (
    floor(extract(epoch FROM start_at))::bigint % 1800 = 0
    AND floor(extract(epoch FROM end_at))::bigint % 1800 = 0
  ),
  CONSTRAINT bookings_duration CHECK (
    duration_minutes IN (30, 60, 90, 120, 480)
    AND duration_minutes = (extract(epoch FROM (end_at - start_at)) / 60)::integer
  ),
  CONSTRAINT bookings_amounts CHECK (
    rate_snapshot_inr > 0 AND amount_inr >= 0
    AND platform_fee_inr >= 0 AND platform_fee_inr <= amount_inr
  ),
  CONSTRAINT bookings_note_len CHECK (client_notes IS NULL OR char_length(client_notes) <= 500),
  CONSTRAINT bookings_reason_len CHECK (state_reason IS NULL OR char_length(state_reason) <= 400),
  CONSTRAINT bookings_no_overlap_accepted EXCLUDE USING gist (
    engineer_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  ) WHERE (state = 'accepted')
);

CREATE INDEX bookings_engineer_idx ON public.bookings (engineer_id, state);
CREATE INDEX bookings_client_idx ON public.bookings (client_id, state);

-- No privileges and no policies: the table is reachable only through the
-- functions below (and the service role).
REVOKE ALL ON public.bookings FROM anon, authenticated;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- Defense in depth: legal state changes only, and frozen details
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
    OR (OLD.state = 'accepted' AND NEW.state = 'cancelled')
  ) THEN
    RAISE EXCEPTION 'a booking cannot change from % to %', OLD.state, NEW.state;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE TRIGGER bookings_guard_trigger
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_guard();

-- ------------------------------------------------------------
-- Internal helper: an engineer's free windows
-- (slots, merged, minus accepted bookings). Not callable by users.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.free_windows(p_engineer_id uuid)
RETURNS TABLE (win_start timestamptz, win_end timestamptz) AS $$
  WITH s AS (
    SELECT range_agg(tstzrange(a.start_at, a.end_at)) AS r
      FROM public.availability_slots a
     WHERE a.engineer_id = p_engineer_id AND a.start_at > now()
  ), b AS (
    SELECT range_agg(tstzrange(k.start_at, k.end_at)) AS r
      FROM public.bookings k
     WHERE k.engineer_id = p_engineer_id
       AND k.state = 'accepted'
       AND k.end_at > now()
  )
  SELECT lower(x.r), upper(x.r)
    FROM (
      SELECT unnest(
        coalesce(s.r, '{}'::tstzmultirange) - coalesce(b.r, '{}'::tstzmultirange)
      ) AS r
      FROM s, b
    ) x
   ORDER BY 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.free_windows(uuid) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Client: request a booking inside an engineer's free time
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_booking(
  p_engineer_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_note text DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  v_rate integer;
  v_minutes integer;
  v_amount integer;
  v_fee integer;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  new_id uuid;
  c_fee_percent constant integer := 15;
  c_response_hours constant integer := 24;
  c_min_lead_hours constant integer := 2;
  c_max_open constant integer := 5;
BEGIN
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr WHERE pr.id = uid AND pr.role = 'client'
  ) THEN
    RAISE EXCEPTION 'only clients can request bookings' USING ERRCODE = '42501';
  END IF;

  IF p_start IS NULL OR p_end IS NULL THEN
    RAISE EXCEPTION 'a start and an end time are required';
  END IF;
  IF p_end <= p_start THEN
    RAISE EXCEPTION 'the end time must be after the start time';
  END IF;
  IF floor(extract(epoch FROM p_start))::bigint % 1800 <> 0
     OR floor(extract(epoch FROM p_end))::bigint % 1800 <> 0 THEN
    RAISE EXCEPTION 'times must be on the hour or half hour';
  END IF;

  v_minutes := (extract(epoch FROM (p_end - p_start)) / 60)::integer;
  IF v_minutes NOT IN (30, 60, 90, 120, 480) THEN
    RAISE EXCEPTION 'a session must be 30, 60, 90 or 120 minutes, or a full day (8 hours)';
  END IF;
  IF p_start < now() + make_interval(hours => c_min_lead_hours) THEN
    RAISE EXCEPTION 'a booking must start at least 2 hours from now';
  END IF;
  IF p_start > now() + interval '60 days' THEN
    RAISE EXCEPTION 'bookings can be at most 60 days ahead';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'the note must be 500 characters or fewer';
  END IF;

  SELECT ep.hourly_rate_inr INTO v_rate
    FROM public.engineer_profiles ep
   WHERE ep.user_id = p_engineer_id AND ep.verification_status = 'verified';
  IF NOT FOUND OR v_rate IS NULL THEN
    RAISE EXCEPTION 'that engineer is not available';
  END IF;

  IF (SELECT count(*) FROM public.bookings b
       WHERE b.client_id = uid AND b.state = 'requested' AND b.expires_at > now()
     ) >= c_max_open THEN
    RAISE EXCEPTION 'you have too many open requests; wait for answers or cancel some';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.free_windows(p_engineer_id) w
     WHERE w.win_start <= p_start AND w.win_end >= p_end
  ) THEN
    RAISE EXCEPTION 'that time is not available';
  END IF;

  v_amount := round((v_rate * v_minutes)::numeric / 60)::integer;
  v_fee := round((v_amount * c_fee_percent)::numeric / 100)::integer;

  INSERT INTO public.bookings (
    client_id, engineer_id, start_at, end_at, duration_minutes,
    rate_snapshot_inr, amount_inr, platform_fee_inr, client_notes, expires_at
  ) VALUES (
    uid, p_engineer_id, p_start, p_end, v_minutes,
    v_rate, v_amount, v_fee, v_note,
    least(now() + make_interval(hours => c_response_hours), p_start - interval '1 hour')
  ) RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Engineer: accept a request (declines overlapping requests)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_booking(p_booking_id uuid)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.engineer_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;
  IF b.state <> 'requested' THEN
    RAISE EXCEPTION 'only requested bookings can be accepted (status is %)', b.state;
  END IF;
  IF b.expires_at <= now() THEN
    RAISE EXCEPTION 'this request has expired';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.engineer_profiles ep
     WHERE ep.user_id = uid AND ep.verification_status = 'verified'
  ) THEN
    RAISE EXCEPTION 'only verified engineers can accept bookings' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.free_windows(uid) w
     WHERE w.win_start <= b.start_at AND w.win_end >= b.end_at
  ) THEN
    RAISE EXCEPTION 'that time is no longer available';
  END IF;

  UPDATE public.bookings
     SET state = 'accepted', responded_at = now()
   WHERE id = b.id;

  UPDATE public.bookings o
     SET state = 'declined',
         state_reason = 'that time was given to another booking',
         responded_at = now()
   WHERE o.engineer_id = uid
     AND o.id <> b.id
     AND o.state = 'requested'
     AND tstzrange(o.start_at, o.end_at) && tstzrange(b.start_at, b.end_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Engineer: decline a request
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decline_booking(p_booking_id uuid, p_reason text DEFAULT NULL)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.engineer_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;
  IF b.state <> 'requested' THEN
    RAISE EXCEPTION 'only requested bookings can be declined (status is %)', b.state;
  END IF;

  UPDATE public.bookings
     SET state = 'declined',
         state_reason = coalesce(v_reason, 'declined by the engineer'),
         responded_at = now()
   WHERE id = b.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client or engineer: cancel before the session starts
--   client:   a requested or an accepted booking
--   engineer: an accepted booking (requests are declined, not cancelled)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id uuid, p_reason text DEFAULT NULL)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND (k.client_id = uid OR k.engineer_id = uid)
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state = 'requested' THEN
    IF uid <> b.client_id THEN
      RAISE EXCEPTION 'engineers decline requests instead of cancelling them';
    END IF;
  ELSIF b.state <> 'accepted' THEN
    RAISE EXCEPTION 'only requested or accepted bookings can be cancelled (status is %)', b.state;
  END IF;
  IF b.start_at <= now() THEN
    RAISE EXCEPTION 'this session has already started';
  END IF;

  UPDATE public.bookings
     SET state = 'cancelled',
         state_reason = (CASE WHEN uid = b.client_id
                              THEN 'cancelled by the client'
                              ELSE 'cancelled by the engineer' END)
                        || coalesce(': ' || v_reason, ''),
         responded_at = coalesce(responded_at, now())
   WHERE id = b.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Both sides: my bookings. Engineers see a short client reference,
-- never an email. Clients see the engineer's public headline only.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_bookings()
RETURNS TABLE (
  booking_id uuid,
  my_role text,
  engineer_id uuid,
  headline text,
  client_ref text,
  start_at timestamptz,
  end_at timestamptz,
  duration_minutes integer,
  amount_inr integer,
  engineer_payout_inr integer,
  state public.booking_state,
  state_reason text,
  client_notes text,
  expires_at timestamptz,
  requested_at timestamptz
) AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT k.id,
           CASE WHEN k.client_id = uid THEN 'client' ELSE 'engineer' END,
           k.engineer_id,
           ep.headline,
           substr(k.client_id::text, 1, 8),
           k.start_at,
           k.end_at,
           k.duration_minutes,
           k.amount_inr,
           k.amount_inr - k.platform_fee_inr,
           k.state,
           k.state_reason,
           k.client_notes,
           k.expires_at,
           k.requested_at
      FROM public.bookings k
      JOIN public.engineer_profiles ep ON ep.user_id = k.engineer_id
     WHERE k.client_id = uid OR k.engineer_id = uid
     ORDER BY k.start_at DESC
     LIMIT 200;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Service role only: mark requests nobody answered in time as expired.
-- A scheduler calls this in a later slice.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_expired_bookings()
RETURNS integer AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.bookings
     SET state = 'expired', state_reason = 'no response in time'
   WHERE state = 'requested' AND expires_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Search and slot listing now use free time, so accepted bookings
-- take time away from what clients see.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.search_engineers(
  p_skill text DEFAULT NULL,
  p_max_rate integer DEFAULT NULL,
  p_within_days integer DEFAULT 14
) RETURNS TABLE (
  engineer_id uuid,
  headline text,
  bio text,
  skills text[],
  years_experience integer,
  hourly_rate_inr integer,
  next_available timestamptz,
  open_slots integer
) AS $$
DECLARE
  v_days integer := least(greatest(coalesce(p_within_days, 14), 1), 60);
  v_skill text := nullif(lower(btrim(coalesce(p_skill, ''))), '');
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr
     WHERE pr.id = auth.uid() AND pr.role IN ('client', 'admin')
  ) THEN
    RAISE EXCEPTION 'only clients can search engineers' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT ep.user_id, ep.headline, ep.bio, ep.skills, ep.years_experience,
           ep.hourly_rate_inr, min(w.win_start), count(*)::integer
      FROM public.engineer_profiles ep
     CROSS JOIN LATERAL public.free_windows(ep.user_id) w
     WHERE ep.verification_status = 'verified'
       AND w.win_start < now() + make_interval(days => v_days)
       AND (v_skill IS NULL OR v_skill = ANY (ep.skills))
       AND (p_max_rate IS NULL OR ep.hourly_rate_inr <= p_max_rate)
     GROUP BY ep.user_id, ep.headline, ep.bio, ep.skills, ep.years_experience,
              ep.hourly_rate_inr
     ORDER BY min(w.win_start) ASC, ep.hourly_rate_inr ASC
     LIMIT 50;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

DROP FUNCTION public.list_open_slots(uuid);

CREATE FUNCTION public.list_open_slots(p_engineer_id uuid)
RETURNS TABLE (
  start_at timestamptz,
  end_at timestamptz
) AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr
     WHERE pr.id = auth.uid() AND pr.role IN ('client', 'admin')
  ) THEN
    RAISE EXCEPTION 'only clients can view availability' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT w.win_start, w.win_end
      FROM public.free_windows(p_engineer_id) w
      JOIN public.engineer_profiles ep
        ON ep.user_id = p_engineer_id AND ep.verification_status = 'verified'
     WHERE w.win_start < now() + interval '60 days'
     ORDER BY w.win_start ASC
     LIMIT 200;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Function privileges
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.request_booking(uuid, timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_booking(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decline_booking(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_booking(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_bookings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sweep_expired_bookings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_engineers(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_open_slots(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.request_booking(uuid, timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_booking(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_booking(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_bookings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_engineers(text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_open_slots(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_expired_bookings() TO service_role;
