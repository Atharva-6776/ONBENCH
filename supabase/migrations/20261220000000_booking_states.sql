-- Add new booking_state enum values in their own migration so they commit
-- before being referenced in constraints/triggers.
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'paid';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'completed';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'confirmed';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'released';
