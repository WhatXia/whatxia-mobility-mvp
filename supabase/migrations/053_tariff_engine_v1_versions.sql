-- Motor tarifario: ESTRUCTURA de versiones por ciudad con vigencia, historial
-- inmutable, tabla de comisión comercial y trazabilidad cotización → liquidación.
--
-- No cambia ninguna tarifa: la fila vigente queda como versión 'legacy' con
-- las reglas de cálculo de siempre, y no se crea ninguna regla de comisión.
-- La activación de IBG-2026-V1 y de la comisión está en 055 (solo staging).

create extension if not exists btree_gist;

-- 1. fare_rules = versiones tarifarias -------------------------------------

alter table public.fare_rules
  add column if not exists version_label text,
  add column if not exists valid_from timestamptz,
  add column if not exists valid_to timestamptz,
  add column if not exists time_zone text not null default 'America/Bogota',
  add column if not exists distance_unit_rounding text not null default 'floor',
  add column if not exists wait_unit_rounding text not null default 'floor',
  add column if not exists final_rounding_unit integer not null default 100,
  add column if not exists final_rounding_mode text not null default 'half_up',
  add column if not exists surcharge_time_rule text not null default 'trip_start',
  add column if not exists surcharge_stacking text not null default 'sum',
  add column if not exists platform_fee_on_estimate boolean not null default false,
  add column if not exists pending_confirmation jsonb not null default '[]'::jsonb,
  add column if not exists notes text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists created_by text;

-- Filas existentes: versión "legacy" vigente desde siempre.
update public.fare_rules
set
  version_label = coalesce(version_label, 'legacy'),
  valid_from = coalesce(valid_from, '2000-01-01T00:00:00Z'),
  -- Reglas con que se calculaban antes de V1 (sin cambiar el valor histórico):
  -- unidades por exceso con ceil, sin redondeo final, plataforma solo al liquidar.
  distance_unit_rounding = 'ceil',
  wait_unit_rounding = 'floor',
  final_rounding_mode = 'none',
  platform_fee_on_estimate = false
where valid_from is null or version_label is null;

alter table public.fare_rules
  alter column version_label set not null,
  alter column valid_from set not null;

alter table public.fare_rules
  drop constraint if exists fare_rules_rounding_check,
  add constraint fare_rules_rounding_check check (
    distance_unit_rounding in ('floor', 'ceil')
    and wait_unit_rounding in ('floor', 'ceil')
    and final_rounding_unit > 0
    and final_rounding_mode in ('half_up', 'up', 'down', 'none')
  ),
  drop constraint if exists fare_rules_surcharge_rules_check,
  add constraint fare_rules_surcharge_rules_check check (
    surcharge_time_rule in ('trip_start', 'any_overlap')
    and surcharge_stacking in ('sum', 'max')
  ),
  drop constraint if exists fare_rules_validity_check,
  add constraint fare_rules_validity_check check (
    valid_to is null or valid_to > valid_from
  ),
  drop constraint if exists fare_rules_amounts_check,
  add constraint fare_rules_amounts_check check (
    flag_drop >= 0 and minimum_fare >= 0 and increment_meters > 0
    and increment_amount >= 0 and wait_seconds > 0 and wait_amount >= 0
    and surcharge_night >= 0 and surcharge_sunday_holiday >= 0
    and surcharge_airport >= 0 and surcharge_whatxia >= 0
  );

-- Una ciudad puede tener varias versiones; nunca dos activas que se solapen.
drop index if exists public.fare_rules_one_active_per_city_idx;
alter table public.fare_rules
  drop constraint if exists fare_rules_no_overlap;
alter table public.fare_rules
  add constraint fare_rules_no_overlap exclude using gist (
    city_id with =,
    tstzrange(valid_from, coalesce(valid_to, 'infinity'::timestamptz), '[)') with &&
  ) where (active);

-- Historial de cambios (quién, cuándo, antes/después).
create table if not exists public.fare_rules_history (
  id bigserial primary key,
  fare_rule_id uuid not null,
  operation text not null,
  old_row jsonb,
  new_row jsonb,
  changed_by text not null default current_user,
  changed_at timestamptz not null default now()
);
alter table public.fare_rules_history enable row level security;
comment on table public.fare_rules_history is
  'Auditoría de fare_rules. Solo backend (service role).';

-- Una versión que ya entró en vigencia es inmutable: solo se puede cerrar
-- (valid_to), desactivar o anotar. Un cambio de tarifa = una versión nueva.
create or replace function public.fare_rules_guard()
returns trigger
language plpgsql
as $$
declare
  editable constant text[] := array[
    'valid_to', 'active', 'pending_confirmation', 'notes', 'updated_at'
  ];
  old_core jsonb;
  new_core jsonb;
begin
  if tg_op = 'DELETE' then
    if old.valid_from <= now() then
      raise exception 'fare_rules %: una versión que ya entró en vigencia no se borra (ciérrela con valid_to)', old.id;
    end if;
    insert into public.fare_rules_history (fare_rule_id, operation, old_row)
    values (old.id, tg_op, to_jsonb(old));
    return old;
  end if;

  if tg_op = 'UPDATE' then
    old_core := to_jsonb(old) - editable;
    new_core := to_jsonb(new) - editable;
    if old.valid_from <= now() and old_core is distinct from new_core then
      raise exception 'fare_rules %: versión vigente o histórica inmutable; cree una versión nueva', old.id;
    end if;
    if old.valid_to is not null and old.valid_to <= now()
       and new.valid_to is distinct from old.valid_to then
      raise exception 'fare_rules %: no se reabre una versión cerrada', old.id;
    end if;
  end if;

  insert into public.fare_rules_history (fare_rule_id, operation, old_row, new_row)
  values (
    new.id,
    tg_op,
    case when tg_op = 'UPDATE' then to_jsonb(old) end,
    to_jsonb(new)
  );
  return new;
end;
$$;

drop trigger if exists fare_rules_guard_trg on public.fare_rules;
create trigger fare_rules_guard_trg
  before insert or update or delete on public.fare_rules
  for each row execute function public.fare_rules_guard();

-- 2. (Movido a 055) Activación de IBG-2026-V1 en Ibagué: no forma parte de
--    esta migración. La versión vigente de cada ciudad queda como 'legacy',
--    con los mismos valores y reglas de cálculo que antes.

-- 3. Comisión comercial WhatXia (separada de la tarifa oficial) -------------

create table if not exists public.platform_commission_rules (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities (id),
  active boolean not null default true,
  version_label text not null,
  rate numeric(6, 4) not null check (rate >= 0 and rate < 1),
  base text not null default 'final_charged' check (base in ('final_charged')),
  valid_from timestamptz not null,
  valid_to timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  created_by text,
  constraint platform_commission_validity_check
    check (valid_to is null or valid_to > valid_from),
  constraint platform_commission_no_overlap exclude using gist (
    city_id with =,
    tstzrange(valid_from, coalesce(valid_to, 'infinity'::timestamptz), '[)') with &&
  ) where (active)
);
alter table public.platform_commission_rules enable row level security;

-- (Movido a 055) La regla de comisión de Ibagué no se crea aquí: sin regla,
-- la liquidación no calcula comisión.

-- 4. Trazabilidad por viaje -------------------------------------------------

alter table public.trips
  add column if not exists quote_fare_rule_id uuid references public.fare_rules (id),
  add column if not exists quote_breakdown jsonb,
  add column if not exists quoted_at timestamptz,
  add column if not exists final_fare_rule_id uuid references public.fare_rules (id),
  add column if not exists final_breakdown jsonb,
  add column if not exists fare_difference integer,
  add column if not exists commission_rule_id uuid references public.platform_commission_rules (id),
  add column if not exists commission_rate numeric(6, 4),
  add column if not exists commission_amount integer,
  add column if not exists driver_net_amount integer,
  -- Taxímetro GPS (app del conductor, solo en IN_PROGRESS)
  add column if not exists meter_distance_meters integer,
  add column if not exists meter_wait_seconds integer,
  add column if not exists meter_moving_seconds integer,
  add column if not exists meter_points integer,
  add column if not exists meter_rejected_points integer,
  add column if not exists meter_last_lat double precision,
  add column if not exists meter_last_lng double precision,
  add column if not exists meter_last_at timestamptz;

create index if not exists trips_driver_in_progress_idx
  on public.trips (driver_id)
  where status = 'IN_PROGRESS';
