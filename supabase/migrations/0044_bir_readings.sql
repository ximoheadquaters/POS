begin;

-- More discounts the law gives to ID holders: solo parents, national athletes and coaches,
-- and the 5% senior discount on basic goods.
alter table public.sales
  drop constraint if exists sales_discount_kind_check;
alter table public.sales
  add constraint sales_discount_kind_check
  check (
    discount_kind is null
    or (
      discount_kind in ('senior', 'pwd', 'solo_parent', 'athlete', 'senior_basic')
      and discount_holder_name is not null
      and discount_holder_id is not null
    )
  );

create index if not exists sales_weekly_discount_idx
  on public.sales (organization_id, discount_kind, completed_at)
  where discount_kind = 'senior_basic';

-- An undone sale is a void, which the BIR reports apart from returns.
alter table public.returns
  add column if not exists is_void boolean not null default false;

-- Readings and the grand total belong to each register (machine).
-- The grand total adds up gross sales since the machine was first used and never goes down.
alter table public.registers
  add column if not exists grand_total numeric(16,2) not null default 0,
  add column if not exists last_z_number integer not null default 0,
  add column if not exists last_x_number integer not null default 0,
  add column if not exists reset_count integer not null default 0,
  add column if not exists last_z_at timestamptz;

create or replace function public.keep_grand_total()
returns trigger language plpgsql as $$
begin
  if new.grand_total < old.grand_total or new.last_z_number < old.last_z_number
    or new.reset_count < old.reset_count then
    raise exception 'the grand total, Z counter and reset counter never go down';
  end if;
  return new;
end;
$$;

drop trigger if exists registers_keep_grand_total on public.registers;
create trigger registers_keep_grand_total
before update on public.registers
for each row execute function public.keep_grand_total();

create table if not exists public.register_readings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  branch_id uuid not null,
  register_id uuid not null,
  shift_id uuid,
  kind text not null check (kind in ('x', 'z')),
  reading_number integer not null check (reading_number > 0),
  business_date date not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  beginning_grand_total numeric(16,2) not null,
  ending_grand_total numeric(16,2) not null,
  reset_count integer not null default 0,
  -- Every amount on the printed reading, so a reprint always matches the first print.
  data jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (register_id, kind, reading_number),
  unique (id, organization_id),
  foreign key (branch_id, organization_id) references public.branches(id, organization_id) on delete restrict,
  foreign key (register_id, organization_id) references public.registers(id, organization_id) on delete restrict,
  foreign key (created_by, organization_id) references public.profiles(id, organization_id) on delete restrict,
  check (ending_grand_total >= beginning_grand_total)
);

-- One end-of-day (Z) reading per machine per day.
create unique index if not exists register_readings_one_z_per_day
  on public.register_readings (register_id, business_date)
  where kind = 'z';

create index if not exists register_readings_list_idx
  on public.register_readings (organization_id, branch_id, created_at desc);

drop trigger if exists register_readings_immutable on public.register_readings;
create trigger register_readings_immutable
before update or delete on public.register_readings
for each row execute function public.prevent_ledger_mutation();

alter table public.register_readings enable row level security;
drop policy if exists tenant_read_register_readings on public.register_readings;
-- Only the API reads this table. It checks the branch and the permission of each user.
revoke all on public.register_readings from anon, authenticated;

-- Readings count sales by when they reached the server, so a sale made offline is never left out.
create index if not exists sales_register_created_idx
  on public.sales (register_id, created_at);
create index if not exists returns_register_created_idx
  on public.returns (register_id, created_at);

notify pgrst, 'reload schema';

commit;
