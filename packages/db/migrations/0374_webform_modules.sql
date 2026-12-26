ALTER TABLE webforms
  DROP CONSTRAINT webforms_module_check,
  ADD CONSTRAINT webforms_module_check
    CHECK (length(module) BETWEEN 1 AND 120 AND module ~ '^[A-Za-z][A-Za-z0-9_]*$');

ALTER TABLE webform_auto_response_rules
  DROP CONSTRAINT webform_auto_response_rules_module_check,
  ADD CONSTRAINT webform_auto_response_rules_module_check
    CHECK (length(module) BETWEEN 1 AND 120 AND module ~ '^[A-Za-z][A-Za-z0-9_]*$');

ALTER TABLE record_attributions
  DROP CONSTRAINT record_attributions_record_module_check,
  ADD CONSTRAINT record_attributions_module_check
    CHECK (record_module IN ('Leads', 'Contacts', 'Deals', 'Accounts', 'Cases')
      OR (source = 'webform' AND length(record_module) BETWEEN 1 AND 120
        AND record_module ~ '^[A-Za-z][A-Za-z0-9_]*$'));
