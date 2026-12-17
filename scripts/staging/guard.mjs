/**
 * Carga .env.staging.local y BLOQUEA cualquier ejecución contra producción.
 * Producción se reconoce por la URL de .env.local (o PRODUCTION_SUPABASE_URL).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
      }),
  );
}

export function loadStagingEnv() {
  const staging = readEnvFile(path.join(root, ".env.staging.local"));
  const prod = readEnvFile(path.join(root, ".env.local"));
  const url = staging.STAGING_SUPABASE_URL ?? process.env.STAGING_SUPABASE_URL;
  const key =
    staging.STAGING_SUPABASE_SERVICE_ROLE_KEY ?? process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Faltan STAGING_SUPABASE_URL y STAGING_SUPABASE_SERVICE_ROLE_KEY en .env.staging.local",
    );
  }
  const prodUrl = process.env.PRODUCTION_SUPABASE_URL ?? prod.NEXT_PUBLIC_SUPABASE_URL;
  const host = (u) => new URL(u).host.toLowerCase();
  if (prodUrl && host(prodUrl) === host(url)) {
    throw new Error("BLOQUEADO: la URL de staging es la de producción.");
  }
  if (!prodUrl) {
    console.warn("Aviso: no se encontró la URL de producción para compararla (.env.local).");
  }
  return { url: url.replace(/\/+$/, ""), key };
}

export async function rest(env, method, pathAndQuery, body, prefer = "return=representation") {
  const res = await fetch(`${env.url}/rest/v1/${pathAndQuery}`, {
    method,
    headers: {
      apikey: env.key,
      Authorization: `Bearer ${env.key}`,
      "Content-Type": "application/json",
      Prefer: prefer,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathAndQuery}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
