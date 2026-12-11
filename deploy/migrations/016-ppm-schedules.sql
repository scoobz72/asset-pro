-- Planned maintenance (PPM) schedules per asset, and the link from a job to its schedule. Safe to re-run.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS pm_schedule_id integer;

CREATE TABLE IF NOT EXISTS pm_schedules (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  asset_id text NOT NULL,
  template_id text NOT NULL,
  frequency_value integer NOT NULL CHECK (frequency_value > 0),
  frequency_unit text NOT NULL,
  mode text NOT NULL DEFAULT 'fixed',
  next_due date NOT NULL,
  lead_days integer NOT NULL DEFAULT 7,
  assignee_id integer,
  priority text NOT NULL DEFAULT 'Medium',
  notes text,
  active boolean NOT NULL DEFAULT true,
  last_job_id text,
  last_raised_at timestamptz,
  last_completed_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pm_schedules_company_idx ON pm_schedules (company_id);
CREATE INDEX IF NOT EXISTS pm_schedules_asset_idx ON pm_schedules (company_id, asset_id);
CREATE INDEX IF NOT EXISTS jobs_pm_schedule_idx ON jobs (company_id, pm_schedule_id);
