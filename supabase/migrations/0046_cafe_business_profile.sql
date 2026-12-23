-- Add the café business type: coffee, drinks and ready-made pastries.
begin;

alter table public.organizations
  drop constraint if exists organizations_business_profile_check;
alter table public.organizations
  add constraint organizations_business_profile_check
  check (business_profile in ('retail', 'cafe', 'food_service', 'hybrid'));

alter table public.business_profile_modules
  drop constraint if exists business_profile_modules_business_profile_check;
alter table public.business_profile_modules
  add constraint business_profile_modules_business_profile_check
  check (business_profile in ('retail', 'cafe', 'food_service', 'hybrid'));

-- Every module gets a row, because a missing row counts as enabled when the plan includes it.
insert into public.business_profile_modules (business_profile, module_id, enabled_by_default)
select 'cafe', m.id, m.code in (
  'dashboard', 'pos', 'products', 'registers', 'returns', 'audit',
  'reports', 'inventory', 'held_sales', 'offline', 'receipt_printer'
)
from public.modules m
join public.applications application
  on application.id = m.application_id and application.code = 'ximo_pos'
on conflict (business_profile, module_id) do update
  set enabled_by_default = excluded.enabled_by_default;

notify pgrst, 'reload schema';

commit;
