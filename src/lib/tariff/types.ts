/**
 * Tariff Engine V1 — tipos públicos.
 * Mobility no calcula tarifas; solo consume estos contratos.
 * Cotización y liquidación usan la misma función (calculateTariff).
 */

export type TariffKind = "estimated" | "final";

export type GeoRef = {
  lat: number;
  lng: number;
  label?: string;
};

export type UnitRounding = "floor" | "ceil";
export type FinalRoundingMode = "half_up" | "up" | "down" | "none";
/** Momento que decide los recargos por hora/día. */
export type SurchargeTimeRule = "trip_start" | "any_overlap";
/** Nocturno + dominical/festivo el mismo servicio: sumar o tomar el mayor. */
export type SurchargeStacking = "sum" | "max";

/** Parámetros de UNA versión tarifaria de una ciudad (sin lógica). */
export type CityTariffConfig = {
  citySlug: string;
  cityName: string;
  /** ISO country (cities.country_code) — para lookup en public.holidays. */
  countryCode: string;
  currency: "COP";
  /** Versión (fare_rules.id). null = configuración construida en memoria (pruebas). */
  versionId: string | null;
  versionLabel: string;
  validFrom: string | null;
  validTo: string | null;
  /** Zona horaria de los recargos por hora/día (IANA). */
  timeZone: string;
  /** Banderazo. */
  flagDrop: number;
  /** Carrera mínima: piso del valor del taxímetro. */
  minimumFare: number;
  /** @deprecated Modelo anterior (mínima + excedente). No se usa en V1. */
  minDistanceMeters: number;
  /** Cada N metros recorridos (caída de distancia). */
  incrementMeters: number;
  incrementAmount: number;
  /** Cobro por tiempo en movimiento (0 = la ciudad no lo cobra). */
  timeUnitSeconds: number;
  timeAmount: number;
  /** Caída de espera: cada N segundos detenido. */
  waitUnitSeconds: number;
  waitAmount: number;
  /** Bajo esta velocidad (km/h) un intervalo GPS cuenta como espera. */
  waitSpeedThresholdKmh: number;
  surcharges: {
    night: number;
    sundayHoliday: number;
    airport: number;
    /** Servicio por plataforma (concepto oficial, distinto de la comisión). */
    platform: number;
  };
  /** Ventana nocturna [start, end) en horas locales; start > end cruza medianoche. */
  nightStartHour: number;
  nightEndHour: number;
  /** @deprecated Festivos viven en public.holidays. */
  holidayDates?: string[];
  airport: {
    keywords: string[];
    centerLat: number | null;
    centerLng: number | null;
    radiusMeters: number | null;
  };
  rounding: {
    distanceUnits: UnitRounding;
    waitUnits: UnitRounding;
    /** Múltiplo del valor final cobrado (p. ej. 100). */
    finalUnit: number;
    finalMode: FinalRoundingMode;
  };
  surchargeTimeRule: SurchargeTimeRule;
  surchargeStacking: SurchargeStacking;
  /** Incluir el servicio por plataforma en la cotización. */
  platformFeeOnEstimate: boolean;
  /** Reglas de la versión pendientes de confirmación normativa. */
  pendingConfirmation: string[];
};

export type TariffBreakdown = {
  /** Versión tarifaria aplicada. */
  tariffVersionId: string | null;
  tariffVersionLabel: string;
  timeZone: string;
  /** Hora local de inicio usada para recargos (ISO sin zona, p. ej. 2026-12-18T20:15). */
  localStart: string;
  localEnd: string | null;
  flagDrop: number;
  distanceUnits: number;
  distanceValue: number;
  timeUnits: number;
  timeValue: number;
  waitUnits: number;
  waitValue: number;
  /** Segundos de espera usados en el cálculo. */
  waitSecondsUsed: number;
  /** Segundos en movimiento (duración − espera): base del cobro por tiempo. */
  movingSecondsUsed: number;
  waitSource: "provided" | "speed_heuristic" | "none";
  /** Banderazo + distancia + tiempo + espera. */
  officialRaw: number;
  minimumFare: number;
  /** max(officialRaw, minimumFare). */
  officialFare: number;
  minimumApplied: boolean;
  surchargeNight: number;
  surchargeSundayHoliday: number;
  surchargeAirport: number;
  /** Servicio por plataforma. */
  surchargePlatform: number;
  /** Suma exacta antes del redondeo final. */
  totalExact: number;
  roundingAdjustment: number;
  /** Valor cobrado (redondeado según la versión). */
  total: number;
  isPublicHoliday: boolean;
  pendingConfirmation: string[];
};

export type TariffQuote = {
  kind: TariffKind;
  citySlug: string;
  /** Valor cobrado / cotizado (= breakdown.total). */
  amount: number;
  currency: "COP";
  distanceMeters: number;
  durationSeconds: number;
  distanceKm: number;
  durationMin: number;
  breakdown: TariffBreakdown;
  /** Origen del cálculo (local | futuro taxímetro / externo). */
  provider: string;
};

export type EstimateFareInput = {
  citySlug: string;
  origin: GeoRef;
  destination: GeoRef;
  distanceMeters: number;
  durationSeconds: number;
  /** Momento de cotización (default: ahora). */
  at?: Date;
  /** Espera conocida; en cotización normalmente 0. */
  waitSeconds?: number;
};

export type FinalizeFareInput = {
  citySlug: string;
  origin?: GeoRef;
  destination?: GeoRef;
  /** Distancia real recorrida. */
  distanceMeters: number;
  /** Tiempo total del recorrido. */
  durationSeconds: number;
  startedAt: Date;
  finishedAt: Date;
  /** Espera medida (taxímetro GPS). */
  waitSeconds?: number;
  /**
   * Si true deriva la espera por velocidad media cuando no viene waitSeconds.
   * V1: false por defecto (evita cobrar espera estimada sobre distancia estimada).
   */
  deriveWaitFromSpeed?: boolean;
};

/** Contrato para motores futuros (taxímetro, API externa, dinámicas). */
export type TariffProvider = {
  readonly id: string;
  estimate(input: EstimateFareInput, config: CityTariffConfig): Promise<TariffQuote>;
  finalize(input: FinalizeFareInput, config: CityTariffConfig): Promise<TariffQuote>;
};

/** Comisión comercial WhatXia (independiente de la tarifa oficial). */
export type CommissionRule = {
  id: string | null;
  versionLabel: string;
  rate: number;
  base: "final_charged";
};

export type CommissionResult = {
  ruleId: string | null;
  versionLabel: string;
  rate: number;
  base: number;
  amount: number;
  driverNet: number;
};
