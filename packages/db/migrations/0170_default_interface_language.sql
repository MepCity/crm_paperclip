-- No saved language means the default of the server (CRM_DEFAULT_LANGUAGE). Until now every account
-- was created as 'en', so an 'en' row does not tell a choice from the old default: those rows
-- follow the default too, and whoever wants English picks it again in Personal Settings.
ALTER TABLE users ALTER COLUMN ui_language DROP DEFAULT;
ALTER TABLE users ALTER COLUMN ui_language DROP NOT NULL;
UPDATE users SET ui_language = NULL WHERE ui_language = 'en';
