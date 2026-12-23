-- =============================================================================
-- REVIEW ONLY. NOT A MIGRATION. NOT EXECUTED.
--
-- Proposed least-privilege changes for the runtime role `nexacrm_app` (Phase 3, finding 5).
-- This file is outside src/db/migrations and is not in the Drizzle journal, so no tool runs it.
--
-- HOW TO RUN: never run this file as a whole. Part A and Part B need different roles.
--   1. Copy Part A only, and run it connected as nexacrm_migrator.
--   2. Copy Part B only, and run it in a separate session connected as neondb_owner.
-- Each part is its own transaction, stops with an error under the wrong role, and stops with
-- an error if a permission is not as expected. Each part ends in ROLLBACK, so running it
-- unedited checks the changes without keeping them. With psql, use -v ON_ERROR_STOP=1.
--
-- Part A is now migration 0003_runtime_role_least_privilege.sql. Apply that migration, not
-- this copy, which remains only as a dry run. Part B cannot be a migration, because
-- migrations run as nexacrm_migrator.
--
-- Current state, confirmed on 2026-12-23 by read-only catalog queries. RLS already limits
-- each of these to the current user's row or the current organization:
--   users                 INSERT, UPDATE (all columns, incl. password_hash/status), DELETE,
--                         SELECT on every column except password_hash
--   organization_members  SELECT, INSERT, UPDATE (incl. role, user_id), DELETE
--   organizations         SELECT, INSERT, UPDATE (incl. subscription_plan), DELETE
--   database              TEMPORARY (inherited from PUBLIC)
-- Migration 0001 also grants SELECT, INSERT, UPDATE, DELETE on every future table that
-- nexacrm_migrator creates in schema public.
-- =============================================================================


-- =============================================================================
-- PART A. Run separately, as nexacrm_migrator (owner of the tables and functions).
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'Part A must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;

-- A1. users: the API only ever updates name and email.
-- The updated_at trigger is unaffected: values set by a BEFORE trigger need no column grant.
REVOKE UPDATE ON TABLE public.users FROM nexacrm_app;
GRANT UPDATE (name, email) ON TABLE public.users TO nexacrm_app;

-- A2. users: no API feature deletes accounts. Deleting a user also cascades to memberships.
REVOKE DELETE ON TABLE public.users FROM nexacrm_app;

-- A3. organization_members: no API feature changes or removes memberships yet.
-- When member management is built, grant only what it needs, for example:
--   GRANT UPDATE (role) ON TABLE public.organization_members TO nexacrm_app;
--   GRANT DELETE ON TABLE public.organization_members TO nexacrm_app;
REVOKE UPDATE, DELETE ON TABLE public.organization_members FROM nexacrm_app;

-- A4. organizations: matches the fields PATCH /organizations/current accepts.
REVOKE UPDATE ON TABLE public.organizations FROM nexacrm_app;
GRANT UPDATE (name, slug, status) ON TABLE public.organizations TO nexacrm_app;

-- A5. organizations: no API feature deletes them, and a delete cascades to all tenant data.
REVOKE DELETE ON TABLE public.organizations FROM nexacrm_app;

-- A6. SECURITY DEFINER functions: search temporary objects last. Defence in depth only,
-- because both function bodies already use schema-qualified table names.
ALTER FUNCTION public.auth_lookup_user_by_email(text)
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.auth_list_user_organizations(uuid)
  SET search_path = pg_catalog, public, pg_temp;

-- A7. Future tables: stop granting nexacrm_app access automatically. Existing tables keep
-- their grants. From then on, each migration that creates a table must enable and force RLS,
-- add its policies, and grant only what the API needs, for example:
--   GRANT SELECT, INSERT ON TABLE public.<new_table> TO nexacrm_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexacrm_migrator IN SCHEMA public
  REVOKE ALL ON TABLES FROM nexacrm_app;

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_failures text[] := '{}';
  v_check record;
  v_actual text[];
BEGIN
  -- Column privileges must match exactly: nothing missing and nothing extra.
  FOR v_check IN
    SELECT * FROM (VALUES
      ('public.users', 'SELECT',
        ARRAY['created_at', 'email', 'id', 'name', 'status', 'updated_at']),
      ('public.users', 'UPDATE', ARRAY['email', 'name']),
      ('public.organizations', 'UPDATE', ARRAY['name', 'slug', 'status']),
      ('public.organization_members', 'UPDATE', ARRAY[]::text[])
    ) AS expected (table_name, privilege, column_names)
  LOOP
    SELECT COALESCE(array_agg(a.attname::text), '{}')
      INTO v_actual
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_check.table_name::regclass
       AND a.attnum > 0
       AND NOT a.attisdropped
       AND has_column_privilege('nexacrm_app', a.attrelid, a.attnum, v_check.privilege);

    IF NOT (v_actual @> v_check.column_names AND v_actual <@ v_check.column_names) THEN
      v_failures := array_append(v_failures, format(
        '%s %s columns are %s, expected %s',
        v_check.table_name, v_check.privilege, v_actual, v_check.column_names));
    END IF;
  END LOOP;

  -- Table privileges: required ones remain, and removed ones are gone.
  FOR v_check IN
    SELECT * FROM (VALUES
      ('public.users', 'INSERT', true),
      ('public.users', 'DELETE', false),
      ('public.organizations', 'SELECT', true),
      ('public.organizations', 'INSERT', true),
      ('public.organizations', 'DELETE', false),
      ('public.organization_members', 'SELECT', true),
      ('public.organization_members', 'INSERT', true),
      ('public.organization_members', 'DELETE', false)
    ) AS expected (table_name, privilege, allowed)
  LOOP
    IF has_table_privilege('nexacrm_app', v_check.table_name, v_check.privilege)
       IS DISTINCT FROM v_check.allowed THEN
      v_failures := array_append(v_failures, format(
        '%s %s should be %s',
        v_check.table_name, v_check.privilege,
        CASE WHEN v_check.allowed THEN 'allowed' ELSE 'denied' END));
    END IF;
  END LOOP;

  -- Functions: still SECURITY DEFINER, still callable by the API, and the new search_path.
  FOR v_check IN
    SELECT * FROM (VALUES
      ('public.auth_lookup_user_by_email(text)'),
      ('public.auth_list_user_organizations(uuid)')
    ) AS expected (signature)
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       WHERE p.oid = to_regprocedure(v_check.signature)
         AND p.prosecdef
         AND 'search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig)
         AND has_function_privilege('nexacrm_app', p.oid, 'EXECUTE')
    ) THEN
      v_failures := array_append(v_failures, format(
        '%s has an unexpected definition or grant', v_check.signature));
    END IF;
  END LOOP;

  -- Default privileges: future tables give nothing to nexacrm_app, directly or via PUBLIC.
  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_default_acl d
     CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
     WHERE d.defaclrole = 'nexacrm_migrator'::regrole
       AND d.defaclnamespace IN (0::oid, 'public'::regnamespace::oid)
       AND d.defaclobjtype = 'r'
       AND acl.grantee IN (0::oid, 'nexacrm_app'::regrole::oid)
  ) THEN
    v_failures := array_append(v_failures,
      'future nexacrm_migrator tables still grant privileges to nexacrm_app or PUBLIC');
  END IF;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION 'Part A verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE 'Part A verification passed';
END;
$$;

ROLLBACK; -- Review only. End of Part A.


-- =============================================================================
-- PART B. Run separately, as neondb_owner. Optional; affects database-wide and role-wide
-- settings.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'neondb_owner' THEN
    RAISE EXCEPTION 'Part B must run as neondb_owner, not %', current_user;
  END IF;
END;
$$;

-- B1. PUBLIC grants TEMPORARY to every role, so it can only be removed from PUBLIC.
-- Check first that no other role in this database, including nexacrm_migrator, relies on
-- temporary tables.
DO $$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
END;
$$;

-- B2. Server-side default for statements outside the API's transaction helpers, such as the
-- login lookup. Inside the helpers the API already sets the same limit itself.
-- Applies only to connections opened after the change.
ALTER ROLE nexacrm_app SET statement_timeout = '10s';
ALTER ROLE nexacrm_app SET idle_in_transaction_session_timeout = '30s';

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_failures text[] := '{}';
  v_settings text[];
BEGIN
  IF has_database_privilege('nexacrm_app', current_database(), 'TEMPORARY') THEN
    v_failures := array_append(v_failures, 'nexacrm_app can still create temporary tables'::text);
  END IF;

  SELECT COALESCE(r.rolconfig, '{}')
    INTO v_settings
    FROM pg_catalog.pg_roles r
   WHERE r.rolname = 'nexacrm_app';

  IF NOT COALESCE(v_settings @> ARRAY[
    'statement_timeout=10s',
    'idle_in_transaction_session_timeout=30s'
  ], false) THEN
    v_failures := array_append(v_failures, 'nexacrm_app timeouts are not set as expected'::text);
  END IF;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION 'Part B verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE 'Part B verification passed';
END;
$$;

ROLLBACK; -- Review only. End of Part B.


-- =============================================================================
-- Known limits of this proposal
-- =============================================================================
-- * INSERT stays table-wide. Drizzle names every column in an INSERT, using DEFAULT for the
--   ones not supplied, and PostgreSQL requires INSERT on each named column. Column-level
--   INSERT grants would therefore break registration and organization creation.
-- * nexacrm_app can still insert a membership with any role into the current organization,
--   because onboarding needs it. Closing this requires moving onboarding into a
--   SECURITY DEFINER function.
-- * A7 covers only tables created by nexacrm_migrator in schema public.
-- * nexacrm_app can override the B2 timeouts in its own session. They are a safety net, not
--   an access control.
-- * A future password change or reset feature will need its own narrow grant or function.


-- =============================================================================
-- Reversal, if this is applied and must be undone. Run each block separately, in its own
-- transaction, under the role shown.
-- =============================================================================
-- As nexacrm_migrator. The first REVOKE removes the column-level grants:
--   REVOKE UPDATE ON TABLE public.users, public.organizations FROM nexacrm_app;
--   GRANT UPDATE, DELETE ON TABLE
--     public.users, public.organization_members, public.organizations TO nexacrm_app;
--   ALTER FUNCTION public.auth_lookup_user_by_email(text) SET search_path = pg_catalog, public;
--   ALTER FUNCTION public.auth_list_user_organizations(uuid) SET search_path = pg_catalog, public;
--   ALTER DEFAULT PRIVILEGES FOR ROLE nexacrm_migrator IN SCHEMA public
--     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexacrm_app;
-- The last statement affects only tables created after it. Tables created while A7 was in
-- force keep the explicit grants from their own migrations.
--
-- As neondb_owner. The RESETs assume no such settings existed before Part B; check first:
--   GRANT TEMPORARY ON DATABASE <database name> TO PUBLIC;
--   ALTER ROLE nexacrm_app RESET statement_timeout;
--   ALTER ROLE nexacrm_app RESET idle_in_transaction_session_timeout;
