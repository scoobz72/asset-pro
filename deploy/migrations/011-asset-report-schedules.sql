-- Scheduled asset reports: report type and filters on report_schedules.
-- Safe to run any number of times; runs in one transaction.
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS report_type text NOT NULL DEFAULT 'dashboard';
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS params jsonb;
