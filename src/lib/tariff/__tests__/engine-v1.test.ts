/**
 * Motor tarifario V1 — pruebas unitarias con la versión IBG-2026-V1
 * (los mismos valores que la migración 053; parámetros preliminares).
 *
 * Fórmula: total = redondeo_100_half_up(
 *   max(4.500 + ⌊d/80⌋×105 + ⌊espera/40⌋×90, 6.600)
 *   + nocturno 1.000 + dominical/festivo 850 + aeropuerto 6.500 + plataforma 800)
 *
 * Fechas en hora de Bogotá (UTC−5). 2026-12-16 = miércoles (no festivo),
 * 2026-12-19 = sábado, 2026-12-20 = domingo.
 * Reglas marcadas PENDIENTE están configuradas por versión y documentadas en
 * pending_confirmation; las pruebas fijan el comportamiento configurado.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateCommission,
  calculateTariff,
  countUnits,
  isNightTime,
  roundFinal,
  type CalculateTariffParams,
} from "@/lib/tariff/calculator";
import {
  mapFareRulesRowToCityTariff,
  pickVersionAt,
  type FareRulesDbRow,
} from "@/lib/tariff/config-loader";
import { advanceMeter, EMPTY_METER, type MeterState } from "@/lib/tariff/meter";
import { measuredTripData } from "@/lib/tariff/trip-fare";
import { formatFareComponentsForPassenger } from "@/lib/tariff/present-estimate";
import type { CityTariffConfig } from "@/lib/tariff/types";

const CUTOVER = "2026-12-18T22:00:00Z";

const IBG_V1: FareRulesDbRow = {
  id: "ibg-v1",
  currency: "COP",
  version_label: "IBG-2026-V1",
  valid_from: CUTOVER,
  valid_to: null,
  time_zone: "America/Bogota",
  distance_unit_rounding: "floor",
  wait_unit_rounding: "floor",
  final_rounding_unit: 100,
  final_rounding_mode: "half_up",
  surcharge_time_rule: "trip_start",
  surcharge_stacking: "sum",
  platform_fee_on_estimate: true,
  pending_confirmation: ["Valores preliminares"],
  flag_drop: 4500,
  minimum_fare: 6600,
  min_distance_meters: 0,
  increment_meters: 80,
  increment_amount: 105,
  wait_seconds: 40,
  wait_amount: 90,
  time_unit_seconds: 0,
  time_amount: 0,
  wait_speed_threshold_kmh: 5,
  surcharge_night: 1000,
  surcharge_sunday_holiday: 850,
  surcharge_airport: 6500,
  surcharge_whatxia: 800,
  night_start_hour: 20,
  night_end_hour: 5,
  holiday_dates: [],
  airport_keywords: ["aeropuerto", "perales"],
  airport_center_lat: 4.4214,
  airport_center_lng: -75.1333,
  airport_radius_meters: 2500,
  cities: { slug: "ibague", name: "Ibagué", country_code: "CO" },
};

/** Versión anterior (la que hoy está en staging): $90 / 80 m, noche 19–6. */
const IBG_LEGACY: FareRulesDbRow = {
  ...IBG_V1,
  id: "ibg-legacy",
  version_label: "legacy",
  valid_from: "2000-01-01T00:00:00Z",
  valid_to: CUTOVER,
  increment_amount: 90,
  night_start_hour: 19,
  night_end_hour: 6,
  platform_fee_on_estimate: false,
};

const V1 = mapFareRulesRowToCityTariff(IBG_V1);

/** Hora local de Bogotá → Date (UTC−5, sin horario de verano). */
const bogota = (local: string) => new Date(`${local}:00-05:00`);
const WEEKDAY_10AM = bogota("2026-12-16T10:00");
const CENTRO = { lat: 4.4389, lng: -75.2322, label: "Plaza de Bolívar" };
const MULTICENTRO = { lat: 4.4467, lng: -75.2017, label: "Multicentro" };

function calc(overrides: Partial<CalculateTariffParams> & { config?: CityTariffConfig } = {}) {
  return calculateTariff({
    kind: "final",
    config: V1,
    distanceMeters: 0,
    durationSeconds: 600,
    waitSeconds: 0,
    waitSource: "provided",
    at: WEEKDAY_10AM,
    isPublicHoliday: false,
    origin: CENTRO,
    destination: MULTICENTRO,
    provider: "test",
    ...overrides,
  });
}

describe("configuración IBG-2026-V1", () => {
  test("se lee de la fila de fare_rules con sus reglas de redondeo y recargos", () => {
    assert.equal(V1.versionLabel, "IBG-2026-V1");
    assert.equal(V1.timeZone, "America/Bogota");
    assert.deepEqual(V1.rounding, { distanceUnits: "floor", waitUnits: "floor", finalUnit: 100, finalMode: "half_up" });
    assert.equal(V1.platformFeeOnEstimate, true);
    assert.deepEqual(V1.pendingConfirmation, ["Valores preliminares"]);
  });

  test("valores desconocidos en la fila no inventan reglas: se usan los valores seguros", () => {
    const c = mapFareRulesRowToCityTariff({ ...IBG_V1, final_rounding_mode: "random", surcharge_stacking: "x" });
    assert.equal(c.rounding.finalMode, "half_up");
    assert.equal(c.surchargeStacking, "sum");
  });
});

describe("carrera mínima", () => {
  test("carrera inferior a la mínima (400 m): taxímetro 5.025 → mínima 6.600 + plataforma 800 = 7.400", () => {
    const q = calc({ distanceMeters: 400 });
    assert.equal(q.breakdown.distanceUnits, 5);
    assert.equal(q.breakdown.officialRaw, 5025);
    assert.equal(q.breakdown.minimumApplied, true);
    assert.equal(q.breakdown.officialFare, 6600);
    assert.equal(q.amount, 7400);
  });

  test("carrera exactamente mínima (1.600 m): 4.500 + 20×105 = 6.600, sin forzar la mínima", () => {
    const q = calc({ distanceMeters: 1600 });
    assert.equal(q.breakdown.distanceUnits, 20);
    assert.equal(q.breakdown.officialRaw, 6600);
    assert.equal(q.breakdown.minimumApplied, false);
    assert.equal(q.amount, 7400);
  });
});

describe("unidades de distancia (cada 80 m, solo unidades completas — PENDIENTE confirmar)", () => {
  const cases: [number, number, number][] = [
    // metros, unidades, valor del taxímetro (antes de la mínima)
    [80, 1, 4605],
    [160, 2, 4710],
    [800, 10, 5550],
    [1600, 20, 6600],
    [79, 0, 4500],
    [159.9, 1, 4605],
  ];
  for (const [meters, units, raw] of cases) {
    test(`${meters} m → ${units} unidades → taxímetro $${raw}`, () => {
      const q = calc({ distanceMeters: meters });
      assert.equal(q.breakdown.distanceUnits, units);
      assert.equal(q.breakdown.distanceValue, units * 105);
      assert.equal(q.breakdown.officialRaw, raw);
    });
  }

  test("recorrido largo (5.155 m): 64 unidades → 11.220 + 800 = 12.020 → cobra 12.000", () => {
    const q = calc({ distanceMeters: 5155 });
    assert.equal(q.breakdown.distanceUnits, 64);
    assert.equal(q.breakdown.officialFare, 11220);
    assert.equal(q.breakdown.totalExact, 12020);
    assert.equal(q.breakdown.roundingAdjustment, -20);
    assert.equal(q.amount, 12000);
  });
});

describe("espera (cada 40 s, solo unidades completas — PENDIENTE confirmar)", () => {
  // Base 3.200 m = 40 unidades = 8.700.
  const cases: [number, number, number, number][] = [
    // segundos, unidades, taxímetro, total cobrado
    [39, 0, 8700, 9500],
    [40, 1, 8790, 9600],
    [80, 2, 8880, 9700],
    [120, 3, 8970, 9800],
  ];
  for (const [seconds, units, raw, total] of cases) {
    test(`${seconds} s → ${units} unidades → taxímetro $${raw} → cobra $${total}`, () => {
      const q = calc({ distanceMeters: 3200, waitSeconds: seconds });
      assert.equal(q.breakdown.waitUnits, units);
      assert.equal(q.breakdown.waitValue, units * 90);
      assert.equal(q.breakdown.officialRaw, raw);
      assert.equal(q.amount, total);
    });
  }
});

describe("recargos", () => {
  test("servicio nocturno (21:00): 8.700 + 1.000 + 800 = 10.500", () => {
    const q = calc({ distanceMeters: 3200, at: bogota("2026-12-16T21:00") });
    assert.equal(q.breakdown.surchargeNight, 1000);
    assert.equal(q.amount, 10500);
  });

  test("ventana nocturna 20:00–04:59 en hora de Bogotá, sin importar la zona del servidor", () => {
    assert.equal(isNightTime(bogota("2026-12-16T19:59"), V1), false);
    assert.equal(isNightTime(bogota("2026-12-16T20:00"), V1), true);
    assert.equal(isNightTime(bogota("2026-12-17T04:59"), V1), true);
    assert.equal(isNightTime(bogota("2026-12-17T05:00"), V1), false);
    // 01:00 UTC = 20:00 en Bogotá: un servidor en UTC diría "01:00".
    assert.equal(isNightTime(new Date("2026-12-17T01:00:00Z"), V1), true);
  });

  test("dominical (domingo 10:00): 8.700 + 850 + 800 = 10.350 → cobra 10.400", () => {
    const q = calc({ distanceMeters: 3200, at: bogota("2026-12-20T10:00") });
    assert.equal(q.breakdown.surchargeSundayHoliday, 850);
    assert.equal(q.breakdown.totalExact, 10350);
    assert.equal(q.amount, 10400);
  });

  test("festivo entre semana: 850 una sola vez", () => {
    const q = calc({ distanceMeters: 3200, isPublicHoliday: true });
    assert.equal(q.breakdown.surchargeSundayHoliday, 850);
  });

  test("domingo que además es festivo: no duplica el recargo", () => {
    const q = calc({ distanceMeters: 3200, at: bogota("2026-12-20T10:00"), isPublicHoliday: true });
    assert.equal(q.breakdown.surchargeSundayHoliday, 850);
    assert.equal(q.breakdown.totalExact, 10350);
  });

  test("domingo según Bogotá: sábado 20:00 local (= domingo 01:00 UTC) no es dominical", () => {
    const q = calc({ distanceMeters: 3200, at: bogota("2026-12-19T20:00") });
    assert.equal(q.breakdown.surchargeSundayHoliday, 0);
    assert.equal(q.breakdown.surchargeNight, 1000);
  });

  test("servicio al aeropuerto (destino por texto): 8.700 + 6.500 + 800 = 16.000", () => {
    const q = calc({ distanceMeters: 3200, destination: { lat: 0, lng: 0, label: "Aeropuerto Perales" } });
    assert.equal(q.breakdown.surchargeAirport, 6500);
    assert.equal(q.amount, 16000);
  });

  test("servicio al aeropuerto (destino por coordenadas, dentro de 2,5 km)", () => {
    const q = calc({ distanceMeters: 3200, destination: { lat: 4.4216, lng: -75.1340 } });
    assert.equal(q.breakdown.surchargeAirport, 6500);
  });

  test("combinación: domingo nocturno al aeropuerto = 8.700 + 1.000 + 850 + 6.500 + 800 = 17.850 → 17.900", () => {
    const q = calc({
      distanceMeters: 3200,
      at: bogota("2026-12-20T21:00"),
      destination: { lat: 0, lng: 0, label: "Aeropuerto" },
    });
    assert.equal(q.breakdown.surchargeNight, 1000);
    assert.equal(q.breakdown.surchargeSundayHoliday, 850);
    assert.equal(q.breakdown.surchargeAirport, 6500);
    assert.equal(q.breakdown.totalExact, 17850);
    assert.equal(q.amount, 17900);
  });

  test("variante configurable 'max' (PENDIENTE): nocturno y dominical no se suman", () => {
    const q = calc({
      distanceMeters: 3200,
      at: bogota("2026-12-20T21:00"),
      config: { ...V1, surchargeStacking: "max" },
    });
    assert.equal(q.breakdown.surchargeNight + q.breakdown.surchargeSundayHoliday, 1000);
  });

  test("los recargos se suman después de la carrera mínima (PENDIENTE confirmar)", () => {
    const q = calc({ distanceMeters: 400, at: bogota("2026-12-16T22:00") });
    assert.equal(q.breakdown.officialFare, 6600);
    assert.equal(q.amount, 6600 + 1000 + 800);
  });
});

describe("cambio de hora y de día durante el servicio (regla trip_start — PENDIENTE confirmar)", () => {
  test("sábado 23:50 → domingo 00:20: nocturno sí, dominical no (manda el inicio)", () => {
    const q = calc({
      distanceMeters: 3200,
      at: bogota("2026-12-19T23:50"),
      endAt: bogota("2026-12-20T00:20"),
      durationSeconds: 1800,
    });
    assert.equal(q.breakdown.surchargeNight, 1000);
    assert.equal(q.breakdown.surchargeSundayHoliday, 0);
    assert.equal(q.breakdown.localStart, "2026-12-19T23:50");
    assert.equal(q.breakdown.localEnd, "2026-12-20T00:20");
  });

  test("19:50 → 20:10: con trip_start no hay nocturno; con any_overlap sí", () => {
    const params = { distanceMeters: 3200, at: bogota("2026-12-16T19:50"), endAt: bogota("2026-12-16T20:10"), durationSeconds: 1200 };
    assert.equal(calc(params).breakdown.surchargeNight, 0);
    assert.equal(calc({ ...params, config: { ...V1, surchargeTimeRule: "any_overlap" } }).breakdown.surchargeNight, 1000);
  });

  test("04:50 → 05:10: inicia de noche → nocturno", () => {
    const q = calc({ distanceMeters: 3200, at: bogota("2026-12-17T04:50"), endAt: bogota("2026-12-17T05:10") });
    assert.equal(q.breakdown.surchargeNight, 1000);
  });
});

describe("versiones tarifarias por vigencia", () => {
  const rows = [IBG_LEGACY, IBG_V1];

  test("antes del cambio se usa legacy; desde el cambio, IBG-2026-V1", () => {
    assert.equal(pickVersionAt(rows, new Date("2026-12-18T21:59:59Z"), "ibague").version_label, "legacy");
    assert.equal(pickVersionAt(rows, new Date(CUTOVER), "ibague").version_label, "IBG-2026-V1");
  });

  test("la misma carrera cambia de valor según la versión vigente (3.200 m)", () => {
    const legacy = mapFareRulesRowToCityTariff(pickVersionAt(rows, new Date("2026-12-18T12:00:00Z"), "ibague"));
    const v1 = mapFareRulesRowToCityTariff(pickVersionAt(rows, new Date("2026-12-19T12:00:00Z"), "ibague"));
    assert.equal(calc({ config: legacy, distanceMeters: 3200 }).breakdown.officialRaw, 4500 + 40 * 90);
    assert.equal(calc({ config: v1, distanceMeters: 3200 }).breakdown.officialRaw, 4500 + 40 * 105);
    assert.equal(calc({ config: v1, distanceMeters: 3200 }).breakdown.tariffVersionLabel, "IBG-2026-V1");
  });

  test("sin versión vigente o con dos solapadas: falla cerrado", () => {
    assert.throws(() => pickVersionAt([IBG_V1], new Date("2026-01-01T00:00:00Z"), "ibague"), /no hay versión/);
    assert.throws(() => pickVersionAt([IBG_V1, { ...IBG_V1, id: "dup" }], new Date("2027-01-01T00:00:00Z"), "ibague"), /dos versiones/);
  });
});

describe("comisión WhatXia 8 % (separada de la tarifa oficial)", () => {
  const rule = { id: "com-1", versionLabel: "IBG-COM-2026-V1", rate: 0.08, base: "final_charged" as const };

  test("ejemplo: $7.400 → comisión $592 → neto conductor $6.808", () => {
    assert.deepEqual(calculateCommission(7400, rule), {
      ruleId: "com-1",
      versionLabel: "IBG-COM-2026-V1",
      rate: 0.08,
      base: 7400,
      amount: 592,
      driverNet: 6808,
    });
  });

  test("la base es el total cobrado (con recargos y servicio por plataforma), sin sumar el $800 otra vez", () => {
    const q = calc({ distanceMeters: 5155 });
    const c = calculateCommission(q.amount, rule);
    assert.equal(c.base, 12000);
    assert.equal(c.amount, 960);
    assert.equal(c.driverNet, 11040);
    assert.equal(q.breakdown.surchargePlatform, 800, "la plataforma queda en el desglose de la tarifa");
  });

  test("redondeo de la comisión al peso (half-up)", () => {
    assert.equal(calculateCommission(10350, rule).amount, 828);
    assert.equal(calculateCommission(10356, rule).amount, 828); // 828,48
    assert.equal(calculateCommission(10363, rule).amount, 829); // 829,04
  });
});

describe("sin doble cobro de distancia y tiempo", () => {
  test("Ibagué no cobra tiempo en movimiento: solo distancia + espera", () => {
    const q = calc({ distanceMeters: 3200, durationSeconds: 900, waitSeconds: 120 });
    assert.equal(q.breakdown.timeValue, 0);
    assert.equal(q.breakdown.movingSecondsUsed, 780);
    assert.equal(q.breakdown.waitSecondsUsed, 120);
  });

  test("si una ciudad cobrara tiempo, se cobra solo sobre (duración − espera)", () => {
    const config = { ...V1, timeUnitSeconds: 60, timeAmount: 100 };
    const q = calc({ config, distanceMeters: 0, durationSeconds: 600, waitSeconds: 240 });
    assert.equal(q.breakdown.timeUnits, 6); // 360 s en movimiento
    assert.equal(q.breakdown.waitUnits, 6); // 240 s detenido
  });

  test("la espera nunca supera la duración del viaje", () => {
    const q = calc({ distanceMeters: 3200, durationSeconds: 100, waitSeconds: 1000 });
    assert.equal(q.breakdown.waitSecondsUsed, 100);
    assert.equal(q.breakdown.movingSecondsUsed, 0);
  });

  test("taxímetro GPS: cada intervalo es distancia O espera, nunca ambos", () => {
    const t0 = Date.parse("2026-12-16T15:00:00Z");
    const opts = { waitSpeedThresholdKmh: 5 };
    // 4 puntos detenidos (jitter de 2 m) y 3 en movimiento (~100 m cada 10 s = 36 km/h).
    const pts = [
      { lat: 4.43890, lng: -75.23220, at: t0 },
      { lat: 4.43891, lng: -75.23221, at: t0 + 40_000 },
      { lat: 4.43890, lng: -75.23222, at: t0 + 80_000 },
      { lat: 4.43890, lng: -75.23220, at: t0 + 120_000 },
      { lat: 4.43980, lng: -75.23220, at: t0 + 130_000 },
      { lat: 4.44070, lng: -75.23220, at: t0 + 140_000 },
      { lat: 4.44160, lng: -75.23220, at: t0 + 150_000 },
    ];
    let m: MeterState = EMPTY_METER;
    for (const p of pts) m = advanceMeter(m, p, opts);
    assert.equal(m.points, 7);
    assert.equal(m.waitSeconds, 120);
    assert.equal(m.movingSeconds, 30);
    assert.equal(m.waitSeconds + m.movingSeconds, 150, "cada segundo cuenta una sola vez");
    assert.ok(Math.abs(m.distanceMeters - 300) < 2, `distancia ${m.distanceMeters}`);
  });

  test("taxímetro GPS: descarta puntos imprecisos, fuera de orden y saltos imposibles", () => {
    const t0 = Date.parse("2026-12-16T15:00:00Z");
    const opts = { waitSpeedThresholdKmh: 5 };
    let m = advanceMeter(EMPTY_METER, { lat: 4.4389, lng: -75.2322, at: t0 }, opts);
    m = advanceMeter(m, { lat: 4.4399, lng: -75.2322, at: t0 + 10_000, accuracyM: 200 }, opts); // impreciso
    m = advanceMeter(m, { lat: 4.4399, lng: -75.2322, at: t0 - 5_000 }, opts); // fuera de orden
    m = advanceMeter(m, { lat: 4.5389, lng: -75.2322, at: t0 + 10_000 }, opts); // 11 km en 10 s
    assert.equal(m.points, 1);
    assert.equal(m.rejectedPoints, 3);
    assert.equal(m.distanceMeters, 0);
  });
});

describe("cotización frente a liquidación (misma función, distintos datos)", () => {
  test("cotiza 3.200 m / 10 min → $9.500; liquida 3.400 m + 80 s de espera → $9.900; diferencia +$400", () => {
    const estimate = calc({ kind: "estimated", distanceMeters: 3200, durationSeconds: 600, waitSeconds: 0 });
    const final = calc({ kind: "final", distanceMeters: 3400, durationSeconds: 720, waitSeconds: 80 });
    assert.equal(estimate.amount, 9500);
    assert.equal(final.breakdown.distanceUnits, 42);
    assert.equal(final.breakdown.officialRaw, 4500 + 42 * 105 + 2 * 90);
    assert.equal(final.amount, 9900);
    assert.equal(final.amount - estimate.amount, 400);
    assert.equal(estimate.breakdown.tariffVersionId, final.breakdown.tariffVersionId);
  });

  test("con platform_fee_on_estimate=false la cotización omite el $800 y la liquidación lo cobra", () => {
    const config = { ...V1, platformFeeOnEstimate: false };
    assert.equal(calc({ config, kind: "estimated", distanceMeters: 3200 }).breakdown.surchargePlatform, 0);
    assert.equal(calc({ config, kind: "final", distanceMeters: 3200 }).breakdown.surchargePlatform, 800);
  });

  test("liquidación usa el taxímetro GPS si tiene datos; si no, la distancia cotizada y espera 0", () => {
    const startedAt = new Date("2026-12-16T15:00:00Z");
    const finishedAt = new Date("2026-12-16T15:12:00Z");
    const gps = measuredTripData({
      meter: { ...EMPTY_METER, points: 40, distanceMeters: 3400.4, waitSeconds: 80 },
      startedAt,
      finishedAt,
      estimatedDistanceMeters: 3200,
    });
    assert.deepEqual(gps, { source: "gps_meter", distanceMeters: 3400, durationSeconds: 720, waitSeconds: 80 });
    const fallback = measuredTripData({ meter: EMPTY_METER, startedAt, finishedAt, estimatedDistanceMeters: 3200 });
    assert.deepEqual(fallback, { source: "estimate_fallback", distanceMeters: 3200, durationSeconds: 720, waitSeconds: 0 });
  });
});

describe("redondeo y presentación", () => {
  test("unidades: floor cuenta solo completas, ceil cuenta la fracción", () => {
    assert.equal(countUnits(159, 80, "floor"), 1);
    assert.equal(countUnits(159, 80, "ceil"), 2);
    assert.equal(countUnits(160, 80, "ceil"), 2);
    assert.equal(countUnits(0, 80, "ceil"), 0);
  });

  test("valor final: half_up a la centena (12.050 → 12.100; 12.049 → 12.000)", () => {
    assert.equal(roundFinal(12050, 100, "half_up"), 12100);
    assert.equal(roundFinal(12049, 100, "half_up"), 12000);
    assert.equal(roundFinal(12001, 100, "up"), 12100);
    assert.equal(roundFinal(12099, 100, "down"), 12000);
  });

  test("componentes para el pasajero", () => {
    const q = calc({ kind: "estimated", distanceMeters: 3200, at: bogota("2026-12-16T21:00") });
    assert.equal(
      formatFareComponentsForPassenger(q.breakdown),
      ["• Banderazo: $4.500", "• Recorrido: $4.200", "• Recargo nocturno: $1.000", "• Servicio por plataforma: $800"].join("\n"),
    );
  });
});
