-- The running application, whatever its role, reads which migrations are applied (names and file
-- hashes only) and refuses to work on a database that lacks one of its own.
GRANT SELECT ON crm_migrations TO crm_app, crm_auth;
