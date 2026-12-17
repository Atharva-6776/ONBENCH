-- ============================================================
-- 20261215000000_engineer_profiles.sql  (OnBench, slice 3)
-- ============================================================
-- Engineer profiles and the admin verification queue.
--
-- Design:
--   * Nobody can write engineer_profiles or verification_records directly.
--     Every change goes through the functions below, which check the
--     caller's role and the allowed status change.
--   * Admins read other people's profiles only through functions that
--     write an audit_logs row (SPEC rule 9). There is deliberately no
--     admin SELECT policy on the table.
--   * Never edit an applied migration. Change the schema in a new file.
-- ============================================================

CREATE TYPE public.verification_status AS ENUM
  ('draft', 'in_review', 'verified', 'rejected', 'paused', 'banned');

CREATE TABLE public.engineer_profiles (
  user_id uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  headline text NOT NULL DEFAULT '',
  bio text NOT NULL DEFAULT '',
  skills text[] NOT NULL DEFAULT '{}',
  years_experience integer,
  hourly_rate_inr integer,
  github_url text,
  linkedin_url text,
  verification_status public.verification_status NOT NULL DEFAULT 'draft',
  review_note text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT engineer_profiles_headline_len CHECK (char_length(headline) <= 120),
  CONSTRAINT engineer_profiles_bio_len CHECK (char_length(bio) <= 2000),
  CONSTRAINT engineer_profiles_skills_count CHECK (cardinality(skills) <= 20),
  CONSTRAINT engineer_profiles_years_range
    CHECK (years_experience IS NULL OR years_experience BETWEEN 0 AND 60),
  CONSTRAINT engineer_profiles_rate_range
    CHECK (hourly_rate_inr IS NULL OR hourly_rate_inr BETWEEN 100 AND 50000),
  CONSTRAINT engineer_profiles_github_fmt
    CHECK (github_url IS NULL OR github_url ~ '^https://github\.com/[A-Za-z0-9-]+/?$'),
  CONSTRAINT engineer_profiles_linkedin_fmt
    CHECK (linkedin_url IS NULL OR linkedin_url ~ '^https://([a-z]{2,3}\.)?linkedin\.com/in/[A-Za-z0-9_%-]+/?$')
);

CREATE TABLE public.verification_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engineer_id uuid NOT NULL REFERENCES public.engineer_profiles (user_id) ON DELETE CASCADE,
  stage text NOT NULL,
  result text NOT NULL,
  reviewer_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  notes text,
  at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT verification_records_result CHECK (result IN ('approved', 'rejected'))
);

-- Privileges (defense in depth, on top of RLS)
REVOKE ALL ON public.engineer_profiles FROM anon, authenticated;
GRANT SELECT ON public.engineer_profiles TO authenticated;
REVOKE ALL ON public.verification_records FROM anon, authenticated;

ALTER TABLE public.engineer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_records ENABLE ROW LEVEL SECURITY;

-- engineer_profiles: an engineer can read only their own row.
CREATE POLICY "engineer_profiles_select_own" ON public.engineer_profiles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- verification_records: RLS on, no policies, no privileges. Written only
-- by admin_review_engineer(), read only with the service role.

-- ------------------------------------------------------------
-- Helper: stop unless the caller is a logged-in admin
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_admin()
RETURNS void AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin only' USING ERRCODE = '42501';
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = '';

-- ------------------------------------------------------------
-- Engineer: save the profile (only while draft or rejected)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_engineer_profile(
  p_headline text,
  p_bio text,
  p_skills text[],
  p_years integer,
  p_rate integer,
  p_github text,
  p_linkedin text
) RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  current_status public.verification_status;
  clean_skills text[];
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND role = 'engineer') THEN
    RAISE EXCEPTION 'only engineers can edit an engineer profile' USING ERRCODE = '42501';
  END IF;

  SELECT ep.verification_status INTO current_status
    FROM public.engineer_profiles ep WHERE ep.user_id = uid FOR UPDATE;
  IF FOUND AND current_status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'profile cannot be edited while its status is %', current_status
      USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(array_agg(DISTINCT t.s ORDER BY t.s), '{}') INTO clean_skills
    FROM (SELECT lower(btrim(x)) AS s FROM unnest(coalesce(p_skills, '{}')) AS x) t
   WHERE t.s <> '';
  IF EXISTS (SELECT 1 FROM unnest(clean_skills) AS e WHERE char_length(e) > 40) THEN
    RAISE EXCEPTION 'each skill must be 40 characters or fewer';
  END IF;

  INSERT INTO public.engineer_profiles AS ep
    (user_id, headline, bio, skills, years_experience, hourly_rate_inr, github_url, linkedin_url)
  VALUES (
    uid,
    btrim(coalesce(p_headline, '')),
    btrim(coalesce(p_bio, '')),
    clean_skills,
    p_years,
    p_rate,
    nullif(btrim(coalesce(p_github, '')), ''),
    nullif(btrim(coalesce(p_linkedin, '')), '')
  )
  ON CONFLICT (user_id) DO UPDATE SET
    headline = excluded.headline,
    bio = excluded.bio,
    skills = excluded.skills,
    years_experience = excluded.years_experience,
    hourly_rate_inr = excluded.hourly_rate_inr,
    github_url = excluded.github_url,
    linkedin_url = excluded.linkedin_url,
    updated_at = now();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Engineer: submit the saved profile for review
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_engineer_profile()
RETURNS void AS $$
DECLARE
  uid uuid := auth.uid();
  p public.engineer_profiles;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND role = 'engineer') THEN
    RAISE EXCEPTION 'only engineers can submit an engineer profile' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO p FROM public.engineer_profiles WHERE user_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'save your profile before submitting it';
  END IF;
  IF p.verification_status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'profile cannot be submitted while its status is %', p.verification_status
      USING ERRCODE = '42501';
  END IF;
  IF char_length(p.headline) < 10
     OR char_length(p.bio) < 50
     OR cardinality(p.skills) < 1
     OR p.years_experience IS NULL
     OR p.hourly_rate_inr IS NULL
     OR (p.github_url IS NULL AND p.linkedin_url IS NULL) THEN
    RAISE EXCEPTION 'profile is incomplete: a headline (10+ characters), a bio (50+ characters), at least one skill, years of experience, an hourly rate and a GitHub or LinkedIn link are required';
  END IF;

  UPDATE public.engineer_profiles
     SET verification_status = 'in_review',
         submitted_at = now(),
         review_note = NULL,
         updated_at = now()
   WHERE user_id = uid;

  INSERT INTO public.audit_logs (actor_id, action, target)
  VALUES (uid, 'engineer_profile_submitted', uid::text);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Admin: the review queue (audited)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_review_queue()
RETURNS TABLE (
  engineer_id uuid,
  email text,
  headline text,
  years_experience integer,
  hourly_rate_inr integer,
  submitted_at timestamptz
) AS $$
BEGIN
  PERFORM public.assert_admin();

  INSERT INTO public.audit_logs (actor_id, action, target)
  VALUES (auth.uid(), 'admin_viewed_review_queue', 'engineer_profiles');

  RETURN QUERY
    SELECT ep.user_id, p.email, ep.headline, ep.years_experience,
           ep.hourly_rate_inr, ep.submitted_at
      FROM public.engineer_profiles ep
      JOIN public.profiles p ON p.id = ep.user_id
     WHERE ep.verification_status = 'in_review'
     ORDER BY ep.submitted_at ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Admin: one engineer's full profile (audited)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_get_engineer_profile(p_engineer_id uuid)
RETURNS TABLE (
  engineer_id uuid,
  email text,
  headline text,
  bio text,
  skills text[],
  years_experience integer,
  hourly_rate_inr integer,
  github_url text,
  linkedin_url text,
  verification_status public.verification_status,
  review_note text,
  submitted_at timestamptz
) AS $$
BEGIN
  PERFORM public.assert_admin();

  INSERT INTO public.audit_logs (actor_id, action, target)
  VALUES (auth.uid(), 'admin_viewed_engineer_profile', p_engineer_id::text);

  RETURN QUERY
    SELECT ep.user_id, p.email, ep.headline, ep.bio, ep.skills,
           ep.years_experience, ep.hourly_rate_inr, ep.github_url,
           ep.linkedin_url, ep.verification_status, ep.review_note,
           ep.submitted_at
      FROM public.engineer_profiles ep
      JOIN public.profiles p ON p.id = ep.user_id
     WHERE ep.user_id = p_engineer_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Admin: approve or reject a profile that is in review
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_review_engineer(
  p_engineer_id uuid,
  p_decision text,
  p_note text
) RETURNS void AS $$
DECLARE
  current_status public.verification_status;
  clean_note text;
BEGIN
  PERFORM public.assert_admin();

  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'decision must be approve or reject';
  END IF;
  clean_note := nullif(btrim(coalesce(p_note, '')), '');
  IF p_decision = 'reject' AND (clean_note IS NULL OR char_length(clean_note) < 10) THEN
    RAISE EXCEPTION 'a rejection needs a note of at least 10 characters';
  END IF;

  SELECT ep.verification_status INTO current_status
    FROM public.engineer_profiles ep WHERE ep.user_id = p_engineer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'engineer profile not found';
  END IF;
  IF current_status <> 'in_review' THEN
    RAISE EXCEPTION 'only profiles in review can be reviewed (status is %)', current_status;
  END IF;

  UPDATE public.engineer_profiles
     SET verification_status =
           (CASE WHEN p_decision = 'approve' THEN 'verified' ELSE 'rejected' END)::public.verification_status,
         review_note = clean_note,
         reviewed_at = now(),
         updated_at = now()
   WHERE user_id = p_engineer_id;

  INSERT INTO public.verification_records (engineer_id, stage, result, reviewer_id, notes)
  VALUES (
    p_engineer_id,
    'profile_review',
    CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
    auth.uid(),
    clean_note
  );

  INSERT INTO public.audit_logs (actor_id, action, target)
  VALUES (
    auth.uid(),
    CASE WHEN p_decision = 'approve' THEN 'engineer_profile_approved' ELSE 'engineer_profile_rejected' END,
    p_engineer_id::text
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ------------------------------------------------------------
-- Function privileges: only logged-in users may call the public ones.
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.assert_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_engineer_profile(text, text, text[], integer, integer, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_engineer_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_review_queue() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_engineer_profile(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_review_engineer(uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_engineer_profile(text, text, text[], integer, integer, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_engineer_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_queue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_engineer_profile(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_engineer(uuid, text, text) TO authenticated;
