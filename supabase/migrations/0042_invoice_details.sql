begin;

-- Seller details printed on every invoice.
alter table public.organization_settings
  add column if not exists invoice_registered_name text,
  add column if not exists invoice_tin text,
  add column if not exists vat_registered boolean not null default true;

alter table public.branches
  add column if not exists tin_branch_code text;

-- Machine details issued by the BIR, and a continuous invoice counter per register.
alter table public.registers
  add column if not exists bir_min text,
  add column if not exists bir_serial_number text,
  add column if not exists bir_ptu_number text,
  add column if not exists bir_ptu_issued_on date,
  add column if not exists last_invoice_number bigint not null default 0;

alter table public.customers
  add column if not exists tin text;

-- Sales made before this migration keep null in the breakdown columns.
-- discount_total includes vat_exemption, so price - discount_total = total still holds.
alter table public.sales
  add column if not exists vatable_sales numeric(14,2),
  add column if not exists vat_exempt_sales numeric(14,2),
  add column if not exists zero_rated_sales numeric(14,2),
  add column if not exists vat_exemption numeric(14,2) not null default 0,
  add column if not exists discount_kind text,
  add column if not exists discount_holder_name text,
  add column if not exists discount_holder_id text,
  add column if not exists discount_holder_tin text,
  add column if not exists invoice_details jsonb;

alter table public.sales
  drop constraint if exists sales_discount_kind_check;
alter table public.sales
  add constraint sales_discount_kind_check
  check (
    discount_kind is null
    or (
      discount_kind in ('senior', 'pwd')
      and discount_holder_name is not null
      and discount_holder_id is not null
    )
  );

create index if not exists sales_statutory_discount_idx
  on public.sales (organization_id, branch_id, completed_at desc)
  where discount_kind is not null;

comment on column public.sales.invoice_details is
  'Seller, register, supplier and buyer details as they were when the sale was made, so a reprint matches the original.';

notify pgrst, 'reload schema';

commit;
