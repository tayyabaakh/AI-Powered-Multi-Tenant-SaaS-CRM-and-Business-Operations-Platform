-- Lets a customer be assigned to one member of its organization.
--
-- Runs as `nexacrm_migrator`, after 0005. Needed because the approved permissions let a member
-- edit only the customers assigned to them, and `customers` had nowhere to record that.
--
-- Adds one nullable column, one foreign key, and one index, in the same form as
-- `deals.assigned_to`. The key includes the organization, so PostgreSQL itself refuses someone
-- who is not a member of it. Existing customers stay unassigned. No policy or grant changes:
-- the existing ones on `customers` cover every column.
-- Briefly blocks writes to `customers` and `organization_members`.
-- The final check raises an error on any difference, which undoes everything here.
-- To undo it after a successful run, see db-review/phase4-revert-0006.sql.

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION '0006 must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;--> statement-breakpoint

ALTER TABLE "customers" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint

ALTER TABLE "customers" ADD CONSTRAINT "customers_org_assignee_fk" FOREIGN KEY ("organization_id","assigned_to") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE INDEX "customers_org_assigned_to_idx" ON "customers" USING btree ("organization_id","assigned_to");--> statement-breakpoint

-- Verification. Raises an error that lists every unmet expectation.
DO $$
DECLARE
  v_failures text[] := '{}';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c
     WHERE c.conrelid = 'public.customers'::regclass
       AND c.conname = 'customers_org_assignee_fk'
       AND c.convalidated
       AND pg_get_constraintdef(c.oid) LIKE
         'FOREIGN KEY (organization_id, assigned_to) REFERENCES %organization_members(organization_id, user_id) ON DELETE RESTRICT'
  ) THEN
    v_failures := array_append(v_failures, 'the foreign key is missing or different');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
     WHERE c.oid = 'public.customers'::regclass AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR (SELECT count(*) FROM pg_catalog.pg_policy p
         WHERE p.polrelid = 'public.customers'::regclass) <> 4 THEN
    v_failures := array_append(v_failures, 'RLS on customers must be forced, with four policies');
  END IF;

  IF NOT (has_column_privilege('nexacrm_app', 'public.customers', 'assigned_to', 'SELECT')
      AND has_column_privilege('nexacrm_app', 'public.customers', 'assigned_to', 'INSERT')
      AND has_column_privilege('nexacrm_app', 'public.customers', 'assigned_to', 'UPDATE')) THEN
    v_failures := array_append(v_failures, 'nexacrm_app cannot use customers.assigned_to');
  END IF;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION '0006 verification failed: %', array_to_string(v_failures, '; ');
  END IF;
  RAISE NOTICE '0006 verification passed';
END;
$$;
