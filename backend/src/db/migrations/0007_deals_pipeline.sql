-- Turns `deals` into the sales pipeline: new stage names, contact, probability, close date,
-- creator, and an append-only history of stage changes.
--
-- Runs as `nexacrm_migrator` on PostgreSQL 15 or later, after 0006. Written by hand from what
-- Drizzle Kit generates, with these deliberate differences:
-- - The first two stages are renamed (qualification to lead, discovery to qualified). Drizzle Kit
--   would replace the type, which fails if any deal still has an old name.
-- - Existing deals get a probability, and closed ones a close date (the day of their last change),
--   with ALTER COLUMN ... USING. An UPDATE would find no rows, because RLS also filters the owner.
-- - Two foreign keys clear only their own column. A plain SET NULL would clear the organization.
-- - FORCE RLS, least-privilege grants, and a final check that raises an error on any difference.
--
-- Blocks `deals` completely, and writes to `contacts` and `organization_members`, until it ends.
-- To undo it after a successful run, see db-review/phase5-revert-0007.sql.

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION '0007 must run as nexacrm_migrator, not %', current_user;
  END IF;
  IF current_setting('server_version_num')::int < 150000 THEN
    RAISE EXCEPTION '0007 needs PostgreSQL 15 or later';
  END IF;
END;
$$;--> statement-breakpoint

ALTER TYPE "public"."deal_stage" RENAME VALUE 'qualification' TO 'lead';--> statement-breakpoint
ALTER TYPE "public"."deal_stage" RENAME VALUE 'discovery' TO 'qualified';--> statement-breakpoint

ALTER TABLE "deals" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "probability" smallint DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "actual_close_date" date;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "created_by" uuid;--> statement-breakpoint

ALTER TABLE "deals"
  ALTER COLUMN "probability" SET DATA TYPE smallint USING (CASE "stage"
    WHEN 'lead' THEN 10 WHEN 'qualified' THEN 25 WHEN 'proposal' THEN 50
    WHEN 'negotiation' THEN 75 WHEN 'closed_won' THEN 100 ELSE 0 END),
  ALTER COLUMN "actual_close_date" SET DATA TYPE date USING (CASE
    WHEN "stage" IN ('closed_won', 'closed_lost') THEN ("updated_at" AT TIME ZONE 'UTC')::date END);--> statement-breakpoint

ALTER TABLE "deals" ADD CONSTRAINT "deals_probability_range_chk" CHECK ("deals"."probability" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_closed_consistent_chk" CHECK (CASE "deals"."stage" WHEN 'closed_won' THEN "deals"."probability" = 100 AND "deals"."actual_close_date" IS NOT NULL WHEN 'closed_lost' THEN "deals"."probability" = 0 AND "deals"."actual_close_date" IS NOT NULL ELSE "deals"."actual_close_date" IS NULL END);--> statement-breakpoint

ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_customer_id_uq" UNIQUE("organization_id","customer_id","id");--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_org_customer_contact_fk" FOREIGN KEY ("organization_id","customer_id","contact_id") REFERENCES "public"."contacts"("organization_id","customer_id","id") ON DELETE SET NULL ("contact_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_org_creator_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE SET NULL ("created_by") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deals_org_created_at_idx" ON "deals" USING btree ("organization_id","created_at");--> statement-breakpoint

CREATE TABLE "deal_stage_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"from_stage" "deal_stage",
	"to_stage" "deal_stage" NOT NULL,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_stage_changes_different_chk" CHECK ("deal_stage_changes"."from_stage" IS DISTINCT FROM "deal_stage_changes"."to_stage")
);--> statement-breakpoint
ALTER TABLE "deal_stage_changes" ADD CONSTRAINT "deal_stage_changes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_stage_changes" ADD CONSTRAINT "deal_stage_changes_org_deal_fk" FOREIGN KEY ("organization_id","deal_id") REFERENCES "public"."deals"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_stage_changes" ADD CONSTRAINT "deal_stage_changes_org_member_fk" FOREIGN KEY ("organization_id","changed_by") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE SET NULL ("changed_by") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_stage_changes_org_deal_idx" ON "deal_stage_changes" USING btree ("organization_id","deal_id","changed_at");--> statement-breakpoint
CREATE POLICY "deal_stage_changes_select_policy" ON "deal_stage_changes" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING ("deal_stage_changes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deal_stage_changes_insert_policy" ON "deal_stage_changes" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK ("deal_stage_changes"."organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "deal_stage_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deal_stage_changes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Migration 0003 removed automatic access to new tables, so only these privileges exist.
-- The API can add and read history, never change or delete it.
REVOKE ALL ON TABLE "public"."deal_stage_changes" FROM PUBLIC, "nexacrm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "public"."deal_stage_changes" TO "nexacrm_app";--> statement-breakpoint

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_failures text[] := '{}';
  v_check record;
BEGIN
  IF enum_range(NULL::public.deal_stage)::text
     <> '{lead,qualified,proposal,negotiation,closed_won,closed_lost}' THEN
    v_failures := array_append(v_failures, 'the stages are different');
  END IF;

  FOR v_check IN
    SELECT * FROM (VALUES
      ('public.contacts', 'contacts_org_customer_id_uq', 'UNIQUE (organization_id, customer_id, id)'),
      ('public.deals', 'deals_org_customer_contact_fk',
        'FOREIGN KEY (organization_id, customer_id, contact_id) REFERENCES %contacts(organization_id, customer_id, id) ON DELETE SET NULL (contact_id)'),
      ('public.deals', 'deals_org_creator_fk',
        'FOREIGN KEY (organization_id, created_by) REFERENCES %organization_members(organization_id, user_id) ON DELETE SET NULL (created_by)'),
      ('public.deals', 'deals_org_customer_fk',
        'FOREIGN KEY (organization_id, customer_id) REFERENCES %customers(organization_id, id) ON DELETE RESTRICT'),
      ('public.deals', 'deals_org_assignee_fk',
        'FOREIGN KEY (organization_id, assigned_to) REFERENCES %organization_members(organization_id, user_id) ON DELETE RESTRICT'),
      ('public.deals', 'deals_probability_range_chk', 'CHECK %'),
      ('public.deals', 'deals_closed_consistent_chk', 'CHECK %'),
      ('public.deal_stage_changes', 'deal_stage_changes_org_deal_fk',
        'FOREIGN KEY (organization_id, deal_id) REFERENCES %deals(organization_id, id) ON DELETE CASCADE'),
      ('public.deal_stage_changes', 'deal_stage_changes_org_member_fk',
        'FOREIGN KEY (organization_id, changed_by) REFERENCES %organization_members(organization_id, user_id) ON DELETE SET NULL (changed_by)')
    ) AS expected (table_name, constraint_name, definition)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint c
       WHERE c.conrelid = v_check.table_name::regclass
         AND c.conname = v_check.constraint_name
         AND c.convalidated
         AND pg_get_constraintdef(c.oid) LIKE v_check.definition
    ) THEN
      v_failures := array_append(v_failures, format('%s is missing or different', v_check.constraint_name));
    END IF;
  END LOOP;

  FOR v_check IN
    SELECT * FROM (VALUES
      ('public.contacts', 4, ARRAY['DELETE', 'INSERT', 'SELECT', 'UPDATE']),
      ('public.deals', 4, ARRAY['DELETE', 'INSERT', 'SELECT', 'UPDATE']),
      ('public.deal_stage_changes', 2, ARRAY['INSERT', 'SELECT'])
    ) AS expected (table_name, policies, privileges)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
       WHERE c.oid = v_check.table_name::regclass
         AND c.relrowsecurity AND c.relforcerowsecurity
         AND c.relowner = 'nexacrm_migrator'::regrole
    ) OR (SELECT count(*) FROM pg_catalog.pg_policy p
           WHERE p.polrelid = v_check.table_name::regclass) <> v_check.policies THEN
      v_failures := array_append(v_failures, format(
        'RLS on %s must be forced, with %s policies', v_check.table_name, v_check.policies));
    END IF;
    IF v_check.privileges IS DISTINCT FROM (
      SELECT array_agg(DISTINCT acl.privilege_type ORDER BY acl.privilege_type)
        FROM pg_catalog.pg_class c
       CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
       WHERE c.oid = v_check.table_name::regclass
         AND acl.grantee IN (0::oid, 'nexacrm_app'::regrole::oid)
    ) THEN
      v_failures := array_append(v_failures, format(
        'nexacrm_app has other privileges than expected on %s', v_check.table_name));
    END IF;
  END LOOP;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION '0007 verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE '0007 verification passed';
END;
$$;
