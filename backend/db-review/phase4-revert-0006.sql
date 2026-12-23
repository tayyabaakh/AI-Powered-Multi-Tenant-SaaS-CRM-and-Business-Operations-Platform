-- =============================================================================
-- EMERGENCY REVERSAL of migration 0006. Run as nexacrm_migrator, only if 0006 has been applied.
--
-- DELETES DATA: which member each customer is assigned to. No other value changes. To keep a
-- copy, first save the result of the query below as an administrator. (RLS hides the rows
-- from nexacrm_migrator, so it cannot read them.)
--
--   SELECT organization_id, id, assigned_to FROM public.customers WHERE assigned_to IS NOT NULL;
--
-- Return to an API version from before customer management first: later versions need the column.
-- Independent of 0004 and 0005, which can stay.
--
-- The Drizzle history will still list 0006 as applied; afterwards, add a new migration that
-- records the reversal. Never delete the history row or edit 0006.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'This reversal must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;

-- Also removes customers_org_assignee_fk and customers_org_assigned_to_idx, which depend on it.
ALTER TABLE public.customers DROP COLUMN assigned_to;

COMMIT;
