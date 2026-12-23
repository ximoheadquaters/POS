-- These tables had no row level security, so anyone holding the public app key could read and
-- change them through the Supabase REST API, including role permissions and promotions.
-- The POS server connects as the table owner and is not affected.
begin;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'modules', 'plans', 'plan_modules', 'permissions', 'role_permissions',
    'promotions', 'promotion_items', 'product_recipes'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
  end loop;
end
$$;

commit;
