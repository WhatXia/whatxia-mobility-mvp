/**
 * Crea el esquema completo + datos de prueba en la base de STAGING.
 *
 *   node scripts/staging/apply-bootstrap.mjs
 *
 * - Regenera semilla y bootstrap.sql.
 * - Se niega si la base no es la de staging (guard.mjs) o si ya tiene el esquema.
 * - Todo en UNA transacción: si algo falla, la base queda como estaba.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { loadStagingEnv, root } from "./guard.mjs";

const env = loadStagingEnv({ need: ["STAGING_DB_URL"] });
console.log(`Staging: proyecto ${env.ref} (producción ${env.prodRef} bloqueada).`);

for (const script of ["build-seed.mjs", "build-bootstrap.mjs"]) {
  execFileSync(process.execPath, [path.join(root, "scripts", "staging", script)], { stdio: "ignore" });
}
const sql = fs
  .readFileSync(path.join(root, "supabase", "staging", "bootstrap.sql"), "utf8")
  // Las migraciones que traen su propio BEGIN/COMMIT cerrarían la transacción global.
  .replace(/^\s*(begin|commit)\s*;\s*$/gim, "-- ($1 retirado: transacción global)");

const client = new pg.Client({
  connectionString: env.STAGING_DB_URL,
  ssl: { rejectUnauthorized: false },
});
await client.connect();
try {
  const { rows } = await client.query("select to_regclass('public.trips') is not null as exists");
  if (rows[0].exists && !process.argv.includes("--force")) {
    console.log("La base de staging ya tiene el esquema (public.trips existe). Nada que hacer.");
    process.exit(0);
  }
  await client.query("begin");
  await client.query(sql);
  await client.query("commit");
  const check = await client.query(`
    select
      (select count(*) from information_schema.tables where table_schema = 'public') as tables,
      (select count(*) from public.cities) as cities,
      (select count(*) from public.fare_rules where active) as fare_rules,
      (select count(*) from public.drivers) as drivers,
      (select count(*) from public.passengers) as passengers`);
  console.log("Esquema aplicado:", check.rows[0]);
} catch (error) {
  await client.query("rollback").catch(() => undefined);
  console.error("Falló; no se aplicó nada:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
