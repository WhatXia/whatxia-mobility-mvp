/**
 * Código de seguridad del pasajero (feature flag TRIP_PICKUP_CODE, apagado por defecto).
 *
 * Con el flag encendido y solo para servicios aceptados desde la app:
 *  1. Al aceptar, se genera un código de 4 dígitos, se guarda su hash en el
 *     viaje y se envía al pasajero por WhatsApp.
 *  2. Para INICIAR VIAJE la app debe enviar el código; el servidor lo valida.
 *  3. Máximo 5 intentos; después el inicio queda bloqueado (operaciones decide).
 *
 * Con el flag apagado no se genera código, no se envía ningún mensaje y el
 * inicio funciona igual que hoy. Viajes aceptados por WhatsApp nunca piden código.
 */

import { createHash, randomInt, timingSafeEqual } from "crypto";
import { getSupabase } from "@/lib/supabase/client";
import { sendTextMessage } from "@/lib/whatsapp/client";

export const MAX_PICKUP_CODE_ATTEMPTS = 5;

export function isPickupCodeEnabled(): boolean {
  return (process.env.TRIP_PICKUP_CODE ?? "off").trim().toLowerCase() === "on";
}

export function generatePickupCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

export function hashPickupCode(tripId: string, code: string): string {
  return createHash("sha256").update(`pickup:${tripId}:${code}`, "utf8").digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export type PickupCodeState = {
  required: boolean;
  verified: boolean;
  attempts: number;
};

type PickupRow = {
  pickup_code_hash: string | null;
  pickup_code_attempts: number | null;
  pickup_code_verified_at: string | null;
};

async function readPickupRow(tripId: string): Promise<PickupRow | null> {
  // select("*") tolera que la migración 052 aún no exista.
  const { data, error } = await getSupabase()
    .from("trips")
    .select("*")
    .eq("id", tripId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as Partial<PickupRow>;
  return {
    pickup_code_hash: row.pickup_code_hash ?? null,
    pickup_code_attempts: row.pickup_code_attempts ?? 0,
    pickup_code_verified_at: row.pickup_code_verified_at ?? null,
  };
}

export async function getPickupCodeState(tripId: string): Promise<PickupCodeState> {
  if (!isPickupCodeEnabled()) return { required: false, verified: false, attempts: 0 };
  const row = await readPickupRow(tripId);
  return {
    required: Boolean(row?.pickup_code_hash),
    verified: Boolean(row?.pickup_code_verified_at),
    attempts: row?.pickup_code_attempts ?? 0,
  };
}

/** Genera, guarda y envía el código. No lanza: un fallo no debe deshacer la asignación. */
export async function issuePickupCode(trip: {
  id: string;
  passengerPhone: string;
}): Promise<boolean> {
  if (!isPickupCodeEnabled()) return false;
  const code = generatePickupCode();
  try {
    const { error } = await getSupabase()
      .from("trips")
      .update({
        pickup_code_hash: hashPickupCode(trip.id, code),
        pickup_code_attempts: 0,
        pickup_code_verified_at: null,
      })
      .eq("id", trip.id);
    if (error) throw error;
    await sendTextMessage(
      trip.passengerPhone,
      `🔐 Tu código de seguridad WhatXia es *${code}*.\nDíselo al conductor cuando subas al vehículo. No lo compartas con nadie más.`,
    );
    console.log("[pickup-code:issued]", { tripId: trip.id });
    return true;
  } catch (error) {
    console.error("[pickup-code] no se pudo emitir el código:", error);
    // Sin código guardado el inicio no lo exigirá (ver verifyPickupCode).
    await getSupabase()
      .from("trips")
      .update({ pickup_code_hash: null })
      .eq("id", trip.id)
      .then(() => undefined, () => undefined);
    return false;
  }
}

export type PickupCodeCheck =
  | { ok: true }
  | { ok: false; reason: "CODE_REQUIRED" | "CODE_INVALID" | "CODE_LOCKED"; attemptsLeft: number };

export async function verifyPickupCode(
  tripId: string,
  code: unknown,
): Promise<PickupCodeCheck> {
  if (!isPickupCodeEnabled()) return { ok: true };
  const row = await readPickupRow(tripId);
  if (!row?.pickup_code_hash || row.pickup_code_verified_at) return { ok: true };

  const attempts = row.pickup_code_attempts ?? 0;
  if (attempts >= MAX_PICKUP_CODE_ATTEMPTS) {
    return { ok: false, reason: "CODE_LOCKED", attemptsLeft: 0 };
  }
  if (typeof code !== "string" || !/^\d{4}$/.test(code.trim())) {
    return {
      ok: false,
      reason: "CODE_REQUIRED",
      attemptsLeft: MAX_PICKUP_CODE_ATTEMPTS - attempts,
    };
  }

  const supabase = getSupabase();
  if (sameHash(row.pickup_code_hash, hashPickupCode(tripId, code.trim()))) {
    await supabase
      .from("trips")
      .update({ pickup_code_verified_at: new Date().toISOString() })
      .eq("id", tripId);
    return { ok: true };
  }

  const next = attempts + 1;
  // Condicionado al conteo leído: dos intentos simultáneos no se pisan.
  await supabase
    .from("trips")
    .update({ pickup_code_attempts: next })
    .eq("id", tripId)
    .eq("pickup_code_attempts", attempts);
  console.warn("[pickup-code] código incorrecto", { tripId, attempts: next });
  return {
    ok: false,
    reason: next >= MAX_PICKUP_CODE_ATTEMPTS ? "CODE_LOCKED" : "CODE_INVALID",
    attemptsLeft: Math.max(0, MAX_PICKUP_CODE_ATTEMPTS - next),
  };
}
