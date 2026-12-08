-- Templates can be limited to an asset category (and sub-category). Safe to re-run.
ALTER TABLE templates ADD COLUMN IF NOT EXISTS asset_category text;
ALTER TABLE templates ADD COLUMN IF NOT EXISTS asset_sub_category text;
