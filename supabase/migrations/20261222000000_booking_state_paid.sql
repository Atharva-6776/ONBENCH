-- ============================================================
-- 20261222000000_booking_state_paid.sql  (OnBench, slice 6, part 1)
-- ============================================================
-- Adds the 'paid' booking state. This is a file of its own because
-- Postgres refuses to USE a new enum value in the same transaction that
-- adds it. The next migration uses it.
-- ============================================================

ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'paid';
