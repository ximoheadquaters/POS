begin;

-- Zero-rated items charge no VAT, but are reported apart from VAT-exempt items.
alter table public.products
  add column if not exists is_zero_rated boolean not null default false;
alter table public.products
  drop constraint if exists products_zero_rated_check;
alter table public.products
  add constraint products_zero_rated_check check (not is_zero_rated or tax_rate = 0);

-- Null vat_type: sold before this migration. Tax above zero then means VATable.
alter table public.sale_items
  add column if not exists vat_type text,
  add column if not exists has_statutory_discount boolean not null default false;
alter table public.sale_items
  drop constraint if exists sale_items_vat_type_check;
alter table public.sale_items
  add constraint sale_items_vat_type_check
  check (vat_type is null or vat_type in ('vatable', 'exempt', 'zero_rated'));

-- Earlier senior and PWD sales always covered every item.
update public.sale_items si
set has_statutory_discount = true
from public.sales s
where s.id = si.sale_id and s.discount_kind is not null and not si.has_statutory_discount;

-- A machine number belongs to one machine, so only that device may issue its invoices.
-- This also makes the next number safe to use while the device is offline.
alter table public.registers
  add column if not exists invoice_device_id text,
  add column if not exists last_return_number bigint not null default 0;

alter table public.returns
  add column if not exists vatable_sales numeric(14,2),
  add column if not exists vat_amount numeric(14,2),
  add column if not exists vat_exempt_sales numeric(14,2),
  add column if not exists zero_rated_sales numeric(14,2),
  add column if not exists invoice_details jsonb;

notify pgrst, 'reload schema';

commit;
