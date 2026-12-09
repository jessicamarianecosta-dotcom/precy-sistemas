-- Web Push: inscrições de notificação por dispositivo (celular/desktop),
-- usadas para avisar fora do app quando o cliente aprova ou pede alteração
-- numa arte (order_art_approval_notifications). Uma empresa pode ter várias
-- inscrições (um celular, um desktop, etc).
create table if not exists public.push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 endpoint text not null unique,
 p256dh text not null,
 auth text not null,
 user_agent text,
 created_at timestamptz not null default now(),
 last_used_at timestamptz
);
create index if not exists push_subscriptions_company_idx
 on public.push_subscriptions(company_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant all on public.push_subscriptions to service_role;
