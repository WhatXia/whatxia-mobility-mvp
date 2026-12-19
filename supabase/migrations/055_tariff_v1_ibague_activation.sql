-- 055 — Activación del motor tarifario V1 en Ibagué y comisión del 8 %.
--
-- SOLO STAGING. NO aplicar en producción sin aprobación expresa: cambia lo que
-- se cobra ($105 por 80 m, nocturno 20–5, sin distancia mínima, plataforma en
-- la cotización) y crea la comisión comercial. Valores preliminares sujetos a
-- validación documental de la regulación vigente (ver pending_confirmation).
-- Requiere 053. Idempotente: no duplica la versión ni la regla de comisión.

-- 1. Ibagué: cierra la versión legacy y publica IBG-2026-V1 ------------------

do $$
declare
  ibague uuid;
  cutover timestamptz := now();
begin
  select id into ibague from public.cities where slug = 'ibague';
  if ibague is null then
    raise notice 'Ibagué no existe en cities; se omite la versión';
    return;
  end if;

  update public.fare_rules
  set valid_to = cutover, updated_at = now()
  where city_id = ibague and active and valid_to is null
    and version_label <> 'IBG-2026-V1';

  if not exists (
    select 1 from public.fare_rules
    where city_id = ibague and version_label = 'IBG-2026-V1'
  ) then
    insert into public.fare_rules (
      city_id, active, currency, version_label, valid_from, valid_to, time_zone,
      flag_drop, minimum_fare, min_distance_meters,
      increment_meters, increment_amount,
      wait_seconds, wait_amount, wait_speed_threshold_kmh,
      time_unit_seconds, time_amount,
      surcharge_night, surcharge_sunday_holiday, surcharge_airport, surcharge_whatxia,
      night_start_hour, night_end_hour,
      holiday_dates, airport_keywords,
      airport_center_lat, airport_center_lng, airport_radius_meters,
      distance_unit_rounding, wait_unit_rounding,
      final_rounding_unit, final_rounding_mode,
      surcharge_time_rule, surcharge_stacking, platform_fee_on_estimate,
      pending_confirmation, notes, created_by
    ) values (
      ibague, true, 'COP', 'IBG-2026-V1', cutover, null, 'America/Bogota',
      4500, 6600, 0,
      80, 105,
      40, 90, 5,
      0, 0,
      1000, 850, 6500, 800,
      20, 5,
      '[]'::jsonb, '["aeropuerto", "perales"]'::jsonb,
      4.4214, -75.1333, 2500,
      'floor', 'floor',
      100, 'half_up',
      'trip_start', 'sum', true,
      '[
        "Valores preliminares sin validación documental de la regulación vigente",
        "Unidades de distancia y espera: solo unidades completas (floor)",
        "Redondeo del valor final a la centena (half_up)",
        "Recargos nocturno y dominical/festivo según la hora de inicio del servicio",
        "Recargos nocturno y dominical/festivo acumulables (sum)",
        "Recargo aeropuerto con origen o destino en el aeropuerto",
        "Carrera mínima sobre el valor del taxímetro; recargos y servicio por plataforma se suman después",
        "Servicio por plataforma ($800) incluido en la cotización",
        "Umbral de espera: velocidad < 5 km/h",
        "Horario nocturno 20:00 a 04:59:59 (fin exclusivo 05:00)"
      ]'::jsonb,
      'Motor tarifario V1. Parámetros de la instrucción WHATXIA MOBILITY — MOTOR TARIFARIO V1.',
      'migration:053'
    );
  end if;
end;
$$;

-- 2. Comisión comercial WhatXia ---------------------------------------------

insert into public.platform_commission_rules (
  city_id, version_label, rate, base, valid_from, notes, created_by
)
select c.id, 'IBG-COM-2026-V1', 0.08, 'final_charged', now(),
  'Comisión comercial 8% sobre el valor final cobrado (incluye recargos). Se descuenta de la billetera prepago (no implementada).',
  'migration:053'
from public.cities c
where c.slug = 'ibague'
  and not exists (
    select 1 from public.platform_commission_rules r where r.city_id = c.id
  );

