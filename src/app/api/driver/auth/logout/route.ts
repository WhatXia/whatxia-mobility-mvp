import { NextRequest, NextResponse } from "next/server";
import {
  documentSubjectHash,
  recordDriverAppAuthEvent,
} from "@/lib/driver-app/auth";
import { readBearer, withDriverAuth } from "@/lib/driver-app/http";
import { revokeDriverAppToken } from "@/lib/driver-auth-session";
import { markDriverUnavailable } from "@/lib/supabase/drivers";

/** POST /api/driver/auth/logout — revoca el token de la app (no el de WhatsApp). */
export const POST = withDriverAuth("auth/logout", async (request: NextRequest, auth) => {
  const token = readBearer(request);
  if (token) await revokeDriverAppToken(token);
  await markDriverUnavailable(auth.driverId);
  await recordDriverAppAuthEvent({
    event: "logout",
    subjectHash: documentSubjectHash(auth.driver.document_id ?? auth.driverId),
    driverId: auth.driverId,
  });
  return NextResponse.json({ ok: true });
});
