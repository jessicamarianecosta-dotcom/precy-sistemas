alter table public.customers
  add column if not exists is_balcao boolean not null default false;

create index if not exists idx_customers_company_balcao
  on public.customers (company_id, is_balcao);
