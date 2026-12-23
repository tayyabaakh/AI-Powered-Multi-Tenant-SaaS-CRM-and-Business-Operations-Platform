-- =============================================================================
-- READ-ONLY preflight for migration 0003. Run as nexacrm_migrator before applying it.
-- Reads system catalogs and the Drizzle history only, never application rows.
-- =============================================================================
BEGIN TRANSACTION READ ONLY;

-- 1. Server and session. Expected role: nexacrm_migrator, database neondb.
SELECT current_user, current_database(), current_setting('server_version') AS server_version,
       now() AS checked_at, pg_current_wal_lsn() AS restore_point_lsn;

-- 2. Migration history. Expected: exactly three rows, latest created_at 1797968849854.
SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at;

-- 3. Tables. Expected: eight rows, all owned by nexacrm_migrator with RLS enabled and forced.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_catalog.pg_class c
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
 ORDER BY c.relname;

-- 4. Functions. Expected: both auth functions owned by nexacrm_migrator, security definer.
SELECT p.oid::regprocedure AS signature, pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef, p.proconfig
  FROM pg_catalog.pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
 ORDER BY 1;

-- 5. Who granted the runtime role its privileges. REVOKE only removes grants made by the
--    role running it, so every grantor must be nexacrm_migrator.
SELECT c.relname, pg_get_userbyid(acl.grantor) AS grantor,
       string_agg(acl.privilege_type, ', ' ORDER BY acl.privilege_type) AS privileges
  FROM pg_catalog.pg_class c
 CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
 WHERE c.relnamespace = 'public'::regnamespace AND acl.grantee = 'nexacrm_app'::regrole
 GROUP BY c.relname, acl.grantor
 ORDER BY c.relname;

-- 6. Default privileges and runtime role settings. For comparison after the change.
SELECT pg_get_userbyid(defaclrole) AS owner, defaclnamespace::regnamespace AS schema,
       defaclobjtype, defaclacl
  FROM pg_catalog.pg_default_acl;
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolconfig
  FROM pg_catalog.pg_roles WHERE rolname IN ('nexacrm_app', 'nexacrm_migrator', 'neondb_owner');

-- 7. Roles the runtime role can act as. Expected: no rows.
SELECT pg_get_userbyid(roleid) AS member_of
  FROM pg_catalog.pg_auth_members WHERE member = 'nexacrm_app'::regrole;

ROLLBACK;
