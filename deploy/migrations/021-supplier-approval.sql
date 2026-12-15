-- Supplier approval: anyone can add a supplier, but it can't be used on POs until a
-- procurement user (or an admin) approves it. Existing suppliers count as approved.
ALTER TABLE users ADD COLUMN IF NOT EXISTS procurement boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'suppliers' AND column_name = 'status') THEN
    ALTER TABLE suppliers ADD COLUMN status text NOT NULL DEFAULT 'Pending';
    UPDATE suppliers SET status = 'Approved';
  END IF;
END $$;

ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS created_by text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS approved_by text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS rejection_reason text;
