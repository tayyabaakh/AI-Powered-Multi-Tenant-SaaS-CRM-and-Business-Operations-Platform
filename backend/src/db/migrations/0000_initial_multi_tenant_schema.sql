CREATE TYPE "public"."activity_type" AS ENUM('call', 'email', 'meeting', 'task', 'demo', 'follow_up');--> statement-breakpoint
CREATE TYPE "public"."customer_status" AS ENUM('lead', 'prospect', 'active', 'inactive', 'churned');--> statement-breakpoint
CREATE TYPE "public"."deal_stage" AS ENUM('qualification', 'discovery', 'proposal', 'negotiation', 'closed_won', 'closed_lost');--> statement-breakpoint
CREATE TYPE "public"."organization_role" AS ENUM('owner', 'admin', 'manager', 'member', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."organization_status" AS ENUM('active', 'suspended', 'archived');--> statement-breakpoint
CREATE TYPE "public"."subscription_plan" AS ENUM('free', 'starter', 'growth', 'enterprise');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('active', 'invited', 'suspended', 'deactivated');--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(160) NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"status" "user_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_name_not_empty_chk" CHECK (btrim("users"."name") <> ''),
	CONSTRAINT "users_email_not_empty_chk" CHECK (btrim("users"."email") <> ''),
	CONSTRAINT "users_email_trimmed_chk" CHECK ("users"."email" = btrim("users"."email")),
	CONSTRAINT "users_password_hash_not_empty_chk" CHECK (btrim("users"."password_hash") <> '')
);
--> statement-breakpoint
CREATE TABLE "organization_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "organization_role" DEFAULT 'member' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_members_org_user_uq" UNIQUE("organization_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "organization_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(160) NOT NULL,
	"slug" varchar(100) NOT NULL,
	"subscription_plan" "subscription_plan" DEFAULT 'free' NOT NULL,
	"status" "organization_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_name_not_empty_chk" CHECK (btrim("organizations"."name") <> ''),
	CONSTRAINT "organizations_slug_format_chk" CHECK ("organizations"."slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);
--> statement-breakpoint
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid,
	"deal_id" uuid,
	"assigned_to" uuid,
	"type" "activity_type" NOT NULL,
	"subject" varchar(200) NOT NULL,
	"description" text,
	"due_date" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activities_subject_not_empty_chk" CHECK (btrim("activities"."subject") <> '')
);
--> statement-breakpoint
ALTER TABLE "activities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"first_name" varchar(100) NOT NULL,
	"last_name" varchar(100) NOT NULL,
	"email" varchar(255),
	"phone" varchar(40),
	"job_title" varchar(140),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_first_name_not_empty_chk" CHECK (btrim("contacts"."first_name") <> ''),
	CONSTRAINT "contacts_last_name_not_empty_chk" CHECK (btrim("contacts"."last_name") <> '')
);
--> statement-breakpoint
ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(180) NOT NULL,
	"email" varchar(255),
	"phone" varchar(40),
	"company" varchar(180),
	"status" "customer_status" DEFAULT 'lead' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "customers_name_not_empty_chk" CHECK (btrim("customers"."name") <> '')
);
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"value" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"stage" "deal_stage" DEFAULT 'qualification' NOT NULL,
	"expected_close_date" date,
	"assigned_to" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deals_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "deals_title_not_empty_chk" CHECK (btrim("deals"."title") <> ''),
	CONSTRAINT "deals_value_non_negative_chk" CHECK ("deals"."value" >= 0),
	CONSTRAINT "deals_currency_iso_chk" CHECK ("deals"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "deals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid,
	"deal_id" uuid,
	"created_by" uuid NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notes_content_not_empty_chk" CHECK (btrim("notes"."content") <> '')
);
--> statement-breakpoint
ALTER TABLE "notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_org_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_org_deal_fk" FOREIGN KEY ("organization_id","deal_id") REFERENCES "public"."deals"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_org_assignee_fk" FOREIGN KEY ("organization_id","assigned_to") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_org_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_org_assignee_fk" FOREIGN KEY ("organization_id","assigned_to") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_org_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_org_deal_fk" FOREIGN KEY ("organization_id","deal_id") REFERENCES "public"."deals"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_org_creator_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uq" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "users_status_idx" ON "users" USING btree ("status");--> statement-breakpoint
CREATE INDEX "organization_members_user_id_idx" ON "organization_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "organization_members_org_role_idx" ON "organization_members" USING btree ("organization_id","role");--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_slug_uq" ON "organizations" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "organizations_status_idx" ON "organizations" USING btree ("status");--> statement-breakpoint
CREATE INDEX "activities_org_customer_idx" ON "activities" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "activities_org_deal_idx" ON "activities" USING btree ("organization_id","deal_id");--> statement-breakpoint
CREATE INDEX "activities_org_assigned_due_idx" ON "activities" USING btree ("organization_id","assigned_to","due_date");--> statement-breakpoint
CREATE INDEX "activities_org_type_idx" ON "activities" USING btree ("organization_id","type");--> statement-breakpoint
CREATE INDEX "contacts_org_customer_idx" ON "contacts" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "contacts_org_email_lower_idx" ON "contacts" USING btree ("organization_id",lower("email"));--> statement-breakpoint
CREATE INDEX "customers_org_status_idx" ON "customers" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "customers_org_email_lower_idx" ON "customers" USING btree ("organization_id",lower("email"));--> statement-breakpoint
CREATE INDEX "customers_org_name_idx" ON "customers" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "customers_org_created_at_idx" ON "customers" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "deals_org_customer_idx" ON "deals" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "deals_org_stage_idx" ON "deals" USING btree ("organization_id","stage");--> statement-breakpoint
CREATE INDEX "deals_org_assigned_to_idx" ON "deals" USING btree ("organization_id","assigned_to");--> statement-breakpoint
CREATE INDEX "deals_org_expected_close_idx" ON "deals" USING btree ("organization_id","expected_close_date");--> statement-breakpoint
CREATE INDEX "notes_org_customer_idx" ON "notes" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "notes_org_deal_idx" ON "notes" USING btree ("organization_id","deal_id");--> statement-breakpoint
CREATE INDEX "notes_org_created_by_idx" ON "notes" USING btree ("organization_id","created_by");--> statement-breakpoint
CREATE INDEX "notes_org_created_at_idx" ON "notes" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE POLICY "organization_members_select_policy" ON "organization_members" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("organization_members"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organization_members_insert_policy" ON "organization_members" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("organization_members"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organization_members_update_policy" ON "organization_members" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("organization_members"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("organization_members"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organization_members_delete_policy" ON "organization_members" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("organization_members"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organizations_select_policy" ON "organizations" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("organizations"."id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organizations_insert_policy" ON "organizations" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("organizations"."id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organizations_update_policy" ON "organizations" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("organizations"."id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("organizations"."id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organizations_delete_policy" ON "organizations" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("organizations"."id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "activities_select_policy" ON "activities" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("activities"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "activities_insert_policy" ON "activities" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("activities"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "activities_update_policy" ON "activities" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("activities"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("activities"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "activities_delete_policy" ON "activities" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("activities"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "contacts_select_policy" ON "contacts" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("contacts"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "contacts_insert_policy" ON "contacts" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("contacts"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "contacts_update_policy" ON "contacts" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("contacts"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("contacts"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "contacts_delete_policy" ON "contacts" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("contacts"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "customers_select_policy" ON "customers" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("customers"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "customers_insert_policy" ON "customers" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("customers"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "customers_update_policy" ON "customers" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("customers"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("customers"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "customers_delete_policy" ON "customers" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("customers"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deals_select_policy" ON "deals" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("deals"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deals_insert_policy" ON "deals" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("deals"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deals_update_policy" ON "deals" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("deals"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("deals"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deals_delete_policy" ON "deals" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("deals"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "notes_select_policy" ON "notes" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("notes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "notes_insert_policy" ON "notes" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("notes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "notes_update_policy" ON "notes" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING ("notes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid) WITH CHECK ("notes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "notes_delete_policy" ON "notes" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING ("notes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);