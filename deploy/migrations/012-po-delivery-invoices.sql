-- PO delivery statuses, bins on order/delivery, and supplier invoices.
-- Safe to run any number of times.

-- Delivery statuses renamed: Sent -> Awaiting Delivery, Partially Received -> Partial Delivery,
-- Received -> Fully Delivered.
UPDATE purchase_orders SET status = 'Awaiting Delivery' WHERE status = 'Sent';
UPDATE purchase_orders SET status = 'Partial Delivery' WHERE status = 'Partially Received';
UPDATE purchase_orders SET status = 'Fully Delivered' WHERE status = 'Received';

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS fully_invoiced_at timestamptz;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS fully_invoiced_by text;

-- Bin the part goes into: chosen on the order, confirmed on delivery.
ALTER TABLE purchase_order_lines ADD COLUMN IF NOT EXISTS bin_id text;
ALTER TABLE goods_receipt_lines ADD COLUMN IF NOT EXISTS bin_id text;
-- New PO lines start with the part's current bin.
UPDATE purchase_order_lines l SET bin_id = i.bin_id
  FROM inventory i
 WHERE l.bin_id IS NULL AND l.part_id IS NOT NULL AND i.company_id = l.company_id AND i.id = l.part_id AND i.bin_id IS NOT NULL
   AND l.quantity_received + l.quantity_cancelled < l.quantity;

CREATE TABLE IF NOT EXISTS supplier_invoices (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_id text NOT NULL,
  invoice_number text NOT NULL,
  invoice_date date NOT NULL,
  delivery_note text,
  receipt_id integer REFERENCES goods_receipts(id) ON DELETE SET NULL,
  currency text NOT NULL,
  net numeric(12, 2) NOT NULL,
  vat numeric(12, 2) NOT NULL DEFAULT 0,
  total numeric(12, 2) NOT NULL,
  due_date date,
  notes text,
  entered_by text,
  entered_at timestamptz NOT NULL DEFAULT now(),
  company_id integer NOT NULL REFERENCES companies(id),
  CONSTRAINT supplier_invoices_po_fk FOREIGN KEY (company_id, po_id) REFERENCES purchase_orders(company_id, id) ON DELETE CASCADE,
  CONSTRAINT supplier_invoices_po_number_key UNIQUE (company_id, po_id, invoice_number)
);
CREATE INDEX IF NOT EXISTS supplier_invoices_po_idx ON supplier_invoices (company_id, po_id);

CREATE TABLE IF NOT EXISTS supplier_invoice_lines (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id integer NOT NULL REFERENCES supplier_invoices(id) ON DELETE CASCADE,
  po_line_id integer NOT NULL REFERENCES purchase_order_lines(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12, 4) NOT NULL,
  company_id integer NOT NULL REFERENCES companies(id)
);
