-- Stock per store room: a stock code can be held in several store rooms, each with its own
-- quantity, minimum, reorder quantity and bin. inventory.stock stays the part's total.
-- Safe to re-run: existing stock is only moved into a store room for parts that have none yet.

CREATE TABLE IF NOT EXISTS part_stock (
  company_id integer NOT NULL REFERENCES companies(id),
  part_id text NOT NULL,
  store_room_id text NOT NULL,
  bin_id text,
  stock integer NOT NULL DEFAULT 0,
  min_stock integer NOT NULL DEFAULT 0,
  reorder_qty integer,
  last_stock_taken text,
  CONSTRAINT part_stock_pkey PRIMARY KEY (company_id, part_id, store_room_id),
  CONSTRAINT part_stock_part_fk FOREIGN KEY (company_id, part_id) REFERENCES inventory(company_id, id) ON DELETE CASCADE,
  CONSTRAINT part_stock_store_room_fk FOREIGN KEY (company_id, store_room_id) REFERENCES store_rooms(company_id, id)
);
CREATE INDEX IF NOT EXISTS part_stock_room_idx ON part_stock (company_id, store_room_id);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'part_stock_bin_fk') THEN
    -- Deleting a bin just clears it here (PostgreSQL 15+ column list).
    ALTER TABLE part_stock ADD CONSTRAINT part_stock_bin_fk FOREIGN KEY (company_id, bin_id)
      REFERENCES bins(company_id, id) ON DELETE SET NULL (bin_id);
  END IF;
END $$;

ALTER TABLE stock_transactions ADD COLUMN IF NOT EXISTS store_room_id text;
ALTER TABLE stock_takes ADD COLUMN IF NOT EXISTS store_room_id text;
ALTER TABLE purchase_order_lines ADD COLUMN IF NOT EXISTS store_room_id text;

-- Parts with a bin: all their stock goes to that bin's store room.
INSERT INTO part_stock (company_id, part_id, store_room_id, bin_id, stock, min_stock, reorder_qty, last_stock_taken)
SELECT i.company_id, i.id, b.store_room_id, i.bin_id, i.stock, i.min_stock, i.reorder_qty, i.last_stock_taken
FROM inventory i
JOIN bins b ON b.company_id = i.company_id AND b.id = i.bin_id
WHERE NOT EXISTS (SELECT 1 FROM part_stock ps WHERE ps.company_id = i.company_id AND ps.part_id = i.id);

-- Parts without a bin, in a company with just one store room: they're in that one.
INSERT INTO part_stock (company_id, part_id, store_room_id, stock, min_stock, reorder_qty, last_stock_taken)
SELECT i.company_id, i.id, one.store_room_id, i.stock, i.min_stock, i.reorder_qty, i.last_stock_taken
FROM inventory i
JOIN (SELECT company_id, min(id) AS store_room_id FROM store_rooms GROUP BY company_id HAVING count(*) = 1) one
  ON one.company_id = i.company_id
WHERE i.bin_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM part_stock ps WHERE ps.company_id = i.company_id AND ps.part_id = i.id);

-- Open and past PO lines: the store room of their bin, else the part's only store room.
UPDATE purchase_order_lines l SET store_room_id = b.store_room_id
FROM bins b
WHERE l.store_room_id IS NULL AND l.part_id IS NOT NULL AND b.company_id = l.company_id AND b.id = l.bin_id;

UPDATE purchase_order_lines l SET store_room_id = ps.store_room_id
FROM (SELECT company_id, part_id, min(store_room_id) AS store_room_id FROM part_stock GROUP BY company_id, part_id HAVING count(*) = 1) ps
WHERE l.store_room_id IS NULL AND l.part_id IS NOT NULL AND ps.company_id = l.company_id AND ps.part_id = l.part_id;
