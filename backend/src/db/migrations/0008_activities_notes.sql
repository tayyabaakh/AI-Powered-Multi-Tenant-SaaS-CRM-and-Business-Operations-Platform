-- Completes `activities` (status, priority, contact, last change) and `notes` (title), which exist
-- since 0000 but were never used by the API.
--
-- Runs as `nexacrm_migrator` on PostgreSQL 15 or later, after 0007. Written by hand from what
-- Drizzle Kit generates, with these deliberate differences:
-- - The activity type `demo` becomes `meeting`. Drizzle Kit's version fails if a row still has it.
-- - Existing activities with a completion date become completed, and count as last changed when
--   they were created, with ALTER COLUMN ... USING. An UPDATE would find no rows, because RLS also
--   filters the owner.
-- - Deleting a contact clears only `contact_id`. A plain SET NULL would clear the organization.
-- - `updated_at` gets the trigger that all other tables have, and a final check raises an error on
--   any difference.
--
-- Every activity and note needs a customer from now on. If a row has none, this fails and changes
-- nothing. It cannot notice an old row that names a deal of another customer: forced RLS hides the
-- rows from the check that PostgreSQL makes for a new foreign key. Before running this in
-- production, look for such rows as an administrator, with db-review/phase6-administrator-check.sql.
--
-- Blocks `activities` and `notes` completely, and writes to `deals` and `contacts`, until it ends.
-- To undo it after a successful run, see db-review/phase6-revert-0008.sql.

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION '0008 must run as nexacrm_migrator, not %', current_user;
  END IF;
  IF current_setting('server_version_num')::int < 150000 THEN
    RAISE EXCEPTION '0008 needs PostgreSQL 15 or later';
  END IF;
END;
$$;--> statement-breakpoint

CREATE TYPE "public"."activity_priority" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."activity_status" AS ENUM('pending', 'completed', 'cancelled');--> statement-breakpoint

ALTER TYPE "public"."activity_type" RENAME TO "activity_type_before_0008";--> statement-breakpoint
CREATE TYPE "public"."activity_type" AS ENUM('task', 'call', 'meeting', 'follow_up', 'email');--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "type" SET DATA TYPE "public"."activity_type"
  USING (CASE "type"::text WHEN 'demo' THEN 'meeting' ELSE "type"::text END)::"public"."activity_type";--> statement-breakpoint
DROP TYPE "public"."activity_type_before_0008";--> statement-breakpoint

ALTER TABLE "activities" ALTER COLUMN "customer_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "status" "activity_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "priority" "activity_priority" DEFAULT 'medium' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "activities"
  ALTER COLUMN "status" SET DATA TYPE "public"."activity_status" USING (CASE
    WHEN "completed_at" IS NOT NULL THEN 'completed' ELSE 'pending' END)::"public"."activity_status",
  ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "created_at";--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_completed_consistent_chk" CHECK (("activities"."status" = 'completed') = ("activities"."completed_at" IS NOT NULL));--> statement-breakpoint

ALTER TABLE "notes" ALTER COLUMN "customer_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "title" varchar(200);--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_title_not_empty_chk" CHECK (btrim("notes"."title") <> '');--> statement-breakpoint

ALTER TABLE "deals" ADD CONSTRAINT "deals_org_customer_id_uq" UNIQUE("organization_id","customer_id","id");--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_org_customer_deal_fk" FOREIGN KEY ("organization_id","customer_id","deal_id") REFERENCES "public"."deals"("organization_id","customer_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_org_customer_contact_fk" FOREIGN KEY ("organization_id","customer_id","contact_id") REFERENCES "public"."contacts"("organization_id","customer_id","id") ON DELETE SET NULL ("contact_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_org_customer_deal_fk" FOREIGN KEY ("organization_id","customer_id","deal_id") REFERENCES "public"."deals"("organization_id","customer_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "activities_org_status_due_idx" ON "activities" USING btree ("organization_id","status","due_date");--> statement-breakpoint

CREATE TRIGGER "activities_set_updated_at_trg"
BEFORE UPDATE ON "activities"
FOR EACH ROW
EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_failures text[] := '{}';
  v_check record;
BEGIN
  IF enum_range(NULL::public.activity_type)::text <> '{task,call,meeting,follow_up,email}'
     OR enum_range(NULL::public.activity_status)::text <> '{pending,completed,cancelled}'
     OR enum_range(NULL::public.activity_priority)::text <> '{low,medium,high}' THEN
    v_failures := array_append(v_failures, 'the activity types, statuses or priorities are different');
  END IF;

  FOR v_check IN
    SELECT * FROM (VALUES
      ('public.deals', 'deals_org_customer_id_uq', 'UNIQUE (organization_id, customer_id, id)'),
      ('public.activities', 'activities_org_customer_fk',
        'FOREIGN KEY (organization_id, customer_id) REFERENCES %customers(organization_id, id) ON DELETE CASCADE'),
      ('public.activities', 'activities_org_customer_deal_fk',
        'FOREIGN KEY (organization_id, customer_id, deal_id) REFERENCES %deals(organization_id, customer_id, id) ON UPDATE CASCADE ON DELETE CASCADE'),
      ('public.activities', 'activities_org_customer_contact_fk',
        'FOREIGN KEY (organization_id, customer_id, contact_id) REFERENCES %contacts(organization_id, customer_id, id) ON DELETE SET NULL (contact_id)'),
      ('public.activities', 'activities_org_assignee_fk',
        'FOREIGN KEY (organization_id, assigned_to) REFERENCES %organization_members(organization_id, user_id) ON DELETE RESTRICT'),
      ('public.activities', 'activities_completed_consistent_chk', 'CHECK %'),
      ('public.notes', 'notes_org_customer_fk',
        'FOREIGN KEY (organization_id, customer_id) REFERENCES %customers(organization_id, id) ON DELETE CASCADE'),
      ('public.notes', 'notes_org_customer_deal_fk',
        'FOREIGN KEY (organization_id, customer_id, deal_id) REFERENCES %deals(organization_id, customer_id, id) ON UPDATE CASCADE ON DELETE CASCADE'),
      ('public.notes', 'notes_org_creator_fk',
        'FOREIGN KEY (organization_id, created_by) REFERENCES %organization_members(organization_id, user_id) ON DELETE RESTRICT'),
      ('public.notes', 'notes_title_not_empty_chk', 'CHECK %')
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
    SELECT * FROM (VALUES ('public.activities'), ('public.notes'), ('public.deals'), ('public.contacts'))
      AS expected (table_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
       WHERE c.oid = v_check.table_name::regclass
         AND c.relrowsecurity AND c.relforcerowsecurity
         AND c.relowner = 'nexacrm_migrator'::regrole
    ) OR (SELECT count(*) FROM pg_catalog.pg_policy p
           WHERE p.polrelid = v_check.table_name::regclass) <> 4 THEN
      v_failures := array_append(v_failures, format(
        'RLS on %s must be forced, with 4 policies', v_check.table_name));
    END IF;
    IF ARRAY['DELETE', 'INSERT', 'SELECT', 'UPDATE'] IS DISTINCT FROM (
      SELECT array_agg(DISTINCT acl.privilege_type ORDER BY acl.privilege_type)
        FROM pg_catalog.pg_class c
       CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
       WHERE c.oid = v_check.table_name::regclass
         AND acl.grantee IN (0::oid, 'nexacrm_app'::regrole::oid)
    ) THEN
      v_failures := array_append(v_failures, format(
        'nexacrm_app has other privileges than expected on %s', v_check.table_name));
    END IF;
    IF v_check.table_name <> 'public.contacts' AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger t
       WHERE t.tgrelid = v_check.table_name::regclass
         AND t.tgfoid = 'public.set_updated_at()'::regprocedure
         AND t.tgenabled = 'O' AND NOT t.tgisinternal
    ) THEN
      v_failures := array_append(v_failures, format('%s has no updated_at trigger', v_check.table_name));
    END IF;
  END LOOP;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION '0008 verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE '0008 verification passed';
END;
$$;
