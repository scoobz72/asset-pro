-- Job templates by job type (PM / Breakdown / Work Request) and the checklist they put on a job.
-- Safe to run any number of times.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS template_name text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS checklist jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS sign_offs jsonb NOT NULL DEFAULT '[]'::jsonb;
-- Templates only come in the three job types.
UPDATE templates SET type = 'Planned' WHERE type NOT IN ('Planned', 'Breakdown', 'Request');
