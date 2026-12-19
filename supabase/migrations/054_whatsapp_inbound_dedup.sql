-- 054 — Deduplicación de mensajes entrantes de WhatsApp (wamid).
-- Meta reintenta entregas con el mismo id; el webhook reclama cada wamid una
-- sola vez (src/lib/whatsapp/inbound-dedup.ts). Solo el backend (service role)
-- escribe: RLS activo y sin políticas para anon/authenticated.

create table if not exists public.whatsapp_inbound_messages (
  wamid text primary key,
  phone text not null,
  received_at timestamptz not null default now()
);

create index if not exists whatsapp_inbound_messages_received_at_idx
  on public.whatsapp_inbound_messages (received_at);

alter table public.whatsapp_inbound_messages enable row level security;

comment on table public.whatsapp_inbound_messages is
  'wamid ya procesados por /api/webhook. Se puede depurar lo anterior a 30 días.';
