-- Waiting list for the 2027 release: extra fields on the public sign-up form.
-- Safe to run any number of times.
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS job_title text;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS company_size text;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS early_access boolean NOT NULL DEFAULT false;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS updates_consent boolean NOT NULL DEFAULT false;
