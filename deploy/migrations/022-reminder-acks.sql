-- Overdue reminders (asset audits, cycle counts) keep showing until each person acknowledges them.
-- acked_ids = the overdue items they acknowledged; a newly overdue item brings the reminder back.
CREATE TABLE IF NOT EXISTS reminder_acks (
  company_id integer NOT NULL REFERENCES companies(id),
  user_id integer NOT NULL,
  kind text NOT NULL,
  acked_ids text[] NOT NULL DEFAULT '{}',
  acked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reminder_acks_pkey PRIMARY KEY (company_id, user_id, kind)
);
