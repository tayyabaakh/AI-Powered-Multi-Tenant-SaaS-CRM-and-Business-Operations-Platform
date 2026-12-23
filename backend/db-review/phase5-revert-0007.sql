-- =============================================================================
-- EMERGENCY REVERSAL of migration 0007. Run as nexacrm_migrator, only if 0007 has been applied.
--
-- DELETES DATA: the contact, probability, actual close date and creator of every deal, and the
-- whole history of stage changes. Deals keep their title, customer, value, currency, stage,
-- expected close date and assignee; the first two stages get their old names back.
-- To keep a copy, first save the results of these queries as an administrator. (RLS hides the
-- rows from nexacrm_migrator, so it cannot read them.)
--
--   SELECT organization_id, id, contact_id, probability, actual_close_date, created_by FROM public.deals;
--   SELECT * FROM public.deal_stage_changes;
--
-- Return to an API version from before deal management first: later versions need all of this.
-- Independent of 0004 to 0006, which can stay.
--
-- The Drizzle history will still list 0007 as applied; afterwards, add a new migration that
-- records the reversal. Never delete the history row or edit 0007.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'This reversal must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;

DROP TABLE public.deal_stage_changes;

-- Also removes the checks and foreign keys that 0007 added on these columns.
ALTER TABLE public.deals
  DROP COLUMN contact_id,
  DROP COLUMN probability,
  DROP COLUMN actual_close_date,
  DROP COLUMN created_by;
DROP INDEX public.deals_org_created_at_idx;
ALTER TABLE public.contacts DROP CONSTRAINT contacts_org_customer_id_uq;

ALTER TYPE public.deal_stage RENAME VALUE 'lead' TO 'qualification';
ALTER TYPE public.deal_stage RENAME VALUE 'qualified' TO 'discovery';

COMMIT;
