BEGIN;
-- Per-field public-profile switches (design_handoff_finna_redesign → Finna
-- Profile → Settings → Public profile, and Finna Garden's "Show garden on my
-- profile"). They only narrow what a public profile already shows; `public`
-- still decides whether the profile can be opened at all.
-- Defaults keep today's public profile unchanged (exams and posts shown) and
-- keep new disclosures off (progress, garden).
ALTER TABLE creator_profiles
  ADD COLUMN show_exams boolean NOT NULL DEFAULT true,
  ADD COLUMN show_posts boolean NOT NULL DEFAULT true,
  ADD COLUMN show_progress boolean NOT NULL DEFAULT false,
  ADD COLUMN show_garden boolean NOT NULL DEFAULT false;
COMMIT;
