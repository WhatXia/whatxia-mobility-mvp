/**
 * Staging de punta a punta, deteniéndose en el primer fallo:
 *   1. apply-driver-v1   (preflight + inicialización; se salta si ya está inicializado)
 *   2. deploy-preview    (proyecto Vercel separado, solo Preview)
 *   3. verify-staging    (prueba de humo del ciclo completo)
 *   4. whatxia-driver-v1/scripts/prepare-staging-apk.mjs (URL + pruebas de la app)
 *   5. eas build --profile staging --platform android  (solo con --apk)
 *
 *   node scripts/staging/up.mjs [--apk]
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";
import { loadStagingEnv, pgConfig, root } from "./guard.mjs";

const env = loadStagingEnv({ need: ["STAGING_DB_URL", "STAGING_SUPABASE_ANON_KEY", "VERCEL_TOKEN"] });
const app = path.resolve(root, "..", "whatxia-driver-v1");

function step(label, cmd, args, cwd = root) {
  console.log(`\n=== ${label}`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" && cmd !== process.execPath });
  if (r.status !== 0) {
    console.error(`\n✖ Se detuvo en: ${label}`);
    process.exit(r.status ?? 1);
  }
}

const client = new pg.Client(pgConfig(env));
await client.connect();
const initialized = (await client.query("select to_regclass('staging_meta.bootstrap_runs') is not null as ok")).rows[0].ok;
await client.end();

if (initialized) console.log("Base de staging ya inicializada: se omite apply-driver-v1.");
else step("Base de staging", process.execPath, [path.join(root, "scripts", "staging", "apply-driver-v1.mjs")]);
step("Vercel Preview", process.execPath, [path.join(root, "scripts", "staging", "deploy-preview.mjs")]);
step("Prueba de humo", process.execPath, [path.join(root, "scripts", "staging", "verify-staging.mjs")]);
step("Preparar APK", process.execPath, [path.join(app, "scripts", "prepare-staging-apk.mjs")], app);
if (process.argv.includes("--apk")) {
  step("Compilar APK (EAS)", "eas", ["build", "--profile", "staging", "--platform", "android", "--non-interactive", "--no-wait"], app);
}
console.log("\n✔ Staging operativo.");
