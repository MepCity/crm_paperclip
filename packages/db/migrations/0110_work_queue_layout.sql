-- Whether a person sees the queues under their modules or as one list.
ALTER TABLE work_queue_preferences ADD COLUMN layout text NOT NULL DEFAULT 'category'
  CHECK (layout IN ('category', 'list'));
