-- Report Designer: permission flag on users and saved reports. Safe to re-run.
ALTER TABLE users ADD COLUMN IF NOT EXISTS report_designer boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS saved_reports (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  description text,
  spec jsonb NOT NULL,
  shared boolean NOT NULL DEFAULT true,
  created_by_id integer,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS saved_reports_company_idx ON saved_reports (company_id);
