-- Custom SQL migration for PostgreSQL security features not emitted by Drizzle Kit 0.30.x:
-- 1. FORCE ROW LEVEL SECURITY on all 7 tenant-scoped tables.
-- 2. Least-privilege schema and table DML grants for the runtime role (`nexacrm_app`).
-- 3. Default privileges for future tables created by `nexacrm_migrator`.
-- 4. Automatic `updated_at` trigger function and triggers.
--
-- Note: `users` is a global identity table (users can belong to multiple organizations
-- via `organization_members`), so it intentionally has no `organization_id` column or
-- tenant-scoped RLS policy yet. Auth-phase (Phase 2C) will harden `users` lookups.
-- Migration role (`nexacrm_migrator`) owns all tables created in 0000.

ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_members" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contacts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

REVOKE CREATE ON SCHEMA "public" FROM "nexacrm_app";--> statement-breakpoint
GRANT USAGE ON SCHEMA "public" TO "nexacrm_app";--> statement-breakpoint

REVOKE ALL ON TABLE
  "organizations",
  "users",
  "organization_members",
  "customers",
  "contacts",
  "deals",
  "activities",
  "notes"
FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON TABLE
  "organizations",
  "users",
  "organization_members",
  "customers",
  "contacts",
  "deals",
  "activities",
  "notes"
FROM "nexacrm_app";--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "organizations",
  "users",
  "organization_members",
  "customers",
  "contacts",
  "deals",
  "activities",
  "notes"
TO "nexacrm_app";--> statement-breakpoint

ALTER DEFAULT PRIVILEGES IN SCHEMA "public" REVOKE ALL ON TABLES FROM "nexacrm_app";--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "nexacrm_app";--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."set_updated_at"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."set_updated_at"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."set_updated_at"() TO "nexacrm_app";--> statement-breakpoint

CREATE TRIGGER "organizations_set_updated_at_trg"
BEFORE UPDATE ON "organizations"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

CREATE TRIGGER "users_set_updated_at_trg"
BEFORE UPDATE ON "users"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

CREATE TRIGGER "customers_set_updated_at_trg"
BEFORE UPDATE ON "customers"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

CREATE TRIGGER "contacts_set_updated_at_trg"
BEFORE UPDATE ON "contacts"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

CREATE TRIGGER "deals_set_updated_at_trg"
BEFORE UPDATE ON "deals"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

CREATE TRIGGER "notes_set_updated_at_trg"
BEFORE UPDATE ON "notes"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();
