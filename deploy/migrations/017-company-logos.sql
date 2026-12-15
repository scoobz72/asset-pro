-- Each customer's own logo. Safe to re-run.
CREATE TABLE IF NOT EXISTS company_logos (
  company_id integer PRIMARY KEY REFERENCES companies(id),
  content_type text NOT NULL,
  data text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
