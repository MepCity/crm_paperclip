-- Email signatures belong to the person who writes, like the other personal settings.
ALTER TABLE "users" ADD COLUMN "mail_signatures" jsonb DEFAULT '[]'::jsonb NOT NULL
  CHECK (jsonb_typeof("mail_signatures") = 'array');
