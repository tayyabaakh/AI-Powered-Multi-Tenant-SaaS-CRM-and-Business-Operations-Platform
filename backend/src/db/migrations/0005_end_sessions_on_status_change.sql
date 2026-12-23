-- Ends every refresh session of a user in the transaction that changes the user's status.
--
-- Runs as `nexacrm_migrator`, after 0004. The API cannot change `users.status`, so suspending
-- someone always happens outside it, and only the database can react at that moment. Every
-- change of status counts, including back to active: a session that was somehow started in
-- between can then never come back to life either.
--
-- Adds one trigger function, one trigger on `users`, and two policies. `nexacrm_app` gains
-- nothing. No row changes. Creating the trigger briefly blocks writes to `users`.
-- The final check raises an error on any difference, which undoes everything here.
-- To undo it after a successful run, see db-review/phase4-revert-0005.sql.

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION '0005 must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;--> statement-breakpoint

-- FORCE RLS also applies to the owner, which the function below runs as. Like the policies in
-- 0002, these show only the one user that the function names, and nothing at any other time.
CREATE POLICY "refresh_sessions_end_select_migrator_policy"
  ON "refresh_sessions" AS PERMISSIVE FOR SELECT TO "nexacrm_migrator"
  USING ("refresh_sessions"."user_id" = NULLIF(current_setting('app.end_sessions_user_id', true), '')::uuid);--> statement-breakpoint

CREATE POLICY "refresh_sessions_end_update_migrator_policy"
  ON "refresh_sessions" AS PERMISSIVE FOR UPDATE TO "nexacrm_migrator"
  USING ("refresh_sessions"."user_id" = NULLIF(current_setting('app.end_sessions_user_id', true), '')::uuid)
  WITH CHECK ("refresh_sessions"."user_id" = NULLIF(current_setting('app.end_sessions_user_id', true), '')::uuid
    AND "refresh_sessions"."revoked_at" IS NOT NULL);--> statement-breakpoint

CREATE FUNCTION "public"."end_sessions_on_status_change"()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.end_sessions_user_id', NEW."id"::text, true);
  UPDATE "public"."refresh_sessions" s
     SET "revoked_at" = clock_timestamp(), "revoke_reason" = 'user_inactive'
   WHERE s."user_id" = NEW."id" AND s."revoked_at" IS NULL;
  PERFORM set_config('app.end_sessions_user_id', '', true);
  RETURN NULL;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."end_sessions_on_status_change"() FROM PUBLIC, "nexacrm_app";--> statement-breakpoint

CREATE TRIGGER "users_end_sessions_on_status_change_trg"
  AFTER UPDATE ON "public"."users"
  FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION "public"."end_sessions_on_status_change"();--> statement-breakpoint

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_function constant regprocedure := 'public.end_sessions_on_status_change()'::regprocedure;
  v_failures text[] := '{}';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
     WHERE p.oid = v_function
       AND p.prosecdef
       AND p.proowner = 'nexacrm_migrator'::regrole
       AND 'search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig)
  ) THEN
    v_failures := array_append(v_failures, 'the function has an unexpected definition');
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
     CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS acl
     WHERE p.oid = v_function AND acl.grantee <> p.proowner
  ) THEN
    v_failures := array_append(v_failures, 'the function is executable by another role');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
     WHERE t.tgrelid = 'public.users'::regclass
       AND t.tgfoid = v_function
       AND t.tgenabled = 'O'
       AND t.tgtype = 17  -- row level, after update
  ) THEN
    v_failures := array_append(v_failures, 'the trigger on users is missing or disabled');
  END IF;

  IF (SELECT count(*) FROM pg_catalog.pg_policy p
       WHERE p.polrelid = 'public.refresh_sessions'::regclass) <> 7
     OR (SELECT count(*) FROM pg_catalog.pg_policy p
          WHERE p.polrelid = 'public.refresh_sessions'::regclass
            AND p.polroles = ARRAY['nexacrm_migrator'::regrole::oid]
            AND p.polcmd IN ('r', 'w')
            AND pg_get_expr(p.polqual, p.polrelid) LIKE '%app.end_sessions_user_id%') <> 2 THEN
    v_failures := array_append(v_failures, 'unexpected policies on refresh_sessions');
  END IF;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION '0005 verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE '0005 verification passed';
END;
$$;
