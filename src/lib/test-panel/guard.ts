/**
 * Protección del Panel de Pruebas (/ops/pruebas). Solo opera en STAGING.
 *
 * Doble condición: WHATXIA_ENV=staging y la URL de Supabase no es la de
 * producción. Se evalúa en la página y al inicio de cada acción del servidor.
 */

/** Referencia del proyecto Supabase de producción (whatxia-mobility-mvp). */
export const PRODUCTION_SUPABASE_REF = "vquuizixlkqflmyiwvmy";

/** Pasajeros ficticios del panel: 573000000091 … 573000000099. */
export const TEST_PASSENGER_PHONES: readonly string[] = Array.from(
  { length: 9 },
  (_, i) => `57300000009${i + 1}`,
);

export type EnvLike = Record<string, string | undefined>;

export function testPanelBlockReason(env: EnvLike = process.env): string | null {
  if (env.WHATXIA_ENV !== "staging") return "WHATXIA_ENV no es staging";
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!url) return "falta NEXT_PUBLIC_SUPABASE_URL";
  if (url.includes(PRODUCTION_SUPABASE_REF)) return "la URL de Supabase es la de producción";
  return null;
}

export function isTestPanelEnabled(env: EnvLike = process.env): boolean {
  return testPanelBlockReason(env) === null;
}

export class TestPanelDisabledError extends Error {
  constructor(reason: string) {
    super(`Panel de pruebas deshabilitado: ${reason}.`);
    this.name = "TestPanelDisabledError";
  }
}

export function assertTestPanelEnabled(env: EnvLike = process.env): void {
  const reason = testPanelBlockReason(env);
  if (reason) throw new TestPanelDisabledError(reason);
}

export function isTestPassengerPhone(phone: string): boolean {
  return TEST_PASSENGER_PHONES.includes(phone.replace(/\D/g, ""));
}

/**
 * Rol del operador del panel, en app_metadata de Supabase Auth (solo lo puede
 * asignar el service role; el usuario no lo puede cambiar). Una cuenta creada
 * por registro público no lo tiene y no accede al panel.
 */
export const TEST_PANEL_ROLE = "test_panel_operator";

export function isTestPanelOperator(user: { app_metadata?: Record<string, unknown> | null } | null | undefined): boolean {
  return user?.app_metadata?.whatxia_role === TEST_PANEL_ROLE;
}

/**
 * Llave de Google Maps JavaScript para el mapa del panel (se envía al
 * navegador). Debe ser una llave PROPIA del navegador, restringida por
 * referente HTTP y a "Maps JavaScript API": si coincide con la llave del
 * servidor (GOOGLE_MAPS_API_KEY, sin restricción de referente) se rechaza para
 * no exponerla. Fuera de staging nunca se entrega.
 */
export function testPanelMapsBrowserKey(env: EnvLike = process.env): string | null {
  if (!isTestPanelEnabled(env)) return null;
  const key = env.GOOGLE_MAPS_BROWSER_API_KEY?.trim();
  if (!key) return null;
  if (key === env.GOOGLE_MAPS_API_KEY?.trim()) return null;
  return key;
}
