import { NextRequest, NextResponse } from "next/server";
import { loginDriverApp } from "@/lib/driver-app/auth";
import { readJson } from "@/lib/driver-app/http";
import { toDriverProfileView } from "@/lib/driver-app/views";

/**
 * POST /api/driver/auth/login  { document_id, password }
 * Usa la contraseña que el conductor ya creó en el bot de WhatsApp.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await readJson(request);
    if (!body) {
      return NextResponse.json({ error: "Bad request", reason: "BAD_REQUEST" }, { status: 400 });
    }
    const result = await loginDriverApp({
      documentId: body.document_id,
      password: body.password,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason, reason: result.reason },
        { status: result.httpStatus },
      );
    }
    return NextResponse.json({
      token: result.token,
      expires_at: result.expiresAt,
      driver: toDriverProfileView(result.driver),
    });
  } catch (error) {
    console.error("[api/driver/auth/login]", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
