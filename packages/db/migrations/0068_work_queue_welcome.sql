-- The Work Queue welcome is dismissed once per user, not once per browser.
ALTER TABLE "users" ADD COLUMN "work_queue_welcomed_at" timestamp with time zone;
