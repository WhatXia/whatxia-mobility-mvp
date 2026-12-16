/**
 * Inicio de sesión de WhatXia Driver con la contraseña que el conductor ya
 * tiene en el bot (drivers.password_hash, scrypt). No crea credenciales nuevas.
 *
 * - Bloqueo por intentos: 5 fallos en 15 min por cédula → 429.
 * - Token aleatorio de 32 bytes; en base solo su SHA-256 y su caducidad.
 * - Cada intento queda en driver_app_auth_events (migración 051).
 */

import { createHash } from "crypto";
import { verifyPassword } from "@/lib/driver-password";
import {
  issueDriverAppSessionToken,
  setDriverAppTokenExpiry,
} from "@/lib/driver-auth-session";
import { getSupabase } from "@/lib/supabase/client";
import { findDriverByDocumentId, type DriverRow } from "@/lib/supabase/drivers";

export const APP_TOKEN_TTL_DAYS = 30;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_WINDOW_MINUTES = 15;

export type DriverAppAuthEvent =
  | "login_ok"
  | "login_fail"
  | "login_locked"
  | "logout";

export type DriverAppLoginResult =
  | { ok: true; token: string; expiresAt: string; driver: DriverRow }
  | {
      ok: false;
      httpStatus: 400 | 401 | 403 | 409 | 429;
      reason:
        | "BAD_REQUEST"
        | "INVALID_CREDENTIALS"
        | "PASSWORD_NOT_SET"
        | "DRIVER_INACTIVE"
        | "TOO_MANY_ATTEMPTS";
    };

export function documentSubjectHash(documentId: string): string {
  return createHash("sha256")
    .update(`driver-doc:${documentId.replace(/\D/g, "")}`, "utf8")
    .digest("hex");
}

export async function recordDriverAppAuthEvent(input: {
  event: DriverAppAuthEvent;
  subjectHash: string;
  driverId?: string | null;
  reason?: string | null;
}): Promise<void> {
  const { error } = await getSupabase()
    .from("driver_app_auth_events")
    .insert({
      event: input.event,
      subject_hash: input.subjectHash,
      driver_id: input.driverId ?? null,
      reason: input.reason ?? null,
    });
  if (error) {
    // Sin la migración 051 el login sigue funcionando, sin auditoría ni bloqueo.
    console.warn("[driver-app-auth] evento no registrado:", error.message);
  }
}

async function countRecentFailures(subjectHash: string): Promise<number> {
  const since = new Date(Date.now() - LOCK_WINDOW_MINUTES * 60_000).toISOString();
  const { data, error } = await getSupabase()
    .from("driver_app_auth_events")
    .select("id")
    .eq("subject_hash", subjectHash)
    .eq("event", "login_fail")
    .gte("created_at", since);
  if (error) {
    console.warn("[driver-app-auth] no se pudo contar fallos:", error.message);
    return 0;
  }
  return data?.length ?? 0;
}

export async function loginDriverApp(input: {
  documentId: unknown;
  password: unknown;
}): Promise<DriverAppLoginResult> {
  if (typeof input.documentId !== "string" || typeof input.password !== "string") {
    return { ok: false, httpStatus: 400, reason: "BAD_REQUEST" };
  }
  const documentId = input.documentId.replace(/\D/g, "");
  const password = input.password;
  if (!documentId || password.length === 0 || password.length > 200) {
    return { ok: false, httpStatus: 400, reason: "BAD_REQUEST" };
  }

  const subjectHash = documentSubjectHash(documentId);

  if ((await countRecentFailures(subjectHash)) >= MAX_FAILED_ATTEMPTS) {
    await recordDriverAppAuthEvent({ event: "login_locked", subjectHash });
    return { ok: false, httpStatus: 429, reason: "TOO_MANY_ATTEMPTS" };
  }

  const driver = await findDriverByDocumentId(documentId);

  if (driver && !driver.password_hash) {
    await recordDriverAppAuthEvent({
      event: "login_fail",
      subjectHash,
      driverId: driver.id,
      reason: "PASSWORD_NOT_SET",
    });
    return { ok: false, httpStatus: 409, reason: "PASSWORD_NOT_SET" };
  }

  const valid =
    driver?.password_hash != null &&
    (await verifyPassword(password, driver.password_hash));

  if (!driver || !valid) {
    await recordDriverAppAuthEvent({
      event: "login_fail",
      subjectHash,
      driverId: driver?.id ?? null,
      reason: "INVALID_CREDENTIALS",
    });
    return { ok: false, httpStatus: 401, reason: "INVALID_CREDENTIALS" };
  }

  if (driver.status !== "active") {
    await recordDriverAppAuthEvent({
      event: "login_fail",
      subjectHash,
      driverId: driver.id,
      reason: "DRIVER_INACTIVE",
    });
    return { ok: false, httpStatus: 403, reason: "DRIVER_INACTIVE" };
  }

  const token = await issueDriverAppSessionToken(driver.phone, driver.id);
  const expiresAt = new Date(Date.now() + APP_TOKEN_TTL_DAYS * 24 * 60 * 60_000);
  await setDriverAppTokenExpiry(driver.phone, expiresAt);
  await recordDriverAppAuthEvent({
    event: "login_ok",
    subjectHash,
    driverId: driver.id,
  });

  return { ok: true, token, expiresAt: expiresAt.toISOString(), driver };
}
