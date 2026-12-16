import { NextRequest, NextResponse } from "next/server";
import {
  authenticateDriverAppBearer,
  type DriverAppAuthSuccess,
} from "@/lib/driver-auth-session";

/**
 * Envoltorio común de las rutas /api/driver/*: autentica el Bearer,
 * responde 401/403 y captura errores no controlados como 500.
 */
export function withDriverAuth<C>(
  label: string,
  handler: (
    request: NextRequest,
    auth: DriverAppAuthSuccess,
    context: C,
  ) => Promise<NextResponse>,
) {
  return async (request: NextRequest, context: C): Promise<NextResponse> => {
    try {
      const auth = await authenticateDriverAppBearer(
        request.headers.get("authorization"),
      );
      if (!auth.ok) {
        return NextResponse.json(
          { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
          { status: auth.status },
        );
      }
      return await handler(request, auth, context);
    } catch (error) {
      console.error(`[api/driver/${label}]`, error);
      return NextResponse.json({ error: "Internal error" }, { status: 500 });
    }
  };
}

export async function readJson(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const body = (await request.json()) as unknown;
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function readBearer(request: NextRequest): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(
    request.headers.get("authorization")?.trim() ?? "",
  );
  return match?.[1] ?? null;
}
