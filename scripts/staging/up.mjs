/**
 * Staging de punta a punta, deteniéndose en el primer fallo:
 *   0. connect           (claves desde Supabase CLI y Vercel CLI → .env.staging.local)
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
import { root } from "./guard.mjs";

const app = path.resolve(root, "..", "whatxia-driver-v1");
const script = (name) => path.join(root, "scripts", "staging", name);

function step(label, cmd, args, cwd = root) {
  console.log(`\n=== ${label}`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" && cmd !== process.execPath });
  if (r.status !== 0) {
    console.error(`\n✖ Se detuvo en: ${label}`);
    process.exit(r.status ?? 1);
  }
}

step("Credenciales desde las CLI", process.execPath, [script("connect.mjs")]);
step("Base de staging", process.execPath, [script("apply-driver-v1.mjs")]);
step("Vercel Preview", process.execPath, [script("deploy-preview.mjs")]);
step("Prueba de humo", process.execPath, [script("verify-staging.mjs")]);
step("Preparar APK", process.execPath, [path.join(app, "scripts", "prepare-staging-apk.mjs")], app);
if (process.argv.includes("--apk")) {
  step("Compilar APK (EAS)", "eas", ["build", "--profile", "staging", "--platform", "android", "--non-interactive", "--no-wait"], app);
}
console.log("\n✔ Staging operativo.");
