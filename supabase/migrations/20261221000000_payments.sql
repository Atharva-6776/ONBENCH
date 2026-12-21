-- ============================================================
-- 20261221000000_payments.sql  (OnBench, slice 6)
-- ============================================================
-- Payments with a pluggable provider (FakePaymentProvider in dev/test).
--
-- Design:
--   * No direct table access on public.payments (REVOKE ALL, RLS on, no policies).
--   * Clients start a payment via start_payment() which creates a 'pending' row.
--   * Only service_role can call confirm_payment() (called by server-only
--     confirmation handler / signed webhook). Clients cannot mark bookings paid.
--   * confirm_payment() and refund_payment() are idempotent.
--   * Paid bookings block the engineer's calendar (exclusion constraint + free_windows).
--   * Accepted bookings not paid within LEAST(responded_at + 24h, start_at) expire.
--   * Paid bookings cancelled by engineer are always refunded; cancelled by client
--     are refunded only when start_at > now() + 24 hours.
-- ============================================================

CREATE TYPE public.payment_status AS ENUM
  ('pending', 'succeeded', 'failed', 'refunded');

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings (id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_ref text NOT NULL UNIQUE,
  amount_inr integer NOT NULL CHECK (amount_inr >= 0),
  status public.payment_status NOT NULL DEFAULT 'pending',
  refund_ref text,
  paid_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payments_booking_idx ON public.payments (booking_id, status);

REVOKE ALL ON public.payments FROM anon, authenticated;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- Update exclusion constraint to cover both accepted and paid
-- ------------------------------------------------------------
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_no_overlap_accepted;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_no_overlap_accepted
  EXCLUDE USING gist (
    engineer_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  ) WHERE (state IN ('accepted', 'paid'));

-- ------------------------------------------------------------
-- Update free_windows to subtract both accepted and paid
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
       AND k.state IN ('accepted', 'paid')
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
-- Update bookings_guard() trigger for paid & expired transitions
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
         AND NEW.state = 'cancelled')
  ) THEN
    RAISE EXCEPTION 'a booking cannot change from % to %', OLD.state, NEW.state;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- ------------------------------------------------------------
-- Client: start a payment for an accepted booking
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_payment(
  p_booking_id uuid,
  p_provider text,
  p_provider_ref text
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_deadline timestamptz;
  new_id uuid;
  c_payment_window_hours constant integer := 24;
BEGIN
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr WHERE pr.id = uid AND pr.role = 'client'
  ) THEN
    RAISE EXCEPTION 'only clients can start payments' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.client_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state <> 'accepted' THEN
    RAISE EXCEPTION 'only accepted bookings can be paid (status is %)', b.state;
  END IF;

  v_deadline := least(
    coalesce(b.responded_at, b.updated_at) + make_interval(hours => c_payment_window_hours),
    b.start_at
  );
  IF v_deadline <= now() THEN
    RAISE EXCEPTION 'the payment window has expired';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments p
     WHERE p.booking_id = b.id AND p.status = 'succeeded'
  ) THEN
    RAISE EXCEPTION 'this booking has already been paid';
  END IF;

  INSERT INTO public.payments (
    booking_id, provider, provider_ref, amount_inr, status
  ) VALUES (
    b.id, p_provider, p_provider_ref, b.amount_inr, 'pending'
  ) RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Service-role only: confirm a payment (idempotent)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_payment(p_provider_ref text)
RETURNS void AS $$
DECLARE
  p public.payments;
  b public.bookings;
BEGIN
  SELECT * INTO p FROM public.payments k
   WHERE k.provider_ref = p_provider_ref FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment not found';
  END IF;

  IF p.status = 'succeeded' THEN
    RETURN;
  END IF;

  IF p.status <> 'pending' THEN
    RAISE EXCEPTION 'payment cannot be confirmed (status is %)', p.status;
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p.booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state = 'paid' THEN
    UPDATE public.payments
       SET status = 'succeeded', paid_at = now(), updated_at = now()
     WHERE id = p.id;
    RETURN;
  END IF;

  IF b.state <> 'accepted' THEN
    RAISE EXCEPTION 'booking is not awaiting payment (status is %)', b.state;
  END IF;

  UPDATE public.payments
     SET status = 'succeeded', paid_at = now(), updated_at = now()
   WHERE id = p.id;

  UPDATE public.bookings
     SET state = 'paid'
   WHERE id = b.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.confirm_payment(text) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Service-role only: record a refund (idempotent)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refund_payment(
  p_booking_id uuid,
  p_refund_ref text
) RETURNS void AS $$
DECLARE
  p public.payments;
BEGIN
  SELECT * INTO p FROM public.payments k
   WHERE k.booking_id = p_booking_id AND k.status IN ('succeeded', 'refunded')
   ORDER BY k.created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF p.status = 'refunded' THEN
    RETURN;
  END IF;

  UPDATE public.payments
     SET status = 'refunded',
         refund_ref = coalesce(p_refund_ref, refund_ref),
         refunded_at = now(),
         updated_at = now()
   WHERE id = p.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.refund_payment(uuid, text) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Update cancel_booking to enforce free cancellation on paid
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
   WHERE k.id = p_booking_id
     AND (k.client_id = uid OR k.engineer_id = uid)
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state NOT IN ('requested', 'accepted', 'paid') THEN
    RAISE EXCEPTION 'this booking cannot be cancelled (status is %)', b.state;
  END IF;

  IF b.state = 'paid' AND b.client_id = uid THEN
    IF b.start_at <= now() + make_interval(hours => c_free_cancel_hours) THEN
      RAISE EXCEPTION 'paid bookings can only be cancelled more than 24 hours before the session starts';
    END IF;
  END IF;

  UPDATE public.bookings
     SET state = 'cancelled',
         state_reason = coalesce(v_reason, CASE WHEN b.client_id = uid THEN 'cancelled by client' ELSE 'cancelled by engineer' END)
   WHERE id = b.id;

  IF b.state = 'paid' THEN
    UPDATE public.payments
       SET status = 'refunded',
           refunded_at = now(),
           updated_at = now()
     WHERE booking_id = b.id AND status = 'succeeded';
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Update sweep_expired_bookings to expire unpaid accepted bookings
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_expired_bookings()
RETURNS integer AS $$
DECLARE
  n1 integer := 0;
  n2 integer := 0;
  c_payment_window_hours constant integer := 24;
BEGIN
  UPDATE public.bookings
     SET state = 'expired',
         state_reason = 'no response in time'
   WHERE state = 'requested' AND expires_at <= now();
  GET DIAGNOSTICS n1 = ROW_COUNT;

  UPDATE public.bookings
     SET state = 'expired',
         state_reason = 'payment window expired'
   WHERE state = 'accepted'
     AND least(
           coalesce(responded_at, updated_at) + make_interval(hours => c_payment_window_hours),
           start_at
         ) <= now();
  GET DIAGNOSTICS n2 = ROW_COUNT;

  RETURN n1 + n2;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';
