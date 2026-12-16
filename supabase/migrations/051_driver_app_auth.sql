-- WhatXia Driver: caducidad del token de la app y auditoría de acceso.
-- Solo cambios aditivos: columnas nulas y una tabla nueva.
-- Compatible con el bot y con whatxia-driver-v1 publicada:
--   - token_hash sin caducidad (app_token_expires_at NULL) sigue siendo válido.
--   - El bot no lee estas columnas.

alter table public.driver_auth_sessions
  add column if not exists app_token_expires_at timestamptz,
  add column if not exists app_token_issued_at timestamptz;

comment on column public.driver_auth_sessions.app_token_expires_at is
  'Caducidad del token de la app. NULL = token heredado de la activación por cédula + teléfono.';

create table if not exists public.driver_app_auth_events (
  id uuid primary key default gen_random_uuid(),
  event text not null
    check (event in ('login_ok', 'login_fail', 'login_locked', 'logout')),
  -- SHA-256 de la cédula: permite bloquear intentos sin guardar la cédula.
  subject_hash text not null,
  driver_id uuid references public.drivers (id) on delete set null,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists driver_app_auth_events_subject_idx
  on public.driver_app_auth_events (subject_hash, event, created_at desc);

create index if not exists driver_app_auth_events_driver_idx
  on public.driver_app_auth_events (driver_id, created_at desc);

-- Solo el backend (service role) lee y escribe. Sin políticas = sin acceso anon/authenticated.
alter table public.driver_app_auth_events enable row level security;

comment on table public.driver_app_auth_events is
  'Auditoría de inicio y cierre de sesión de WhatXia Driver. Escribe solo el backend.';
