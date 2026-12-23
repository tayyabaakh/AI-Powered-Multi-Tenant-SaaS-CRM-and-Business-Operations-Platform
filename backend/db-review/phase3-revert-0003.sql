-- =============================================================================
-- EMERGENCY REVERSAL of migration 0003. Run as nexacrm_migrator, only if 0003 has been applied
-- and breaks the API. Restores the privileges and settings from migrations 0001 and 0002.
--
-- Changes privileges only, so no data is lost. The Drizzle history will still list 0003 as
-- applied; afterwards, add a new migration that records the reversal. Never delete the
-- history row or edit 0003.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'This reversal must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;

-- Removing UPDATE from the table also removes the column-level grants.
REVOKE UPDATE ON TABLE public.users, public.organizations FROM nexacrm_app;
GRANT UPDATE, DELETE ON TABLE
  public.users, public.organization_members, public.organizations TO nexacrm_app;

ALTER FUNCTION public.auth_lookup_user_by_email(text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.auth_list_user_organizations(uuid) SET search_path = pg_catalog, public;

-- Affects only tables created after this statement.
ALTER DEFAULT PRIVILEGES FOR ROLE nexacrm_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexacrm_app;

COMMIT;
