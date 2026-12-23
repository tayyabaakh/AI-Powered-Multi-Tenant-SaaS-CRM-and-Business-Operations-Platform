-- =============================================================================
-- READ-ONLY preflight for migrations 0004 and 0005. Run as nexacrm_migrator before applying them.
-- Reads system catalogs and the Drizzle history only, never application rows.
-- =============================================================================
BEGIN TRANSACTION READ ONLY;

-- 1. Server and session. Expected role: nexacrm_migrator, database neondb.
SELECT current_user, current_database(), current_setting('server_version') AS server_version,
       now() AS checked_at, pg_current_wal_lsn() AS restore_point_lsn;

-- 2. Migration history. Expected: exactly four rows, latest created_at 1798024581780.
SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at;

-- 3. Names that 0004 and 0005 create. Expected: all NULL.
SELECT to_regclass('public.refresh_sessions') AS existing_table,
       to_regtype('public.session_revoke_reason') AS existing_type,
       to_regprocedure('public.end_sessions_on_status_change()') AS existing_function;

-- 4. Privileges the migrations need. Expected: both true.
SELECT has_schema_privilege('nexacrm_migrator', 'public', 'CREATE') AS can_create,
       (SELECT c.relowner = 'nexacrm_migrator'::regrole
          FROM pg_catalog.pg_class c WHERE c.oid = 'public.users'::regclass) AS owns_users;

-- 5. Default table privileges for nexacrm_app. Expected: no rows, since 0003 removed them.
SELECT pg_get_userbyid(d.defaclrole) AS owner, acl.privilege_type
  FROM pg_catalog.pg_default_acl d
 CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
 WHERE d.defaclobjtype = 'r' AND acl.grantee IN (0::oid, 'nexacrm_app'::regrole::oid);

ROLLBACK;
