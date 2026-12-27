
-- Fix expired payment confirmation error ordering.
-- Preserve the original migration; this is a forward-only change.

CREATE OR REPLACE FUNCTION public.fake_confirm_payment(p_payment_id uuid)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  p public.payments;
  b public.bookings;
BEGIN
  IF public.payments_mode() <> 'fake' THEN
    RAISE EXCEPTION 'fake payments are switched off'
      USING ERRCODE = '42501';
  END IF;

  IF uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr
    WHERE pr.id = uid AND pr.role = 'client'
  ) THEN
    RAISE EXCEPTION 'only clients can pay for bookings'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO p
  FROM public.payments pm
  WHERE pm.id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment not found';
  END IF;

  SELECT * INTO b
  FROM public.bookings k
  WHERE k.id = p.booking_id AND k.client_id = uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment not found';
  END IF;

  -- Successful confirmations remain idempotent.
  IF p.status = 'succeeded' THEN
    RETURN;
  END IF;

  -- Check deadline before payment status so expired payments
  -- return the correct reason even after the sweeper cancels them.
  IF b.payment_due_at IS NOT NULL
     AND b.payment_due_at <= now() THEN
    RAISE EXCEPTION 'the payment deadline has passed';
  END IF;

  IF p.status <> 'pending' THEN
    RAISE EXCEPTION
      'this payment can no longer be paid (status is %)', p.status;
  END IF;

  IF b.state <> 'accepted' THEN
    RAISE EXCEPTION
      'only accepted bookings can be paid (status is %)', b.state;
  END IF;

  IF b.start_at <= now() THEN
    RAISE EXCEPTION 'this session has already started';
  END IF;

  UPDATE public.payments
  SET status = 'succeeded', paid_at = now()
  WHERE id = p.id;

  UPDATE public.bookings
  SET state = 'paid'
  WHERE id = b.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.fake_confirm_payment(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fake_confirm_payment(uuid)
TO authenticated;
