/**
 * IDs de botón del flujo de conductor por WhatsApp.
 * Fuente única para quien envía la oferta (driver-offers/whatsapp) y quien
 * interpreta el clic (dispatch.parseDriverButton → handler.ts).
 */
export const DRIVER_BUTTON_IDS = {
  ACEPTAR: "aceptar_servicio",
  RECHAZAR: "rechazar_servicio",
  ETA: "eta",
  LLEGUE: "llegue",
  VER_UBICACION: "ver_ubicacion",
  INICIAR: "iniciar_viaje",
  NAVEGAR: "navegar_destino",
  FINALIZAR: "finalizar_viaje",
} as const;

export function acceptButtonId(tripId: string): string {
  return `${DRIVER_BUTTON_IDS.ACEPTAR}:${tripId}`;
}

export function rejectButtonId(tripId: string): string {
  return `${DRIVER_BUTTON_IDS.RECHAZAR}:${tripId}`;
}
