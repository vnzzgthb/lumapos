-- Run as the operator. This reports a single boolean and no role names.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SELECT count(*)=3 AND bool_and(rolcanlogin AND NOT (rolsuper OR rolbypassrls OR
    rolcreaterole OR rolcreatedb OR rolreplication OR
    EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) OR
    EXISTS (SELECT FROM pg_class WHERE relowner=r.oid) OR
    EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)))
AS isolated FROM pg_roles r WHERE rolname IN ('lumapos_app','lumapos_auth','lumapos_platform');
COMMIT;
