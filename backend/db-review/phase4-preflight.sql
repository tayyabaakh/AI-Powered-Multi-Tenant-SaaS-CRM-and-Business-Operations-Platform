-- =============================================================================
-- READ-ONLY preflight for migrations 0004 to 0008, as nexacrm_migrator, before applying 0004.
-- Expects the database exactly as 0003 left it.
--
-- Run it with `npm run db:release -- preflight`, which stops unless every row has ok = true. Reads
-- system catalogs and the Drizzle history only, never the rows of any tenant.
-- =============================================================================
BEGIN TRANSACTION READ ONLY;

SELECT 'server and session' AS "check",
       current_user = 'nexacrm_migrator' AND current_setting('server_version_num')::int >= 150000
         AND NOT pg_is_in_recovery() AS ok,
       format('role %s, database %s, PostgreSQL %s', current_user, current_database(),
              current_setting('server_version')) AS found
UNION ALL
SELECT 'migration history', count(*) = 4 AND count(DISTINCT created_at) = 4 AND max(created_at) = 1798024581780,
       format('%s rows, latest %s', count(*), max(created_at))
  FROM drizzle.__drizzle_migrations;

-- Tables: owner, forced RLS, number of policies, and exactly what nexacrm_app may do.
WITH expected (name, policies, grants, column_grants) AS (
  VALUES
    ('activities', 4, 'DELETE,INSERT,SELECT,UPDATE', ''),
    ('contacts', 4, 'DELETE,INSERT,SELECT,UPDATE', ''),
    ('customers', 4, 'DELETE,INSERT,SELECT,UPDATE', ''),
    ('deals', 4, 'DELETE,INSERT,SELECT,UPDATE', ''),
    ('notes', 4, 'DELETE,INSERT,SELECT,UPDATE', ''),
    ('organization_members', 5, 'INSERT,SELECT', ''),
    ('organizations', 5, 'INSERT,SELECT', 'UPDATE name,slug,status'),
    ('users', 5, 'INSERT', 'SELECT created_at,email,id,name,status,updated_at; UPDATE email,name')
), actual AS (
  SELECT c.oid, c.relname::text AS name, c.relrowsecurity AND c.relforcerowsecurity AS forced,
         c.relowner = 'nexacrm_migrator'::regrole AS owned,
         (SELECT count(*)::int FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid) AS policies,
         COALESCE((SELECT string_agg(acl.privilege_type, ',' ORDER BY acl.privilege_type)
                     FROM aclexplode(c.relacl) AS acl
                    WHERE acl.grantee = 'nexacrm_app'::regrole), '') AS grants,
         COALESCE((SELECT string_agg(privilege || ' ' || columns, '; ' ORDER BY privilege) FROM (
             SELECT acl.privilege_type AS privilege,
                    string_agg(a.attname, ',' ORDER BY a.attname COLLATE "C") AS columns
               FROM pg_catalog.pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) AS acl
              WHERE a.attrelid = c.oid AND acl.grantee = 'nexacrm_app'::regrole
              GROUP BY acl.privilege_type) AS by_privilege), '') AS column_grants,
         EXISTS (SELECT 1 FROM aclexplode(c.relacl) AS acl
                  WHERE acl.grantee NOT IN (c.relowner, 'nexacrm_app'::regrole)) AS shared
    FROM pg_catalog.pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
)
SELECT 'table ' || COALESCE(e.name, a.name) AS "check",
       COALESCE(a.forced AND a.owned AND NOT a.shared AND a.policies = e.policies
         AND a.grants = e.grants AND a.column_grants = e.column_grants, false) AS ok,
       CASE WHEN a.name IS NULL THEN 'missing' WHEN e.name IS NULL THEN 'unexpected table'
         ELSE format('forced RLS %s, owner %s, others %s, %s policies, %s | %s',
                     a.forced, a.owned, a.shared, a.policies, a.grants, a.column_grants) END AS found
  FROM expected e FULL JOIN actual a USING (name) ORDER BY 1;

-- Types: exactly these values, in this order.
WITH expected (name, labels) AS (
  VALUES
    ('activity_type', '{call,email,meeting,task,demo,follow_up}'),
    ('customer_status', '{lead,prospect,active,inactive,churned}'),
    ('deal_stage', '{qualification,discovery,proposal,negotiation,closed_won,closed_lost}'),
    ('organization_role', '{owner,admin,manager,member,viewer}'),
    ('organization_status', '{active,suspended,archived}'),
    ('subscription_plan', '{free,starter,growth,enterprise}'),
    ('user_status', '{active,invited,suspended,deactivated}')
), actual AS (
  SELECT t.typname::text AS name, t.typowner = 'nexacrm_migrator'::regrole AS owned,
         array_agg(e.enumlabel::text ORDER BY e.enumsortorder)::text AS labels
    FROM pg_catalog.pg_type t JOIN pg_catalog.pg_enum e ON e.enumtypid = t.oid
   WHERE t.typnamespace = 'public'::regnamespace GROUP BY t.typname, t.typowner
)
SELECT 'type ' || name AS "check", COALESCE(a.owned AND a.labels = e.labels, false) AS ok, a.labels AS found
  FROM expected e FULL JOIN actual a USING (name) ORDER BY 1;

-- Constraints: exactly these, all of them checked against the existing rows. NOT NULL is left
-- out, because only PostgreSQL 18 and later list it here.
WITH expected (name, constraints) AS (
  VALUES
    ('activities', ARRAY[
      'activities_org_assignee_fk', 'activities_org_customer_fk', 'activities_org_deal_fk',
      'activities_organization_id_organizations_id_fk', 'activities_pkey',
      'activities_subject_not_empty_chk']),
    ('contacts', ARRAY[
      'contacts_first_name_not_empty_chk', 'contacts_last_name_not_empty_chk',
      'contacts_org_customer_fk', 'contacts_organization_id_organizations_id_fk',
      'contacts_pkey']),
    ('customers', ARRAY[
      'customers_name_not_empty_chk', 'customers_org_id_uq',
      'customers_organization_id_organizations_id_fk', 'customers_pkey']),
    ('deals', ARRAY[
      'deals_currency_iso_chk', 'deals_org_assignee_fk', 'deals_org_customer_fk',
      'deals_org_id_uq', 'deals_organization_id_organizations_id_fk', 'deals_pkey',
      'deals_title_not_empty_chk', 'deals_value_non_negative_chk']),
    ('notes', ARRAY[
      'notes_content_not_empty_chk', 'notes_org_creator_fk', 'notes_org_customer_fk',
      'notes_org_deal_fk', 'notes_organization_id_organizations_id_fk', 'notes_pkey']),
    ('organization_members', ARRAY[
      'organization_members_org_user_uq',
      'organization_members_organization_id_organizations_id_fk',
      'organization_members_pkey', 'organization_members_user_id_users_id_fk']),
    ('organizations', ARRAY[
      'organizations_name_not_empty_chk', 'organizations_pkey',
      'organizations_slug_format_chk']),
    ('users', ARRAY[
      'users_email_not_empty_chk', 'users_email_trimmed_chk', 'users_name_not_empty_chk',
      'users_password_hash_not_empty_chk', 'users_pkey'])
), actual AS (
  SELECT c.relname::text AS name, array_agg(k.conname::text ORDER BY k.conname COLLATE "C") AS constraints,
         bool_and(k.convalidated) AS validated
    FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
   WHERE k.connamespace = 'public'::regnamespace AND k.contype <> 'n' GROUP BY c.relname
)
SELECT 'constraints of ' || name AS "check",
       COALESCE(a.validated AND a.constraints @> e.constraints AND a.constraints <@ e.constraints, false) AS ok,
       format('all checked %s: %s', a.validated, a.constraints) AS found
  FROM expected e FULL JOIN actual a USING (name) ORDER BY 1;

-- Functions that run with the rights of their owner: a fixed search_path, and never for everyone.
SELECT 'function ' || e.name AS "check",
       COALESCE(p.prosecdef AND p.proowner = 'nexacrm_migrator'::regrole
         AND 'search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig)
         AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS acl
                          WHERE acl.grantee NOT IN (p.proowner, 'nexacrm_app'::regrole)), false) AS ok,
       format('definer %s, settings %s, access %s', p.prosecdef, p.proconfig, p.proacl) AS found
  FROM (VALUES ('auth_list_user_organizations(uuid)'), ('auth_lookup_user_by_email(text)')) AS e (name)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure('public.' || e.name) ORDER BY 1;

-- Roles: neither can bypass RLS, and nexacrm_app can neither become another role nor create objects.
SELECT 'role ' || r.rolname AS "check",
       NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
         AND (r.rolname <> 'nexacrm_app' OR NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)) AS ok,
       format('superuser %s, bypass RLS %s, create database %s, create role %s, replication %s, member of %s roles',
              r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole, r.rolreplication,
              (SELECT count(*) FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)) AS found
  FROM pg_catalog.pg_roles r WHERE r.rolname IN ('nexacrm_app', 'nexacrm_migrator') ORDER BY 1;

SELECT 'nexacrm_app cannot create objects' AS "check",
       NOT has_schema_privilege('nexacrm_app', 'public', 'CREATE')
         AND NOT has_database_privilege('nexacrm_app', current_database(), 'CREATE') AS ok,
       'it can create objects in the schema or the database' AS found
UNION ALL
SELECT 'nexacrm_app gets no access to future tables', count(*) = 0, format('%s default privileges', count(*))
  FROM pg_catalog.pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
 WHERE d.defaclobjtype = 'r' AND acl.grantee IN (0::oid, 'nexacrm_app'::regrole::oid);

-- What the migrations need, and what must not exist yet.
SELECT 'nexacrm_migrator can create objects' AS "check",
       has_schema_privilege('nexacrm_migrator', 'public', 'CREATE') AS ok,
       'no CREATE on schema public' AS found
UNION ALL
SELECT 'new columns do not exist yet', count(*) = 0, string_agg(format('%s.%s', a.attrelid::regclass, a.attname), ', ')
  FROM pg_catalog.pg_attribute a
 WHERE NOT a.attisdropped
   AND ((a.attrelid = to_regclass('public.customers') AND a.attname = 'assigned_to')
     OR (a.attrelid = to_regclass('public.deals')
         AND a.attname IN ('contact_id', 'probability', 'actual_close_date', 'created_by'))
     OR (a.attrelid = to_regclass('public.activities')
         AND a.attname IN ('contact_id', 'status', 'priority', 'updated_at'))
     OR (a.attrelid = to_regclass('public.notes') AND a.attname = 'title'))
UNION ALL
SELECT 'function of 0005 does not exist yet',
       to_regprocedure('public.end_sessions_on_status_change()') IS NULL, 'it exists'
UNION ALL
-- Another session with a lock would make the migration wait, and everyone else behind it.
SELECT 'no other session uses the tables', count(*) = 0,
       format('%s sessions. Stop the API, and wait for long transactions', count(DISTINCT l.pid))
  FROM pg_catalog.pg_locks l JOIN pg_catalog.pg_class c ON c.oid = l.relation
 WHERE c.relnamespace = 'public'::regnamespace AND l.pid <> pg_backend_pid()
   AND l.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database());

ROLLBACK;
