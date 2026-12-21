-- Preserve slice 5 cancel_booking behavior for requested/accepted while
-- supporting paid bookings from slice 6.
CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id uuid, p_reason text DEFAULT NULL)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  b public.bookings;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
  v_label text;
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

  IF b.engineer_id = uid AND b.state = 'requested' THEN
    RAISE EXCEPTION 'use decline_booking to decline requests';
  END IF;

  IF b.state NOT IN ('requested', 'accepted', 'paid') THEN
    RAISE EXCEPTION 'this booking cannot be cancelled (status is %)', b.state;
  END IF;

  IF b.state = 'paid' AND b.client_id = uid THEN
    IF b.start_at <= now() + make_interval(hours => c_free_cancel_hours) THEN
      RAISE EXCEPTION 'paid bookings can only be cancelled more than 24 hours before the session starts';
    END IF;
  END IF;

  v_label := CASE WHEN b.client_id = uid THEN 'cancelled by the client' ELSE 'cancelled by the engineer' END;

  UPDATE public.bookings
     SET state = 'cancelled',
         state_reason = v_label || coalesce(': ' || v_reason, '')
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
