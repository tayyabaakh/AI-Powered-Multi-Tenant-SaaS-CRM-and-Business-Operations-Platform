-- Custom SQL migration for global `users` table RLS hardening and narrowly scoped
-- SECURITY DEFINER authentication/membership lookup functions.
--
-- Security model:
-- 1. `users` is a global identity table (users can belong to multiple organizations).
--    We enable AND FORCE RLS on `users`, scoping every `nexacrm_app` policy strictly
--    to `id = NULLIF(current_setting('app.current_user_id', true), '')::uuid`.
-- 2. Column-level protection: `nexacrm_app` CANNOT directly `SELECT password_hash`
--    from `public.users`. Login verification uses `public.auth_lookup_user_by_email()`.
-- 3. `public.auth_lookup_user_by_email(p_email)` sets a transaction-local lookup
--    value (`app.auth_lookup_email`) matching the single normalized email and returns
--    at most one row.
-- 4. `public.auth_list_user_organizations(p_user_id)` verifies inside SQL that
--    `p_user_id` equals the transaction-local `app.current_user_id`, then returns
--    only organizations where that user holds a membership.
-- 5. No `USING (true)` or `WITH CHECK (true)` policies are used anywhere — even the
--    `nexacrm_migrator` policies used inside SECURITY DEFINER functions are scoped.

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "users_select_self_policy"
  ON "users" AS PERMISSIVE FOR SELECT TO "nexacrm_app"
  USING ("users"."id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);--> statement-breakpoint

CREATE POLICY "users_insert_self_policy"
  ON "users" AS PERMISSIVE FOR INSERT TO "nexacrm_app"
  WITH CHECK ("users"."id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);--> statement-breakpoint

CREATE POLICY "users_update_self_policy"
  ON "users" AS PERMISSIVE FOR UPDATE TO "nexacrm_app"
  USING ("users"."id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("users"."id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);--> statement-breakpoint

CREATE POLICY "users_delete_self_policy"
  ON "users" AS PERMISSIVE FOR DELETE TO "nexacrm_app"
  USING ("users"."id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);--> statement-breakpoint

-- Scoped SELECT policies for `nexacrm_migrator` so SECURITY DEFINER functions work
-- cleanly even with FORCE ROW LEVEL SECURITY enabled on every table.
CREATE POLICY "users_auth_lookup_migrator_policy"
  ON "users" AS PERMISSIVE FOR SELECT TO "nexacrm_migrator"
  USING (lower("users"."email") = NULLIF(current_setting('app.auth_lookup_email', true), ''));--> statement-breakpoint

CREATE POLICY "organization_members_user_list_migrator_policy"
  ON "organization_members" AS PERMISSIVE FOR SELECT TO "nexacrm_migrator"
  USING ("organization_members"."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);--> statement-breakpoint

CREATE POLICY "organizations_user_list_migrator_policy"
  ON "organizations" AS PERMISSIVE FOR SELECT TO "nexacrm_migrator"
  USING (
    EXISTS (
      SELECT 1
      FROM "public"."organization_members" om
      WHERE om."organization_id" = "organizations"."id"
        AND om."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  );--> statement-breakpoint

-- Column-level restriction: prevent direct SELECT of `password_hash` by `nexacrm_app`.
REVOKE SELECT ON TABLE "users" FROM "nexacrm_app";--> statement-breakpoint
GRANT SELECT ("id", "name", "email", "status", "created_at", "updated_at")
  ON TABLE "users" TO "nexacrm_app";--> statement-breakpoint

-- Narrowly scoped login lookup function (returns at most 1 row for exact email).
CREATE OR REPLACE FUNCTION "public"."auth_lookup_user_by_email"(p_email text)
RETURNS TABLE (
  "id" uuid,
  "name" varchar(160),
  "email" varchar(255),
  "password_hash" text,
  "status" "public"."user_status"
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_normalized text;
BEGIN
  v_normalized := lower(btrim(COALESCE(p_email, '')));
  IF v_normalized = '' THEN
    RETURN;
  END IF;

  PERFORM set_config('app.auth_lookup_email', v_normalized, true);

  RETURN QUERY
  SELECT u."id", u."name", u."email", u."password_hash", u."status"
  FROM "public"."users" u
  WHERE lower(u."email") = v_normalized
  LIMIT 1;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."auth_lookup_user_by_email"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."auth_lookup_user_by_email"(text) TO "nexacrm_app";--> statement-breakpoint

-- Narrowly scoped organization listing for the authenticated user only.
CREATE OR REPLACE FUNCTION "public"."auth_list_user_organizations"(p_user_id uuid)
RETURNS TABLE (
  "organization_id" uuid,
  "name" varchar(160),
  "slug" varchar(100),
  "subscription_plan" "public"."subscription_plan",
  "status" "public"."organization_status",
  "role" "public"."organization_role",
  "joined_at" timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_current_user uuid;
BEGIN
  v_current_user := NULLIF(current_setting('app.current_user_id', true), '')::uuid;
  IF v_current_user IS NULL OR p_user_id IS NULL OR p_user_id <> v_current_user THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    o."id" AS "organization_id",
    o."name",
    o."slug",
    o."subscription_plan",
    o."status",
    om."role",
    om."joined_at"
  FROM "public"."organization_members" om
  INNER JOIN "public"."organizations" o ON o."id" = om."organization_id"
  WHERE om."user_id" = v_current_user
  ORDER BY om."joined_at" ASC;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."auth_list_user_organizations"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."auth_list_user_organizations"(uuid) TO "nexacrm_app";
