"use server";

/**
 * Acciones del Panel de Pruebas. Cada una comprueba, en este orden:
 * 1) que el entorno es STAGING (guard), 2) que hay sesión de Supabase Auth y
 * 3) que el usuario tiene el rol de operador del panel (app_metadata).
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { assertTestPanelEnabled, isTestPanelOperator } from "@/lib/test-panel/guard";
import { realTestPanelDeps } from "@/lib/test-panel/deps";
import {
  cancelTestService,
  createTestService,
  getTestServiceStatus,
  listTestHistory,
  quoteTestTrip,
  type QuoteInput,
} from "@/lib/test-panel/service";

async function guardAction(): Promise<{ email: string | null }> {
  assertTestPanelEnabled();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) throw new Error("No autorizado");
  if (!isTestPanelOperator(user)) throw new Error("No autorizado: falta el rol de operador del panel de pruebas.");
  return { email: user.email ?? null };
}

function fail(error: unknown) {
  return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
}

export async function quoteAction(input: QuoteInput) {
  try {
    await guardAction();
    return await quoteTestTrip(input, realTestPanelDeps());
  } catch (error) {
    return { ...fail(error), needsManual: false, notes: [] as string[] };
  }
}

export async function createServiceAction(input: QuoteInput & { passengerPhone: string }) {
  try {
    const user = await guardAction();
    const result = await createTestService(input, realTestPanelDeps());
    console.log("[test-panel] crear servicio", {
      by: user.email,
      ok: result.ok,
      tripId: result.ok ? result.trip.id : null,
    });
    return result;
  } catch (error) {
    return fail(error);
  }
}

export async function statusAction(tripId: string) {
  try {
    await guardAction();
    return { ok: true as const, status: await getTestServiceStatus(tripId, realTestPanelDeps()) };
  } catch (error) {
    return fail(error);
  }
}

export async function cancelServiceAction(tripId: string) {
  try {
    const user = await guardAction();
    const result = await cancelTestService(tripId, realTestPanelDeps());
    console.log("[test-panel] cancelar servicio", { by: user.email, tripId, ...result });
    return { ok: true as const, cancelled: result.ok, status: result.status };
  } catch (error) {
    return fail(error);
  }
}

export async function historyAction() {
  try {
    await guardAction();
    return { ok: true as const, trips: await listTestHistory(realTestPanelDeps()) };
  } catch (error) {
    return fail(error);
  }
}
