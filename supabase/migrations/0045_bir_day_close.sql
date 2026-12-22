begin;

-- The solo parent sales book lists the child the goods are for.
alter table public.sales
  add column if not exists discount_child_name text,
  add column if not exists discount_child_birth_date date;

-- Voids and returns are numbered apart, because the Z reading lists each range.
alter table public.registers
  add column if not exists last_void_number bigint not null default 0;

-- The electronic journal of each machine, saved as text with every end-of-day (Z) reading.
create table if not exists public.register_journals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  branch_id uuid not null,
  register_id uuid not null,
  reading_id uuid not null unique,
  business_date date not null,
  document_count integer not null check (document_count >= 0),
  content text not null,
  created_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references public.branches(id, organization_id) on delete restrict,
  foreign key (register_id, organization_id) references public.registers(id, organization_id) on delete restrict,
  foreign key (reading_id, organization_id) references public.register_readings(id, organization_id) on delete restrict
);

create index if not exists register_journals_list_idx
  on public.register_journals (organization_id, branch_id, business_date desc);

drop trigger if exists register_journals_immutable on public.register_journals;
create trigger register_journals_immutable
before update or delete on public.register_journals
for each row execute function public.prevent_ledger_mutation();

alter table public.register_journals enable row level security;
drop policy if exists tenant_read_register_journals on public.register_journals;
-- Only the API reads this table. It checks the branch and the permission of each user.
revoke all on public.register_journals from anon, authenticated;

notify pgrst, 'reload schema';

commit;
