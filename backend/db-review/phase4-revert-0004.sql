-- =============================================================================
-- EMERGENCY REVERSAL of migration 0004. Run as nexacrm_migrator, only if 0004 has been applied.
--
-- Deletes every refresh session, which signs all users out once their access token expires.
-- No other data is touched. The API version that uses refresh sessions cannot sign users in
-- without this table, so return to the previous API version first. If 0005 has been applied,
-- run phase4-revert-0005.sql before this file.
--
-- The Drizzle history will still list 0004 as applied; afterwards, add a new migration that
-- records the reversal. Never delete the history row or edit 0004.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'This reversal must run as nexacrm_migrator, not %', current_user;
  END IF;
  -- The trigger from 0005 writes to this table. Without the table, it would block every
  -- change of a user's status.
  IF to_regprocedure('public.end_sessions_on_status_change()') IS NOT NULL THEN
    RAISE EXCEPTION 'Run phase4-revert-0005.sql first';
  END IF;
END;
$$;

-- No CASCADE: if anything has come to depend on these, the reversal stops and changes nothing.
DROP TABLE public.refresh_sessions;
DROP TYPE public.session_revoke_reason;

COMMIT;
