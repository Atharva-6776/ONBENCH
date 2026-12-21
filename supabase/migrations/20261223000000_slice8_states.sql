ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'no_show';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'disputed';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'refunded';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'partially_released';
ALTER TYPE public.booking_state ADD VALUE IF NOT EXISTS 'reviewed';
