-- Refresh sessions: one row per issued refresh token, storing only its SHA-256 hash.
--
-- Runs as `nexacrm_migrator`. Adds one type and one table; no existing object or row changes.
-- The part after the policies is written by hand because Drizzle Kit does not generate it:
-- FORCE RLS, least-privilege grants, and a final check that raises an error on any difference.
-- Drizzle applies the migration in one transaction, so a failed check undoes everything here.
-- To undo it after a successful run, see db-review/phase4-revert-0004.sql.

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION '0004 must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;--> statement-breakpoint
CREATE TYPE "public"."session_revoke_reason" AS ENUM('logout', 'token_reuse', 'replaced', 'user_inactive');--> statement-breakpoint
CREATE TABLE "refresh_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"family_expires_at" timestamp with time zone NOT NULL,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoke_reason" "session_revoke_reason",
	CONSTRAINT "refresh_sessions_token_hash_chk" CHECK ("refresh_sessions"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "refresh_sessions_expiry_chk" CHECK ("refresh_sessions"."expires_at" > "refresh_sessions"."created_at" AND "refresh_sessions"."expires_at" <= "refresh_sessions"."family_expires_at"),
	CONSTRAINT "refresh_sessions_revoke_reason_chk" CHECK (("refresh_sessions"."revoked_at" IS NULL) = ("refresh_sessions"."revoke_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "refresh_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refresh_sessions" ADD CONSTRAINT "refresh_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "refresh_sessions_token_hash_uq" ON "refresh_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "refresh_sessions_family_active_uq" ON "refresh_sessions" USING btree ("family_id") WHERE "refresh_sessions"."rotated_at" IS NULL AND "refresh_sessions"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "refresh_sessions_user_family_idx" ON "refresh_sessions" USING btree ("user_id","family_id");--> statement-breakpoint
CREATE POLICY "refresh_sessions_select_own_policy" ON "refresh_sessions" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("refresh_sessions"."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "refresh_sessions_select_by_token_policy" ON "refresh_sessions" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("refresh_sessions"."token_hash" = NULLIF(current_setting('app.refresh_token_hash', true), ''));--> statement-breakpoint
CREATE POLICY "refresh_sessions_insert_policy" ON "refresh_sessions" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("refresh_sessions"."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid AND "refresh_sessions"."rotated_at" IS NULL AND "refresh_sessions"."revoked_at" IS NULL);--> statement-breakpoint
CREATE POLICY "refresh_sessions_update_policy" ON "refresh_sessions" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("refresh_sessions"."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid AND "refresh_sessions"."revoked_at" IS NULL) WITH CHECK ("refresh_sessions"."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid AND ("refresh_sessions"."rotated_at" IS NOT NULL OR "refresh_sessions"."revoked_at" IS NOT NULL));--> statement-breakpoint
CREATE POLICY "refresh_sessions_delete_expired_policy" ON "refresh_sessions" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("refresh_sessions"."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid AND "refresh_sessions"."family_expires_at" < now());--> statement-breakpoint

ALTER TABLE "refresh_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Migration 0003 removed automatic access to new tables, so only these privileges exist.
-- The API can store a token hash but never read one, and can change only the end of a token.
REVOKE ALL ON TABLE "public"."refresh_sessions" FROM PUBLIC, "nexacrm_app";--> statement-breakpoint
GRANT INSERT, DELETE ON TABLE "public"."refresh_sessions" TO "nexacrm_app";--> statement-breakpoint
GRANT SELECT ("id", "family_id", "user_id", "created_at", "expires_at", "family_expires_at", "rotated_at", "revoked_at", "revoke_reason")
  ON TABLE "public"."refresh_sessions" TO "nexacrm_app";--> statement-breakpoint
GRANT UPDATE ("rotated_at", "revoked_at", "revoke_reason")
  ON TABLE "public"."refresh_sessions" TO "nexacrm_app";--> statement-breakpoint

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_table constant regclass := 'public.refresh_sessions'::regclass;
  v_failures text[] := '{}';
  v_check record;
  v_actual text[];
BEGIN
  IF NOT (SELECT c.relrowsecurity AND c.relforcerowsecurity AND c.relowner = 'nexacrm_migrator'::regrole
            FROM pg_catalog.pg_class c WHERE c.oid = v_table) THEN
    v_failures := array_append(v_failures, 'RLS must be enabled and forced, with owner nexacrm_migrator');
  END IF;

  -- Column privileges must match exactly: nothing missing and nothing extra.
  FOR v_check IN
    SELECT * FROM (VALUES
      ('SELECT', ARRAY['created_at', 'expires_at', 'family_expires_at', 'family_id', 'id',
                       'revoke_reason', 'revoked_at', 'rotated_at', 'user_id']),
      ('UPDATE', ARRAY['revoke_reason', 'revoked_at', 'rotated_at'])
    ) AS expected (privilege, column_names)
  LOOP
    SELECT COALESCE(array_agg(a.attname::text), '{}')
      INTO v_actual
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_table AND a.attnum > 0 AND NOT a.attisdropped
       AND has_column_privilege('nexacrm_app', a.attrelid, a.attnum, v_check.privilege);
    IF NOT (v_actual @> v_check.column_names AND v_actual <@ v_check.column_names) THEN
      v_failures := array_append(v_failures, format(
        '%s columns are %s, expected %s', v_check.privilege, v_actual, v_check.column_names));
    END IF;
  END LOOP;

  -- Table privileges: only these two, only for nexacrm_app, and not passed on to others.
  SELECT COALESCE(array_agg(format('%s %s%s', acl.grantee::regrole, acl.privilege_type,
           CASE WHEN acl.is_grantable THEN ' with grant option' ELSE '' END)), '{}')
    INTO v_actual
    FROM pg_catalog.pg_class c
   CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
   WHERE c.oid = v_table AND acl.grantee <> c.relowner;
  IF NOT (v_actual @> ARRAY['nexacrm_app INSERT', 'nexacrm_app DELETE']
          AND v_actual <@ ARRAY['nexacrm_app INSERT', 'nexacrm_app DELETE']) THEN
    v_failures := array_append(v_failures, format('table privileges are %s', v_actual));
  END IF;

  -- Exactly the five policies above, all for nexacrm_app only.
  SELECT COALESCE(array_agg(p.polname::text), '{}')
    INTO v_actual
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = v_table AND p.polpermissive
     AND p.polroles = ARRAY['nexacrm_app'::regrole::oid];
  IF cardinality(v_actual) <> 5
     OR (SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid = v_table) <> 5 THEN
    v_failures := array_append(v_failures, format('unexpected policies: %s', v_actual));
  END IF;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION '0004 verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE '0004 verification passed';
END;
$$;
