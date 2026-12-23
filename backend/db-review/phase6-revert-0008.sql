-- =============================================================================
-- EMERGENCY REVERSAL of migration 0008. Run as nexacrm_migrator, only if 0008 has been applied.
--
-- DELETES DATA: the contact, priority, status and last change of every activity, and the title of
-- every note. Completed activities keep their completion date; cancelled ones look open again.
-- Former demos stay meetings. To keep a copy, first save the results of these queries as an
-- administrator. (RLS hides the rows from nexacrm_migrator, so it cannot read them.)
--
--   SELECT organization_id, id, contact_id, status, priority, updated_at FROM public.activities;
--   SELECT organization_id, id, title FROM public.notes;
--
-- Return to an API version from before activities and notes first: later versions need all of this.
-- Must run before phase5-revert-0007.sql, if that is needed too.
--
-- The Drizzle history will still list 0008 as applied; afterwards, add a new migration that
-- records the reversal. Never delete the history row or edit 0008.
-- =============================================================================
BEGIN;

DO $$
BEGIN
  IF current_user <> 'nexacrm_migrator' THEN
    RAISE EXCEPTION 'This reversal must run as nexacrm_migrator, not %', current_user;
  END IF;
END;
$$;

DROP TRIGGER activities_set_updated_at_trg ON public.activities;
ALTER TABLE public.activities
  DROP CONSTRAINT activities_org_customer_deal_fk,
  DROP CONSTRAINT activities_org_customer_contact_fk,
  DROP CONSTRAINT activities_completed_consistent_chk;
DROP INDEX public.activities_org_status_due_idx;
ALTER TABLE public.activities
  DROP COLUMN contact_id,
  DROP COLUMN status,
  DROP COLUMN priority,
  DROP COLUMN updated_at,
  ALTER COLUMN customer_id DROP NOT NULL;
DROP TYPE public.activity_status;
DROP TYPE public.activity_priority;

ALTER TYPE public.activity_type RENAME TO activity_type_from_0008;
CREATE TYPE public.activity_type AS ENUM ('call', 'email', 'meeting', 'task', 'demo', 'follow_up');
ALTER TABLE public.activities ALTER COLUMN type SET DATA TYPE public.activity_type
  USING type::text::public.activity_type;
DROP TYPE public.activity_type_from_0008;

ALTER TABLE public.notes
  DROP CONSTRAINT notes_org_customer_deal_fk,
  DROP COLUMN title,
  ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE public.deals DROP CONSTRAINT deals_org_customer_id_uq;

COMMIT;
