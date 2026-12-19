/**
 * Protección de staging para WhatsApp real.
 *
 * Con WHATXIA_ENV=staging, el bot solo conversa con los teléfonos de prueba de
 * WHATSAPP_STAGING_ALLOWED_PHONES (lista separada por comas, solo dígitos con
 * indicativo, p. ej. 573001112233). Sin lista, staging no acepta ni envía a nadie.
 * Fuera de staging esta regla no aplica (producción no cambia).
 */

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

export function isStagingEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.WHATXIA_ENV ?? "").trim().toLowerCase() === "staging";
}

export function stagingAllowedPhones(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.WHATSAPP_STAGING_ALLOWED_PHONES ?? "")
      .split(",")
      .map(digits)
      .filter((p) => p.length >= 8),
  );
}

/** ¿Puede staging conversar (recibir o enviar) con este teléfono? */
export function isPhoneAllowedInStaging(phone: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isStagingEnvironment(env)) return true;
  return stagingAllowedPhones(env).has(digits(phone));
}

/** Últimos 4 dígitos, para registros sin exponer el número completo. */
export function maskPhone(phone: string): string {
  const d = digits(phone);
  return d.length > 4 ? `••••${d.slice(-4)}` : "••••";
}
