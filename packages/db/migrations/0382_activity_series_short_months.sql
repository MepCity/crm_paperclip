-- Short months have a date of a monthly series since a day before this column. Which of the series
-- that are here are older cannot be told any more: all of them keep the last date they had.
ALTER TABLE activity_series ADD COLUMN clamps_short_months boolean NOT NULL DEFAULT false;
