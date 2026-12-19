/**
 * Deduplicación de mensajes entrantes de Meta.
 *
 * Meta reintenta la entrega si el webhook tarda o falla, con el mismo wamid.
 * Antes de procesar, se reclama el wamid insertándolo en
 * whatsapp_inbound_messages (clave primaria): el segundo intento choca (23505)
 * y se descarta. Si la tabla aún no existe (migración 054 pendiente), se
 * procesa igual y se registra el aviso: nunca se pierde un mensaje real.
 */
import { getSupabase } from "@/lib/supabase/client";

export type InboundClaim = "claimed" | "duplicate" | "untracked";

function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
}

export async function claimInboundMessage(messageId: string | null, phone: string): Promise<InboundClaim> {
  if (!messageId) return "untracked";
  const { error } = await getSupabase()
    .from("whatsapp_inbound_messages")
    .insert({ wamid: messageId, phone });
  if (!error) return "claimed";
  const code = errorCode(error);
  if (code === "23505") return "duplicate";
  // Tabla inexistente u otro fallo: procesar (fail-open) y dejar traza.
  console.warn("[webhook:dedup] no se pudo registrar el wamid; se procesa sin deduplicar", {
    code,
    message: (error as { message?: string }).message ?? null,
  });
  return "untracked";
}
