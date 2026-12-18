/**
 * Festivos nacionales — solo Supabase (public.holidays).
 * La fecha se toma en la zona horaria de la ciudad, no en la del servidor.
 */
import { getSupabase } from "@/lib/supabase/client";
import { localIsoDate, localParts } from "@/lib/tariff/local-time";

const DEFAULT_TZ = "America/Bogota";

/** Fecha local ISO (YYYY-MM-DD) en la zona de la ciudad. */
export function toIsoDateLocal(at: Date, timeZone: string = DEFAULT_TZ): string {
  return localIsoDate(at, timeZone);
}

/** ¿La fecha local es festivo oficial del país? */
export async function isPublicHoliday(
  countryCode: string,
  at: Date,
  timeZone: string = DEFAULT_TZ,
): Promise<boolean> {
  const code = countryCode.trim().toUpperCase();
  if (!code) return false;

  const { data, error } = await getSupabase()
    .from("holidays")
    .select("id")
    .eq("country_code", code)
    .eq("holiday_date", toIsoDateLocal(at, timeZone))
    .maybeSingle();

  if (error) {
    console.error("[tariff:holidays] error al consultar holidays:", error);
    throw error;
  }
  return Boolean(data);
}

/** Domingo local o festivo → un solo flag (recargo una vez). */
export function isSundayOrPublicHoliday(
  at: Date,
  isHoliday: boolean,
  timeZone: string = DEFAULT_TZ,
): boolean {
  return localParts(at, timeZone).weekday === 0 || isHoliday;
}
