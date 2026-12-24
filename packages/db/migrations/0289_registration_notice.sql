-- Reviewers hear of a deal that a partner registered (ADR 0047).
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'mention', 'post_comment', 'post_like', 'followed_update', 'approval_assigned',
  'approval_decided', 'review_assigned', 'review_decided', 'webform_submission', 'workflow_rule',
  'journey_notification', 'activity_reminder', 'data_backup', 'signal', 'incentive_approval',
  'deal_registration'
));
