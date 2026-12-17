/**
 * Rellena .env.staging.local desde las CLI oficiales con sesión iniciada,
 * sin mostrar ningún valor secreto:
 *   - Supabase CLI: ref del proyecto `whatxia-driver-v1` y sus claves (anon, service_role).
 *   - Vercel CLI:  token de la sesión (`vercel login`).
 *
 *   node scripts/staging/connect.mjs
 *
 * Se niega si el proyecto encontrado es el de producción (.env.local).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readEnvFile, root, supabaseRef } from "./guard.mjs";

export const SUPABASE_CLI = ["--yes", "supabase@3.6.0"];
const STAGING_PROJECT_NAME = "whatxia-driver-v1";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function supabase(args) {
  const out = execFileSync(npx, [...SUPABASE_CLI, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
  const start = Math.min(...["[", "{"].map((c) => out.indexOf(c)).filter((i) => i >= 0));
  return JSON.parse(out.slice(start));
}

const prod = readEnvFile(path.join(root, ".env.local"));
if (!prod.NEXT_PUBLIC_SUPABASE_URL) throw new Error("No se encontró .env.local para identificar producción.");
const prodRef = supabaseRef(prod.NEXT_PUBLIC_SUPABASE_URL);

// --- Supabase
const list = supabase(["projects", "list", "-o", "json"]);
const projects = Array.isArray(list) ? list : list.projects;
const project = projects.find((p) => p.name === STAGING_PROJECT_NAME);
if (!project) throw new Error(`No se encontró el proyecto Supabase ${STAGING_PROJECT_NAME}.`);
if (project.ref === prodRef) throw new Error("BLOQUEADO: el proyecto de staging es el de producción.");
if (project.status !== "ACTIVE_HEALTHY") throw new Error(`El proyecto está ${project.status}.`);

const keysRaw = supabase(["projects", "api-keys", "--project-ref", project.ref, "-o", "json", "--reveal"]);
const keys = Array.isArray(keysRaw) ? keysRaw : keysRaw.keys ?? keysRaw.api_keys;
const pick = (name) => keys.find((k) => k.name === name && k.api_key)?.api_key;
const anon = pick("anon");
const service = pick("service_role");
if (!anon || !service) throw new Error("No se obtuvieron las claves anon/service_role.");

// --- Vercel (token de la sesión de la CLI)
const vercelAuthCandidates = [
  path.join(process.env.APPDATA ?? "", "com.vercel.cli", "Data", "auth.json"),
  path.join(os.homedir(), ".local", "share", "com.vercel.cli", "auth.json"),
  path.join(os.homedir(), "Library", "Application Support", "com.vercel.cli", "auth.json"),
];
const authFile = vercelAuthCandidates.find((f) => fs.existsSync(f));
const vercelToken = authFile ? JSON.parse(fs.readFileSync(authFile, "utf8")).token : null;

// --- Escribir .env.staging.local conservando el resto
const file = path.join(root, ".env.staging.local");
const lines = fs.existsSync(file)
  ? fs.readFileSync(file, "utf8").split(/\r?\n/)
  : fs.readFileSync(path.join(root, ".env.staging.example"), "utf8").split(/\r?\n/);
const values = {
  STAGING_SUPABASE_REF: project.ref,
  STAGING_SUPABASE_URL: `https://${project.ref}.supabase.co`,
  STAGING_SUPABASE_ANON_KEY: anon,
  STAGING_SUPABASE_SERVICE_ROLE_KEY: service,
  ...(vercelToken ? { VERCEL_TOKEN: vercelToken } : {}),
};
const seen = new Set();
const next = lines.map((l) => {
  const m = /^([A-Z0-9_]+)=/.exec(l);
  if (m && values[m[1]] !== undefined) {
    seen.add(m[1]);
    return `${m[1]}=${values[m[1]]}`;
  }
  return l;
});
for (const [k, v] of Object.entries(values)) if (!seen.has(k)) next.push(`${k}=${v}`);
fs.writeFileSync(file, next.join("\n"), { mode: 0o600 });

console.log(`Supabase staging: ${project.name} (${project.ref}, ${project.region})`);
console.log(`Escrito en .env.staging.local: ${Object.keys(values).join(", ")}`);
if (!vercelToken) console.log("Vercel: sin sesión. Ejecutar `npx vercel@69.4.0 login` y repetir.");
