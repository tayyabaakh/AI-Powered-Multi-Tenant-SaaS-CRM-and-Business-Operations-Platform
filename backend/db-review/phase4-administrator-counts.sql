-- =============================================================================
-- READ-ONLY row counts, for the administrator of the database (neondb_owner), in the Neon SQL
-- Editor. Run it before 0004 and again after 0008, and compare: every line must be the same.
-- nexacrm_migrator cannot run it usefully, because forced RLS hides all rows from it.
--
-- Returns counts and sums only, no contents. Deals are listed by the position of their stage,
-- because 0007 renames the first two. Run it while the API is stopped.
-- =============================================================================
BEGIN TRANSACTION READ ONLY;

SELECT 'users' AS what, count(*) AS rows, NULL::numeric AS total FROM public.users
UNION ALL SELECT 'organizations', count(*), NULL FROM public.organizations
UNION ALL SELECT 'organization_members', count(*), NULL FROM public.organization_members
UNION ALL SELECT 'customers', count(*), NULL FROM public.customers
UNION ALL SELECT 'contacts', count(*), NULL FROM public.contacts
UNION ALL SELECT 'notes', count(*), NULL FROM public.notes
UNION ALL SELECT 'activities', count(*), NULL FROM public.activities
UNION ALL SELECT 'activities, completed', count(*), NULL FROM public.activities WHERE completed_at IS NOT NULL
UNION ALL
SELECT format('deals, stage %s, %s', array_position(enum_range(NULL::public.deal_stage), stage),
              currency), count(*), sum(value)
  FROM public.deals GROUP BY stage, currency
 ORDER BY what;

ROLLBACK;
