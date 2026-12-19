/**
 * Funciones operativas del conductor por WhatsApp: conectarse/desconectarse y
 * gestionar servicios (aceptar, rechazar, ETA, llegué, iniciar, navegar,
 * finalizar, cancelar como conductor).
 *
 * DRIVER_WHATSAPP_OPERATIONS=off → se responden con un aviso para usar
 * WhatXia Driver. Sin la variable se conserva el comportamiento anterior.
 * El bot de pasajeros, el registro, el inicio/cierre de sesión, Mi cuenta,
 * referidos y el túnel con el pasajero no cambian.
 */
import { sendTextMessage } from "@/lib/whatsapp/client";

const DISABLED_VALUES = new Set(["off", "false", "0", "no"]);

export const DRIVER_USE_APP_MESSAGE =
  "📲 Para conectarte, desconectarte y gestionar tus servicios usa la app *WhatXia Driver*. " +
  "Por WhatsApp ya no se reciben ni se gestionan servicios de conductor.";

export function isDriverWhatsAppOperationsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.DRIVER_WHATSAPP_OPERATIONS?.trim().toLowerCase();
  return !raw || !DISABLED_VALUES.has(raw);
}

/**
 * true si la operación puede seguir por WhatsApp; si no, avisa al conductor
 * que use WhatXia Driver y devuelve false.
 */
export async function allowDriverWhatsAppOperation(
  phone: string,
  operation: string,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (isDriverWhatsAppOperationsEnabled(env)) return true;
  console.log("[driver-whatsapp] operación bloqueada: usar WhatXia Driver", { operation });
  await sendTextMessage(phone, DRIVER_USE_APP_MESSAGE);
  return false;
}
