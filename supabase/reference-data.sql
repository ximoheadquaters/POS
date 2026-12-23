-- Modules, plans, and permissions every POS database needs. The cloud setup script runs this
-- right after 0001_initial_schema.sql, so later migrations can extend these rows.
begin;

insert into public.modules (code, name) values
  ('dashboard','Dashboard'), ('pos','Point of Sale'), ('products','Products'),
  ('inventory','Inventory'), ('customers','Customers'), ('returns','Returns'),
  ('registers','Registers'), ('reports','Reports'), ('suppliers','Suppliers'),
  ('purchasing','Purchasing'), ('stock_transfers','Stock Transfers'), ('expenses','Expenses'), ('promotions','Promotions'),
  ('loyalty','Loyalty'), ('integrations','Integrations'), ('audit','Audit Logs'),
  ('barcode_scanner','Barcode Scanner'), ('receipt_printer','Receipt Printer'),
  ('cash_drawer','Cash Drawer'), ('payment_terminal','Payment Terminal'),
  ('customer_display','Customer Display')
on conflict (code) do nothing;

insert into public.plans (code, name, price_monthly) values
  ('starter','Starter',499), ('business','Business',999),
  ('professional','Professional',1999), ('enterprise','Enterprise',4999)
on conflict (code) do nothing;

insert into public.plan_modules (plan_id, module_id)
select p.id, m.id from public.plans p cross join public.modules m
where m.code not in (
  'barcode_scanner','receipt_printer','cash_drawer','payment_terminal','customer_display'
) and (
  (p.code = 'starter' and m.code in ('dashboard','pos','products','inventory','customers','returns','registers'))
  or (p.code = 'business' and m.code in (
    'dashboard','pos','products','inventory','customers','returns','registers','reports',
    'suppliers','purchasing','stock_transfers'
  ))
  or (p.code = 'professional' and m.code not in ('integrations'))
  or p.code = 'enterprise'
)
on conflict do nothing;

insert into public.permissions (code, description) values
  ('organization:read','View organization'), ('organization:update','Update organization'),
  ('branches:read','View branches'), ('branches:manage','Manage branches'),
  ('users:read','View users'), ('users:manage','Manage users'),
  ('products:read','View products'), ('products:manage','Manage products'),
  ('inventory:read','View inventory'), ('inventory:adjust','Adjust inventory'),
  ('transfers:read','View stock transfers'), ('transfers:manage','Manage stock transfers'), ('transfers:receive','Receive stock transfers'),
  ('suppliers:read','View suppliers'), ('suppliers:manage','Manage suppliers'),
  ('purchasing:read','View purchasing'), ('purchasing:manage','Manage purchase orders'),
  ('purchasing:receive','Receive supplier stock'), ('purchasing:return','Return supplier stock'), ('purchasing:pay','Record supplier payments'),
  ('registers:read','View registers'), ('registers:manage','Manage registers'),
  ('shifts:open','Open shifts'), ('shifts:close','Close shifts'), ('cash:move','Record cash movements'),
  ('sales:create','Complete sales'), ('sales:read_branch','View branch sales'), ('sales:read_all','View all sales'),
  ('returns:create','Create returns'), ('returns:manage','Manage refund approvals'), ('customers:read','View customers'),
  ('customers:manage','Manage customers'), ('promotions:read','View promotions'), ('promotions:manage','Manage promotions and combos'),
  ('reports:read','View reports'),
  ('reports:view_cost','View cost of goods and inventory valuation in reports'),
  ('reports:view_profit','View gross profit and margin in reports'),
  ('reports:view_all_branches','View report data across all organization branches'),
  ('reports:export','Export reports'),
  ('reports:manage_saved_views','Create and manage saved report views'),
  ('reports:view_staff','View staff attribution in reports'),
  ('reports:view_tax','View tax breakdowns in reports'),
  ('reports:view_platform','View platform-level reporting diagnostics'),
  ('settings:manage','Manage settings'), ('audit:read','View audit log'), ('modules:manage','Manage module overrides')
on conflict (code) do nothing;

commit;
