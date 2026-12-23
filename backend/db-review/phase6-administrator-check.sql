-- =============================================================================
-- READ-ONLY check before migration 0008, for the administrator of the database (neondb_owner).
-- nexacrm_migrator cannot run it usefully: forced RLS hides all rows from it, and from the check
-- that PostgreSQL makes when 0008 adds its foreign keys.
--
-- Returns counts only, no contents. Expected: 0 everywhere, except in `all_rows`. If not, stop:
-- these rows need a customer, or the customer of their deal, before 0008 can be applied.
-- =============================================================================
BEGIN TRANSACTION READ ONLY;

SELECT 'activities' AS table_name, count(*) AS all_rows,
       count(*) FILTER (WHERE a.customer_id IS NULL) AS without_customer,
       count(*) FILTER (WHERE d.customer_id <> a.customer_id) AS deal_of_other_customer
  FROM public.activities a
  LEFT JOIN public.deals d ON d.organization_id = a.organization_id AND d.id = a.deal_id
UNION ALL
SELECT 'notes', count(*),
       count(*) FILTER (WHERE n.customer_id IS NULL),
       count(*) FILTER (WHERE d.customer_id <> n.customer_id)
  FROM public.notes n
  LEFT JOIN public.deals d ON d.organization_id = n.organization_id AND d.id = n.deal_id;

ROLLBACK;
