-- "New since you last looked" counters on the menu: when each person last opened each section.
CREATE TABLE IF NOT EXISTS menu_seen (
  company_id integer NOT NULL REFERENCES companies(id),
  user_id integer NOT NULL,
  section text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT menu_seen_pkey PRIMARY KEY (company_id, user_id, section)
);
