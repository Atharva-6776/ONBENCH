-- ============================================================
-- 20261223000001_reviews_disputes.sql  (OnBench, slice 8)
-- ============================================================
-- Reviews, disputes, no-show reporting, and admin resolution.
-- ============================================================

CREATE TYPE public.dispute_reason AS ENUM ('no_show', 'session_not_held', 'other');
CREATE TYPE public.dispute_decision AS ENUM ('confirmed', 'refunded', 'partially_released');

CREATE TABLE public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings (id) ON DELETE CASCADE,
  rater_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  score integer NOT NULL CHECK (score >= 1 AND score <= 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, rater_id),
  CONSTRAINT reviews_comment_len CHECK (comment IS NULL OR char_length(comment) <= 1000)
);

REVOKE ALL ON public.reviews FROM anon, authenticated;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings (id) ON DELETE CASCADE,
  opener_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  reason public.dispute_reason NOT NULL,
  evidence text,
  decision public.dispute_decision,
  decision_note text,
  resolved_by uuid REFERENCES public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT disputes_evidence_len CHECK (evidence IS NULL OR char_length(evidence) <= 2000),
  CONSTRAINT disputes_note_len CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000)
);

REVOKE ALL ON public.disputes FROM anon, authenticated;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- Update bookings_guard() trigger for slice 8 transitions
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
         AND NEW.state IN ('cancelled', 'completed', 'no_show'))
    OR (OLD.state = 'completed'
         AND NEW.state IN ('confirmed', 'disputed'))
    OR (OLD.state = 'disputed'
         AND NEW.state IN ('confirmed', 'refunded', 'partially_released'))
    OR (OLD.state = 'confirmed'
         AND NEW.state = 'released')
    OR (OLD.state = 'released'
         AND NEW.state = 'reviewed')
  ) THEN
    RAISE EXCEPTION 'a booking cannot change from % to %', OLD.state, NEW.state;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- ------------------------------------------------------------
-- Client: report engineer no-show on a paid booking
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_no_show(
  p_booking_id uuid,
  p_evidence text DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_evidence text := left(nullif(btrim(coalesce(p_evidence, '')), ''), 2000);
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id AND k.client_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state <> 'paid' THEN
    RAISE EXCEPTION 'no-show can only be reported on paid bookings (status is %)', b.state;
  END IF;

  UPDATE public.bookings
     SET state = 'no_show',
         state_reason = 'engineer no-show reported by client'
   WHERE id = b.id;

  UPDATE public.payments
     SET status = 'refunded',
         refunded_at = now(),
         updated_at = now()
   WHERE booking_id = b.id AND status = 'succeeded';

  INSERT INTO public.disputes (booking_id, opener_id, reason, evidence)
  VALUES (b.id, uid, 'no_show', v_evidence)
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client or Engineer: open dispute on a completed booking
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_dispute(
  p_booking_id uuid,
  p_reason text,
  p_evidence text DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_reason public.dispute_reason;
  v_evidence text := left(nullif(btrim(coalesce(p_evidence, '')), ''), 2000);
  new_id uuid;
  c_dispute_hours constant integer := 24;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  v_reason := p_reason::public.dispute_reason;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id
     AND (k.client_id = uid OR k.engineer_id = uid)
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state <> 'completed' THEN
    RAISE EXCEPTION 'disputes can only be opened on completed bookings (status is %)', b.state;
  END IF;

  IF b.completed_at IS NOT NULL
     AND b.completed_at + make_interval(hours => c_dispute_hours) <= now() THEN
    RAISE EXCEPTION 'the dispute window has expired';
  END IF;

  UPDATE public.bookings
     SET state = 'disputed',
         state_reason = 'disputed: ' || v_reason::text
   WHERE id = b.id;

  INSERT INTO public.disputes (booking_id, opener_id, reason, evidence)
  VALUES (b.id, uid, v_reason, v_evidence)
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Admin: resolve a dispute (writes audit_logs)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_dispute(
  p_dispute_id uuid,
  p_decision text,
  p_note text
) RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  d public.disputes;
  b public.bookings;
  v_decision public.dispute_decision;
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 1000);
  c_holdback_hours constant integer := 24;
BEGIN
  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr WHERE pr.id = uid AND pr.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'only admins can resolve disputes' USING ERRCODE = '42501';
  END IF;

  IF v_note IS NULL THEN
    RAISE EXCEPTION 'a written decision note is required';
  END IF;

  v_decision := p_decision::public.dispute_decision;

  SELECT * INTO d FROM public.disputes k
   WHERE k.id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'dispute not found';
  END IF;
  IF d.decision IS NOT NULL THEN
    RAISE EXCEPTION 'dispute is already resolved';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = d.booking_id FOR UPDATE;
  IF b.state <> 'disputed' THEN
    RAISE EXCEPTION 'booking is not disputed (status is %)', b.state;
  END IF;

  UPDATE public.disputes
     SET decision = v_decision,
         decision_note = v_note,
         resolved_by = uid,
         resolved_at = now(),
         updated_at = now()
   WHERE id = d.id;

  UPDATE public.bookings
     SET state = v_decision::text::public.booking_state,
         state_reason = 'admin resolved: ' || v_note
   WHERE id = b.id;

  IF v_decision = 'confirmed' THEN
    INSERT INTO public.payouts (
      booking_id, engineer_id, amount_inr, status, release_at
    ) VALUES (
      b.id,
      b.engineer_id,
      b.amount_inr - b.platform_fee_inr,
      'pending',
      now() + make_interval(hours => c_holdback_hours)
    ) ON CONFLICT (booking_id) DO NOTHING;
  ELSIF v_decision = 'refunded' THEN
    UPDATE public.payments
       SET status = 'refunded', refunded_at = now(), updated_at = now()
     WHERE booking_id = b.id AND status = 'succeeded';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target)
  VALUES (uid, 'resolve_dispute:' || v_decision::text, d.id::text);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client or Engineer: submit review for a released booking
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_review(
  p_booking_id uuid,
  p_score integer,
  p_comment text DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_comment text := left(nullif(btrim(coalesce(p_comment, '')), ''), 1000);
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_score IS NULL OR p_score < 1 OR p_score > 5 THEN
    RAISE EXCEPTION 'score must be between 1 and 5';
  END IF;

  SELECT * INTO b FROM public.bookings k
   WHERE k.id = p_booking_id
     AND (k.client_id = uid OR k.engineer_id = uid)
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found';
  END IF;

  IF b.state NOT IN ('released', 'reviewed') THEN
    RAISE EXCEPTION 'reviews are only allowed for released bookings (status is %)', b.state;
  END IF;

  INSERT INTO public.reviews (booking_id, rater_id, score, comment)
  VALUES (b.id, uid, p_score, v_comment)
  RETURNING id INTO new_id;

  IF b.state = 'released' THEN
    UPDATE public.bookings
       SET state = 'reviewed'
     WHERE id = b.id;
  END IF;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';
