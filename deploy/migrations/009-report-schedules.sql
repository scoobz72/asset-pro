-- Scheduled dashboard report emails. Safe to run any number of times.
CREATE TABLE IF NOT EXISTS report_schedules (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  recipients text[] NOT NULL,
  frequency text NOT NULL,
  sections text[] NOT NULL,
  created_by_id integer,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  last_status text
);
CREATE INDEX IF NOT EXISTS report_schedules_company_idx ON report_schedules (company_id);
