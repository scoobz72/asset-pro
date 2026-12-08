-- Asset sub-category, and documents/drawings attached to assets.
-- Safe to run any number of times; runs in one transaction.
ALTER TABLE assets ADD COLUMN IF NOT EXISTS sub_category text;

CREATE TABLE IF NOT EXISTS documents (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  storage_key text NOT NULL,
  uploaded_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_company_idx ON documents (company_id);

CREATE TABLE IF NOT EXISTS asset_documents (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  asset_id text NOT NULL,
  document_id integer NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'Document',
  added_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_documents_asset_fk FOREIGN KEY (company_id, asset_id)
    REFERENCES assets(company_id, id) ON DELETE CASCADE,
  CONSTRAINT asset_documents_asset_document_key UNIQUE (company_id, asset_id, document_id)
);
CREATE INDEX IF NOT EXISTS asset_documents_document_idx ON asset_documents (document_id);
