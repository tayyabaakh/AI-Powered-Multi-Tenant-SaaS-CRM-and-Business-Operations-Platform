-- Custom SQL migration: least-privilege grants for the runtime role (`nexacrm_app`).
--
-- Runs as `nexacrm_migrator`, which owns the tables and functions. Changes privileges and
-- function settings only: no table, column, policy, or row is modified.
--
-- The final block checks the result and raises an error on any difference. Drizzle applies
-- the migration in one transaction, so a failed check undoes every statement here.
-- To undo it after a successful run, see db-review/phase3-revert-0003.sql.

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION '0003 must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;--> statement-breakpoint

-- users: the API updates only name and email, and never deletes accounts.
-- The updated_at trigger is unaffected: values set by a BEFORE trigger need no column grant.
REVOKE UPDATE, DELETE ON TABLE "public"."users" FROM "nexacrm_app";--> statement-breakpoint
GRANT UPDATE ("name", "email") ON TABLE "public"."users" TO "nexacrm_app";--> statement-breakpoint

-- organization_members: no API feature changes or removes memberships yet.
REVOKE UPDATE, DELETE ON TABLE "public"."organization_members" FROM "nexacrm_app";--> statement-breakpoint

-- organizations: matches the fields PATCH /organizations/current accepts.
REVOKE UPDATE, DELETE ON TABLE "public"."organizations" FROM "nexacrm_app";--> statement-breakpoint
GRANT UPDATE ("name", "slug", "status") ON TABLE "public"."organizations" TO "nexacrm_app";--> statement-breakpoint

-- SECURITY DEFINER functions: search temporary objects last.
ALTER FUNCTION "public"."auth_lookup_user_by_email"(text)
  SET search_path = pg_catalog, public, pg_temp;--> statement-breakpoint
ALTER FUNCTION "public"."auth_list_user_organizations"(uuid)
  SET search_path = pg_catalog, public, pg_temp;--> statement-breakpoint

-- Future tables: no automatic access. Each migration that creates a table must enable and
-- force RLS, add policies, and grant only the privileges the API needs.
ALTER DEFAULT PRIVILEGES FOR ROLE "nexacrm_migrator" IN SCHEMA "public"
  REVOKE ALL ON TABLES FROM "nexacrm_app";--> statement-breakpoint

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
    RAISE EXCEPTION '0003 verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE '0003 verification passed';
END;
$$;
