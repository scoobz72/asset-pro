-- Inventory cycle check: when each bin was last counted, and how often bins are counted
-- (per store room, with an optional per-bin override). Safe to re-run.
ALTER TABLE store_rooms ADD COLUMN IF NOT EXISTS count_every_months integer NOT NULL DEFAULT 6;
ALTER TABLE bins ADD COLUMN IF NOT EXISTS last_counted_at date;
ALTER TABLE bins ADD COLUMN IF NOT EXISTS count_every_months integer;

-- Bins whose parts have already been stock-taken start from the latest of those counts.
UPDATE bins b SET last_counted_at = sub.counted
FROM (
  SELECT ps.company_id, ps.bin_id, max(ps.last_stock_taken)::date AS counted
  FROM part_stock ps WHERE ps.bin_id IS NOT NULL AND ps.last_stock_taken ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY ps.company_id, ps.bin_id
) sub
WHERE b.last_counted_at IS NULL AND b.company_id = sub.company_id AND b.id = sub.bin_id;

UPDATE bins b SET last_counted_at = sub.counted
FROM (
  SELECT i.company_id, i.bin_id, max(i.last_stock_taken)::date AS counted
  FROM inventory i WHERE i.bin_id IS NOT NULL AND i.last_stock_taken ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY i.company_id, i.bin_id
) sub
WHERE b.last_counted_at IS NULL AND b.company_id = sub.company_id AND b.id = sub.bin_id;
