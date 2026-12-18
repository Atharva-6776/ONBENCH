-- ============================================================
-- 20261216000000_availability_search.sql  (OnBench, slice 4)
-- ============================================================
-- Availability slots and client search.
--
-- Design:
--   * Only verified engineers can add slots. Slots are written only
--     through functions; nobody has write access to the table.
--   * Overlapping slots for one engineer are impossible: an exclusion
--     constraint enforces it in the database, not only in the app.
--   * Clients search through functions that return only public fields:
--     no email, no GitHub, no LinkedIn. Only verified engineers with at
--     least one upcoming slot appear.
--   * Never edit an applied migration. Change the schema in a new file.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE public.availability_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engineer_id uuid NOT NULL REFERENCES public.engineer_profiles (user_id) ON DELETE CASCADE,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_slots_order CHECK (end_at > start_at),
  CONSTRAINT availability_slots_max_length CHECK (end_at - start_at <= interval '8 hours'),
  CONSTRAINT availability_slots_half_hours CHECK (
    floor(extract(epoch FROM start_at))::bigint % 1800 = 0
    AND floor(extract(epoch FROM end_at))::bigint % 1800 = 0
  ),
  CONSTRAINT availability_slots_no_overlap EXCLUDE USING gist (
    engineer_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  )
);

CREATE INDEX availability_slots_start_idx ON public.availability_slots (start_at);
CREATE INDEX engineer_profiles_skills_idx ON public.engineer_profiles USING gin (skills);

REVOKE ALL ON public.availability_slots FROM anon, authenticated;
GRANT SELECT ON public.availability_slots TO authenticated;
ALTER TABLE public.availability_slots ENABLE ROW LEVEL SECURITY;

-- availability_slots: an engineer reads only their own slots. Clients
-- read slots only through list_open_slots() and search_engineers().
CREATE POLICY "availability_slots_select_own" ON public.availability_slots
  FOR SELECT TO authenticated
  USING (engineer_id = auth.uid());

-- ------------------------------------------------------------
-- Engineer: add a slot (verified engineers only)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_availability_slot(p_start timestamptz, p_end timestamptz)
RETURNS uuid AS $$
DECLARE
  uid uuid := auth.uid();
  current_status public.verification_status;
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT ep.verification_status INTO current_status
    FROM public.engineer_profiles ep WHERE ep.user_id = uid;
  IF NOT FOUND OR current_status <> 'verified' THEN
    RAISE EXCEPTION 'only verified engineers can add availability' USING ERRCODE = '42501';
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
  IF p_end - p_start > interval '8 hours' THEN
    RAISE EXCEPTION 'a slot can be at most 8 hours';
  END IF;
  IF p_start <= now() THEN
    RAISE EXCEPTION 'a slot must start in the future';
  END IF;
  IF p_start > now() + interval '60 days' THEN
    RAISE EXCEPTION 'slots can be at most 60 days ahead';
  END IF;
  IF (SELECT count(*) FROM public.availability_slots s
       WHERE s.engineer_id = uid AND s.start_at > now()) >= 200 THEN
    RAISE EXCEPTION 'you have too many upcoming slots';
  END IF;

  BEGIN
    INSERT INTO public.availability_slots (engineer_id, start_at, end_at)
    VALUES (uid, p_start, p_end)
    RETURNING id INTO new_id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'that time overlaps one of your existing slots';
  END;

  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Engineer: remove one of their own upcoming slots
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_availability_slot(p_slot_id uuid)
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.availability_slots s
   WHERE s.id = p_slot_id AND s.engineer_id = uid AND s.start_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'slot not found, or it has already started';
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: search verified engineers who have upcoming slots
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
           ep.hourly_rate_inr, min(s.start_at), count(*)::integer
      FROM public.engineer_profiles ep
      JOIN public.availability_slots s ON s.engineer_id = ep.user_id
     WHERE ep.verification_status = 'verified'
       AND s.start_at > now()
       AND s.start_at < now() + make_interval(days => v_days)
       AND (v_skill IS NULL OR v_skill = ANY (ep.skills))
       AND (p_max_rate IS NULL OR ep.hourly_rate_inr <= p_max_rate)
     GROUP BY ep.user_id, ep.headline, ep.bio, ep.skills, ep.years_experience,
              ep.hourly_rate_inr
     ORDER BY min(s.start_at) ASC, ep.hourly_rate_inr ASC
     LIMIT 50;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: the public view of one verified engineer
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_engineer(p_engineer_id uuid)
RETURNS TABLE (
  engineer_id uuid,
  headline text,
  bio text,
  skills text[],
  years_experience integer,
  hourly_rate_inr integer
) AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles pr
     WHERE pr.id = auth.uid() AND pr.role IN ('client', 'admin')
  ) THEN
    RAISE EXCEPTION 'only clients can view engineers' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT ep.user_id, ep.headline, ep.bio, ep.skills, ep.years_experience,
           ep.hourly_rate_inr
      FROM public.engineer_profiles ep
     WHERE ep.user_id = p_engineer_id AND ep.verification_status = 'verified';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Client: upcoming slots of one verified engineer
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_open_slots(p_engineer_id uuid)
RETURNS TABLE (
  slot_id uuid,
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
    SELECT s.id, s.start_at, s.end_at
      FROM public.availability_slots s
      JOIN public.engineer_profiles ep ON ep.user_id = s.engineer_id
     WHERE s.engineer_id = p_engineer_id
       AND ep.verification_status = 'verified'
       AND s.start_at > now()
       AND s.start_at < now() + interval '60 days'
     ORDER BY s.start_at ASC
     LIMIT 200;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Function privileges: logged-in users only
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.add_availability_slot(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_availability_slot(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_engineers(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_engineer(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_open_slots(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.add_availability_slot(timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_availability_slot(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_engineers(text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_engineer(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_open_slots(uuid) TO authenticated;
