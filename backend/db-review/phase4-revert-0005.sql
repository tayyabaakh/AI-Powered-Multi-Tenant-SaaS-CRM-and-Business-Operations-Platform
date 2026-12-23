-- =============================================================================
-- EMERGENCY REVERSAL of migration 0005. Run as nexacrm_migrator, only if 0005 has been applied.
--
-- Afterwards, suspending a user no longer ends their sessions: reactivating the account would
-- bring them back. No row changes. The API keeps working. Must run before
-- phase4-revert-0004.sql, if that is needed as well.
--
-- The Drizzle history will still list 0005 as applied; afterwards, add a new migration that
-- records the reversal. Never delete the history row or edit 0005.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'This reversal must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;

DROP TRIGGER users_end_sessions_on_status_change_trg ON public.users;
DROP FUNCTION public.end_sessions_on_status_change();
DROP POLICY refresh_sessions_end_select_migrator_policy ON public.refresh_sessions;
DROP POLICY refresh_sessions_end_update_migrator_policy ON public.refresh_sessions;

COMMIT;
