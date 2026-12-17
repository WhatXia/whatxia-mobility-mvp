/**
 * Despliega el backend en un proyecto Vercel SEPARADO de staging, como Preview.
 *
 *   node scripts/staging/deploy-preview.mjs
 *
 * Aislamiento:
 * - Proyecto Vercel propio (STAGING_VERCEL_PROJECT, debe contener "staging"):
 *   no hereda ninguna variable del proyecto de producción.
 * - Solo variables de staging, en el entorno Preview. Sin WHATSAPP_TOKEN:
 *   WHATSAPP_DRY_RUN=on y, aunque se apagara, no hay con qué enviar.
 * - Se sube el árbol del último commit (git archive): nunca .env.local ni
 *   archivos sin commit. Nunca usa --prod. Vercel no ejecuta cron en Preview.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadStagingEnv, root } from "./guard.mjs";

const VERCEL_CLI = "vercel@69.4.0";
const env = loadStagingEnv({ need: ["VERCEL_TOKEN", "STAGING_SUPABASE_ANON_KEY"] });
const project = env.STAGING_VERCEL_PROJECT ?? "whatxia-mobility-staging";
const alias = env.STAGING_VERCEL_ALIAS ?? "whatxia-driver-staging.vercel.app";
if (!/staging/i.test(project)) throw new Error("BLOQUEADO: el proyecto Vercel debe llamarse *staging*.");

const scopeQuery = env.VERCEL_SCOPE ? `slug=${encodeURIComponent(env.VERCEL_SCOPE)}` : "";
async function vercel(method, apiPath, body) {
  const sep = apiPath.includes("?") ? "&" : "?";
  const res = await fetch(`https://api.vercel.com${apiPath}${scopeQuery ? sep + scopeQuery : ""}`, {
    method,
    headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  return { status: res.status, json };
}

// 1. Proyecto de staging (crear si no existe; si existe, comprobar que es de staging).
let { status, json: proj } = await vercel("GET", `/v9/projects/${project}`);
if (status === 404) {
  ({ status, json: proj } = await vercel("POST", "/v11/projects", { name: project, framework: "nextjs" }));
  if (status >= 300) throw new Error(`No se pudo crear el proyecto: ${status} ${JSON.stringify(proj?.error)}`);
  console.log(`Proyecto Vercel creado: ${project}`);
} else if (status >= 300) {
  throw new Error(`Vercel respondió ${status}: ${JSON.stringify(proj?.error)}`);
} else {
  const domains = await vercel("GET", `/v9/projects/${project}/domains`);
  const custom = (domains.json?.domains ?? []).filter((d) => !d.name.endsWith(".vercel.app"));
  if (custom.length) throw new Error("BLOQUEADO: el proyecto tiene dominios propios; no parece de staging.");
  console.log(`Proyecto Vercel existente: ${project}`);
}

// 2. Preview accesible desde el teléfono (sin login de Vercel). La API exige token de conductor.
await vercel("PATCH", `/v9/projects/${proj.id}`, { ssoProtection: null, passwordProtection: null });

// 3. Variables de staging, solo Preview.
const localFile = path.join(root, "supabase", "staging", "staging-deploy.local.json");
const local = fs.existsSync(localFile) ? JSON.parse(fs.readFileSync(localFile, "utf8")) : {};
local.cronSecret ??= randomBytes(24).toString("base64url");
const vars = {
  NEXT_PUBLIC_SUPABASE_URL: env.url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: env.STAGING_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: env.key,
  WHATXIA_ENV: "staging",
  WHATSAPP_DRY_RUN: "on",
  TRIP_PICKUP_CODE: "off",
  DRIVER_OFFERS_WHATSAPP: "off",
  CRON_SECRET: local.cronSecret,
  NEXT_PUBLIC_SITE_URL: `https://${alias}`,
  ...(env.STAGING_GOOGLE_MAPS_API_KEY ? { GOOGLE_MAPS_API_KEY: env.STAGING_GOOGLE_MAPS_API_KEY } : {}),
};
const sensitive = new Set(["SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "GOOGLE_MAPS_API_KEY"]);
const envRes = await vercel(
  "POST",
  `/v10/projects/${proj.id}/env?upsert=true`,
  Object.entries(vars).map(([key, value]) => ({
    key,
    value,
    type: sensitive.has(key) ? "sensitive" : "encrypted",
    target: ["preview"],
  })),
);
if (envRes.status >= 300) throw new Error(`Variables: ${envRes.status} ${JSON.stringify(envRes.json?.error)}`);
console.log(`Variables de Preview: ${Object.keys(vars).join(", ")}`);

// 4. Código del último commit, sin archivos locales.
const branch = execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" }).trim();
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whatxia-staging-"));
const tar = path.join(dir, "..", `${path.basename(dir)}.tar`);
execFileSync("git", ["archive", "--format=tar", "-o", tar, "HEAD"], { cwd: root });
// Rutas relativas: el tar de Git Bash interpreta "C:" como host remoto.
execFileSync("tar", ["-xf", path.basename(tar), "-C", path.basename(dir)], { cwd: path.dirname(dir) });
fs.rmSync(tar);
for (const f of fs.readdirSync(dir)) {
  if (/^\.env(?!\.example$|\.staging\.example$)/.test(f)) throw new Error(`BLOQUEADO: ${f} en el commit.`);
}
fs.mkdirSync(path.join(dir, ".vercel"));
fs.writeFileSync(
  path.join(dir, ".vercel", "project.json"),
  JSON.stringify({ projectId: proj.id, orgId: proj.accountId }),
);
console.log(`Desplegando ${branch}@${commit} como Preview…`);

const cliArgs = (args) => [
  "--yes",
  VERCEL_CLI,
  ...args,
  "--token",
  env.VERCEL_TOKEN,
  ...(env.VERCEL_SCOPE ? ["--scope", env.VERCEL_SCOPE] : []),
];
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const deploy = spawnSync(npx, cliArgs(["deploy", "--yes", "--environment", "preview", "--meta", `commit=${commit}`]), {
  cwd: dir,
  encoding: "utf8",
  shell: process.platform === "win32",
});
const url = (deploy.stdout.match(/https:\/\/[^\s]+\.vercel\.app/g) ?? []).pop();
if (deploy.status !== 0 || !url) {
  console.error(deploy.stderr.replaceAll(env.VERCEL_TOKEN, "***").slice(-3000));
  throw new Error("El despliegue falló.");
}
console.log(`Preview: ${url}`);

// 5. Alias fijo para la APK.
const aliasRun = spawnSync(npx, cliArgs(["alias", "set", url, alias]), {
  cwd: dir,
  encoding: "utf8",
  shell: process.platform === "win32",
});
const stableUrl = aliasRun.status === 0 ? `https://${alias}` : url;
if (aliasRun.status !== 0) console.warn(`No se pudo reservar ${alias}; se usa la URL del deploy.`);
try {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
} catch {
  console.warn(`Aviso: no se pudo borrar la carpeta temporal ${dir}.`);
}

Object.assign(local, { project, previewUrl: url, stagingUrl: stableUrl, commit, branch, deployedAt: new Date().toISOString() });
fs.writeFileSync(localFile, JSON.stringify(local, null, 2));
console.log(`URL de staging para la APK: ${stableUrl}`);
