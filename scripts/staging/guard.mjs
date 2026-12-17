/**
 * Carga .env.staging.local y BLOQUEA cualquier ejecución contra producción.
 * Producción se reconoce por .env.local (URL, llaves) o PRODUCTION_SUPABASE_URL.
 * Nunca imprime valores secretos.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
      })
      .filter(([, v]) => v !== ""),
  );
}

/** Ref del proyecto Supabase a partir de su URL (https://<ref>.supabase.co). */
export function supabaseRef(url) {
  return new URL(url).host.split(".")[0].toLowerCase();
}

/** Ref dentro de una llave JWT clásica de Supabase (null si no es JWT). */
function jwtRef(key) {
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")).ref ?? null;
  } catch {
    return null;
  }
}

function fail(message) {
  throw new Error(`BLOQUEADO: ${message}`);
}

/**
 * @param {{ need?: string[] }} options variables obligatorias además de URL y service role.
 */
export function loadStagingEnv({ need = [] } = {}) {
  const staging = { ...readEnvFile(path.join(root, ".env.staging.local")) };
  for (const k of Object.keys(process.env)) {
    if ((k.startsWith("STAGING_") || k.startsWith("VERCEL_")) && !staging[k]) staging[k] = process.env[k];
  }
  const prod = readEnvFile(path.join(root, ".env.local"));
  const required = ["STAGING_SUPABASE_URL", "STAGING_SUPABASE_SERVICE_ROLE_KEY", ...need];
  const missing = required.filter((k) => !staging[k]);
  if (missing.length) {
    throw new Error(`Faltan en .env.staging.local: ${missing.join(", ")} (plantilla: .env.staging.example)`);
  }

  const ref = supabaseRef(staging.STAGING_SUPABASE_URL);
  const prodUrl = process.env.PRODUCTION_SUPABASE_URL ?? prod.NEXT_PUBLIC_SUPABASE_URL;
  if (!prodUrl) fail("no se encontró la URL de producción (.env.local) para comprobar el aislamiento.");
  const prodRef = supabaseRef(prodUrl);

  if (ref === prodRef) fail("STAGING_SUPABASE_URL es el proyecto de producción.");
  const prodSecrets = [prod.SUPABASE_SERVICE_ROLE_KEY, prod.NEXT_PUBLIC_SUPABASE_ANON_KEY].filter(Boolean);
  for (const k of ["STAGING_SUPABASE_SERVICE_ROLE_KEY", "STAGING_SUPABASE_ANON_KEY"]) {
    const v = staging[k];
    if (!v) continue;
    if (prodSecrets.includes(v)) fail(`${k} es una llave de producción.`);
    const r = jwtRef(v);
    if (r && r !== ref) fail(`${k} pertenece a otro proyecto (no al de staging).`);
  }
  if (staging.STAGING_DB_URL) {
    const db = staging.STAGING_DB_URL.toLowerCase();
    if (db.includes(prodRef)) fail("STAGING_DB_URL apunta a la base de producción.");
    if (!db.includes(ref)) fail("STAGING_DB_URL no corresponde al proyecto de staging.");
  }
  if (staging.STAGING_GOOGLE_MAPS_API_KEY && staging.STAGING_GOOGLE_MAPS_API_KEY === prod.GOOGLE_MAPS_API_KEY) {
    console.warn("Aviso: la llave de Google de staging es la misma de producción (comparten cuota).");
  }

  return {
    ...staging,
    ref,
    prodRef,
    url: staging.STAGING_SUPABASE_URL.replace(/\/+$/, ""),
    key: staging.STAGING_SUPABASE_SERVICE_ROLE_KEY,
  };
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

/** Configuración de `pg` para STAGING_DB_URL (TLS salvo sslmode=disable, solo para simulación local). */
export function pgConfig(env) {
  const local = /sslmode=disable/.test(env.STAGING_DB_URL);
  return { connectionString: env.STAGING_DB_URL, ssl: local ? false : { rejectUnauthorized: false } };
}
