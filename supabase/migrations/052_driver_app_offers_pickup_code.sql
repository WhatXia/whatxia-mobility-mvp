-- WhatXia Driver: motivo de rechazo de ofertas y código de seguridad del pasajero.
-- Solo cambios aditivos (columnas nulas o con default). Sin efecto en el bot:
--   - trip_driver_exclusions sigue usándose por (trip_id, driver_id).
--   - El código solo se emite con TRIP_PICKUP_CODE=on (apagado por defecto).

alter table public.trip_driver_exclusions
  add column if not exists reason text,
  add column if not exists source text;

comment on column public.trip_driver_exclusions.reason is
  'rejected | timeout (app) | NULL = exclusión por cancelación (bot, comportamiento previo).';
comment on column public.trip_driver_exclusions.source is
  'driver_app | NULL (bot).';

alter table public.trips
  add column if not exists pickup_code_hash text,
  add column if not exists pickup_code_attempts integer not null default 0,
  add column if not exists pickup_code_verified_at timestamptz;

comment on column public.trips.pickup_code_hash is
  'SHA-256 del código de 4 dígitos enviado al pasajero. NULL = el viaje no exige código.';
