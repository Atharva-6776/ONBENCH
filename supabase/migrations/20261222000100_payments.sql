-- ============================================================
-- 20261222000100_payments.sql  (OnBench, slice 6, part 2)
-- ============================================================
-- Payments with a FAKE provider. No real money moves.
--
-- Flow: the engineer accepts a request (the client now has until
-- payment_due_at to pay); the client starts a payment and confirms it;
-- the booking becomes 'paid' and the money is recorded as held.
--
-- Design:
--   * Nobody has table access to payments or settings. Every action is a
--     database function that checks the caller and the current state.
--   * The browser never supplies a payment reference or an amount. The
--     database creates the reference and reads the amount from the booking.
--   * No service role key is needed by the app. The fake confirmation is a
--     function a client may call ONLY while the setting payments_mode is
--     'fake'. The setting defaults to 'live', so a forgotten switch fails
--     safe. A real provider later gets its own confirmation path, and the
--     fake function is then removed.
--   * One pending and at most one succeeded payment per booking
--     (unique indexes), so a booking cannot be charged twice.
--   * A refund is only marked done in the fake mode, because nothing real
--     moves. A real refund flow comes with the real provider.
--   * Never edit an applied migration. Change the schema in a new file.
--
-- The numbers below mirror src/config/rules.ts and src/domain/payment.ts:
--   payment window 24 hours, payment deadline at least 30 minutes before
--   the session, client free cancellation more than 24 hours before it.
-- ============================================================

-- ------------------------------------------------------------
-- Settings (no access for any user)
-- ------------------------------------------------------------
CREATE TABLE public.app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_settings_payments_mode
    CHECK (key <> 'payments_mode' OR value IN ('fake', 'live'))
);

INSERT INTO public.app_settings (key, value) VALUES ('payments_mode', 'live');

REVOKE ALL ON public.app_settings FROM anon, authenticated;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.payments_mode()
RETURNS text AS $$
  SELECT coalesce(
    (SELECT s.value FROM public.app_settings s WHERE s.key = 'payments_mode'),
    'live'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.payments_mode() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Bookings: a payment deadline for accepted bookings
-- ------------------------------------------------------------
ALTER TABLE public.bookings ADD COLUMN payment_due_at timestamptz;

-- Bookings accepted before this migration get a deadline too.
UPDATE public.bookings
   SET payment_due_at = least(
         coalesce(responded_at, created_at) + interval '24 hours',
         start_at - interval '30 minutes'
       )
 WHERE state = 'accepted' AND payment_due_at IS NULL;

ALTER TABLE public.bookings ADD CONSTRAINT bookings_payment_due_set
  CHECK (state NOT IN ('accepted', 'paid') OR payment_due_at IS NOT NULL);

-- A paid booking keeps blocking the engineer's time, like an accepted one.
ALTER TABLE public.bookings DROP CONSTRAINT bookings_no_overlap_accepted;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_no_overlap_accepted
  EXCLUDE USING gist (
    engineer_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  ) WHERE (state IN ('accepted', 'paid'));

-- ------------------------------------------------------------
-- Payments
-- ------------------------------------------------------------
CREATE TYPE public.payment_status AS ENUM
  ('pending', 'succeeded', 'refunded', 'cancelled');

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings (id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'fake',
  provider_ref text NOT NULL UNIQUE DEFAULT ('fake_' || gen_random_uuid()::text),
  amount_inr integer NOT NULL,
  status public.payment_status NOT NULL DEFAULT 'pending',
  paid_at timestamptz,
  refunded_at timestamptz,
  refund_amount_inr integer,
  refund_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payments_amount CHECK (amount_inr > 0),
  CONSTRAINT payments_refund_amount CHECK (
    refund_amount_inr IS NULL
    OR (refund_amount_inr >= 0 AND refund_amount_inr <= amount_inr)
  )
);

CREATE UNIQUE INDEX payments_one_pending ON public.payments (booking_id)
  WHERE status = 'pending';
CREATE UNIQUE INDEX payments_one_succeeded ON public.payments (booking_id)
  WHERE status = 'succeeded';

REVOKE ALL ON public.payments FROM anon, authenticated;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.payments_guard()
RETURNS trigger AS $$
BEGIN
  IF NEW.booking_id <> OLD.booking_id
     OR NEW.provider <> OLD.provider
     OR NEW.provider_ref <> OLD.provider_ref
     OR NEW.amount_inr <> OLD.amount_inr THEN
    RAISE EXCEPTION 'payment details cannot be changed';
  END IF;

  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('succeeded', 'cancelled'))
    OR (OLD.status = 'succeeded' AND NEW.status = 'refunded')
  ) THEN
    RAISE EXCEPTION 'a payment cannot change from % to %', OLD.status, NEW.status;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE TRIGGER payments_guard_trigger
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.payments_guard();

-- Internal: a payment that was never confirmed is cancelled once its
-- booking is over, so it can never be confirmed later.
CREATE OR REPLACE FUNCTION public.sync_pending_payments()
RETURNS void AS $$
  UPDATE public.payments pm
     SET status = 'cancelled'
    FROM public.bookings bk
   WHERE pm.booking_id = bk.id
     AND pm.status = 'pending'
     AND bk.state IN ('expired', 'cancelled', 'declined');
$$ LANGUAGE sql SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.sync_pending_payments() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Booking state guard: paid joins the state machine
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

  IF OLD.payment_due_at IS NOT NULL
     AND NEW.payment_due_at IS DISTINCT FROM OLD.payment_due_at THEN
    RAISE EXCEPTION 'the payment deadline cannot be changed';
  END IF;

  IF NEW.state <> OLD.state AND NOT (
       (OLD.state = 'requested'
         AND NEW.state IN ('accepted', 'declined', 'expired', 'cancelled'))
    OR (OLD.state = 'accepted'
         AND NEW.state IN ('paid', 'expired', 'cancelled'))
    OR (OLD.state = 'paid' AND NEW.state = 'cancelled')
  ) THEN
    RAISE EXCEPTION 'a booking cannot change from % to %', OLD.state, NEW.state;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- ------------------------------------------------------------
-- Free time: paid bookings block time, and so do accepted bookings that
-- are still inside their payment window. An unpaid one past its deadline
-- no longer holds the time, even before the sweeper has marked it expired.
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
       AND k.end_at > now()
       AND (k.state = 'paid'
            OR (k.state = 'accepted' AND k.payment_due_at > now()))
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

-- ------------------------------------------------------------
-- Engineer: accept (now sets the payment deadline)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_booking(p_booking_id uuid)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_due timestamptz;
  c_payment_hours constant integer := 24;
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

  v_due := least(now() + make_interval(hours => c_payment_hours), b.start_at - interval '30 minutes');
  IF v_due <= now() THEN
    RAISE EXCEPTION 'there is not enough time before the session to arrange payment';
  END IF;

  -- Unpaid accepted bookings past their deadline no longer hold the time.
  UPDATE public.bookings o
     SET state = 'expired', state_reason = 'payment not received in time'
   WHERE o.engineer_id = uid AND o.state = 'accepted' AND o.payment_due_at <= now();
  PERFORM public.sync_pending_payments();

  IF NOT EXISTS (
    SELECT 1 FROM public.free_windows(uid) w
     WHERE w.win_start <= b.start_at AND w.win_end >= b.end_at
  ) THEN
    RAISE EXCEPTION 'that time is no longer available';
  END IF;

  UPDATE public.bookings
     SET state = 'accepted', responded_at = now(), payment_due_at = v_due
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
-- Cancel: paid bookings can be cancelled with a full refund
--   engineer: any time before the session
--   client:   only more than 24 hours before it starts
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id uuid, p_reason text DEFAULT NULL)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
  c_free_cancel_hours constant integer := 24;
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
  ELSIF b.state = 'accepted' THEN
    NULL;
  ELSIF b.state = 'paid' THEN
    IF uid = b.client_id
       AND b.start_at <= now() + make_interval(hours => c_free_cancel_hours) THEN
      RAISE EXCEPTION 'a paid booking can only be cancelled by the client more than 24 hours before it starts';
    END IF;
    IF public.payments_mode() <> 'fake' THEN
      RAISE EXCEPTION 'refunds are not available yet';
    END IF;
  ELSE
    RAISE EXCEPTION 'only requested, accepted or paid bookings can be cancelled (status is %)', b.state;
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

  IF b.state = 'paid' THEN
    UPDATE public.payments
       SET status = 'refunded',
           refunded_at = now(),
           refund_amount_inr = amount_inr,
           refund_ref = 'fake_refund_' || id::text
     WHERE booking_id = b.id AND status = 'succeeded';
  END IF;
  PERFORM public.sync_pending_payments();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Service role only: expire unanswered requests and unpaid acceptances
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_expired_bookings()
RETURNS integer AS $$
DECLARE
  n_requests integer;
  n_unpaid integer;
BEGIN
  UPDATE public.bookings
     SET state = 'expired', state_reason = 'no response in time'
   WHERE state = 'requested' AND expires_at <= now();
  GET DIAGNOSTICS n_requests = ROW_COUNT;

  UPDATE public.bookings
     SET state = 'expired', state_reason = 'payment not received in time'
   WHERE state = 'accepted' AND payment_due_at <= now();
  GET DIAGNOSTICS n_unpaid = ROW_COUNT;

  PERFORM public.sync_pending_payments();
  RETURN n_requests + n_unpaid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: start paying for an accepted booking
-- Reuses the open payment if there is one. The amount comes from the
-- booking, never from the caller.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_payment(p_booking_id uuid)
RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  pay_id uuid;
BEGIN
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr WHERE pr.id = uid AND pr.role = 'client'
  ) THEN
    RAISE EXCEPTION 'only clients can pay for bookings' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.client_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;
  IF b.state <> 'accepted' THEN
    RAISE EXCEPTION 'only accepted bookings can be paid (status is %)', b.state;
  END IF;
  IF b.payment_due_at <= now() THEN
    RAISE EXCEPTION 'the payment deadline has passed';
  END IF;
  IF b.start_at <= now() THEN
    RAISE EXCEPTION 'this session has already started';
  END IF;

  SELECT pm.id INTO pay_id FROM public.payments pm
   WHERE pm.booking_id = b.id AND pm.status = 'pending';
  IF NOT FOUND THEN
    INSERT INTO public.payments (booking_id, amount_inr)
    VALUES (b.id, b.amount_inr)
    RETURNING id INTO pay_id;
  END IF;

  RETURN pay_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: the details shown on the checkout page
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_payment(p_payment_id uuid)
RETURNS TABLE (
  payment_id uuid,
  booking_id uuid,
  amount_inr integer,
  status public.payment_status,
  headline text,
  start_at timestamptz,
  end_at timestamptz,
  payment_due_at timestamptz
) AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT pm.id, k.id, pm.amount_inr, pm.status, ep.headline,
           k.start_at, k.end_at, k.payment_due_at
      FROM public.payments pm
      JOIN public.bookings k ON k.id = pm.booking_id
      JOIN public.engineer_profiles ep ON ep.user_id = k.engineer_id
     WHERE pm.id = p_payment_id AND k.client_id = uid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: confirm a payment in FAKE mode only
-- Safe by default: refuses unless the setting payments_mode is 'fake'.
-- Repeating the call changes nothing.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fake_confirm_payment(p_payment_id uuid)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  p public.payments;
  b public.bookings;
BEGIN
  IF public.payments_mode() <> 'fake' THEN
    RAISE EXCEPTION 'fake payments are switched off' USING ERRCODE = '42501';
  END IF;
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr WHERE pr.id = uid AND pr.role = 'client'
  ) THEN
    RAISE EXCEPTION 'only clients can pay for bookings' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO p FROM public.payments pm WHERE pm.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment not found';
  END IF;
  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p.booking_id AND k.client_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment not found';
  END IF;

  IF p.status = 'succeeded' THEN
    RETURN;
  END IF;
  IF p.status <> 'pending' THEN
    RAISE EXCEPTION 'this payment can no longer be paid (status is %)', p.status;
  END IF;
  IF b.state <> 'accepted' THEN
    RAISE EXCEPTION 'only accepted bookings can be paid (status is %)', b.state;
  END IF;
  IF b.payment_due_at <= now() THEN
    RAISE EXCEPTION 'the payment deadline has passed';
  END IF;
  IF b.start_at <= now() THEN
    RAISE EXCEPTION 'this session has already started';
  END IF;

  UPDATE public.payments SET status = 'succeeded', paid_at = now() WHERE id = p.id;
  UPDATE public.bookings SET state = 'paid' WHERE id = b.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Both sides: my bookings, now with payment details
-- ------------------------------------------------------------
DROP FUNCTION public.my_bookings();

CREATE FUNCTION public.my_bookings()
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
  requested_at timestamptz,
  payment_due_at timestamptz,
  payment_id uuid,
  payment_status public.payment_status,
  refund_amount_inr integer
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
           k.requested_at,
           k.payment_due_at,
           CASE WHEN k.client_id = uid THEN lp.id END,
           lp.status,
           lp.refund_amount_inr
      FROM public.bookings k
      JOIN public.engineer_profiles ep ON ep.user_id = k.engineer_id
      LEFT JOIN LATERAL (
        SELECT pm.id, pm.status, pm.refund_amount_inr
          FROM public.payments pm
         WHERE pm.booking_id = k.id
           AND pm.status IN ('pending', 'succeeded', 'refunded')
         ORDER BY pm.created_at DESC
         LIMIT 1
      ) lp ON true
     WHERE k.client_id = uid OR k.engineer_id = uid
     ORDER BY k.start_at DESC
     LIMIT 200;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Function privileges
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.accept_booking(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_booking(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sweep_expired_bookings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_payment(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_payment(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fake_confirm_payment(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_bookings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.free_windows(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.accept_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_booking(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fake_confirm_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_bookings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_expired_bookings() TO service_role;
