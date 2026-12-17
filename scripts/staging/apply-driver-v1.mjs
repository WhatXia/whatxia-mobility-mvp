/**
 * Convierte el proyecto Supabase whatxia-driver-v1 en el staging de WhatXia.
 *
 *   node scripts/staging/apply-driver-v1.mjs [--preflight-only]
 *
 * 1. Regenera los scripts (build-init-driver-v1.mjs).
 * 2. Preflight de solo lectura + comprobaciones de seguridad.
 * 3. Ejecuta 10_init_staging.sql (una transacción con validaciones; si algo falla, nada queda).
 * Bloqueado contra producción por guard.mjs (URL, llaves y STAGING_DB_URL).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { loadStagingEnv, pgConfig, root } from "./guard.mjs";

const env = loadStagingEnv({ need: ["STAGING_DB_URL"] });
console.log(`Staging: proyecto ${env.ref} (producción ${env.prodRef} bloqueada).`);

execFileSync(process.execPath, [path.join(root, "scripts", "staging", "build-init-driver-v1.mjs")], {
  stdio: "inherit",
});
const dir = path.join(root, "supabase", "staging", "driver-v1");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");

const client = new pg.Client(pgConfig(env));
client.on("notice", (n) => console.log(`  NOTICE: ${n.message}`));
await client.connect();
try {
  // ---- Preflight (solo lectura)
  await client.query("begin read only");
  const { rows } = await client.query(read("00_preflight_readonly.sql"));
  await client.query("rollback");
  const by = (tipo) => rows.filter((r) => r.tipo === tipo);
  console.log("\nPreflight:");
  for (const tipo of ["tabla", "filas", "política", "trigger", "función", "event trigger", "tipo", "vista", "esquema", "bucket", "extensión"]) {
    const list = by(tipo);
    if (!list.length) continue;
    const shown = tipo === "extensión" ? list.map((r) => r.objeto).join(", ") : list.map((r) => `${r.objeto}${r.detalle ? ` (${r.detalle.slice(0, 70)})` : ""}`).join("\n    ");
    console.log(`  ${tipo} [${list.length}]:\n    ${shown}`);
  }
  const fs_ = fs;
  fs_.writeFileSync(path.join(dir, "preflight-result.local.json"), JSON.stringify(rows, null, 2));

  const problems = [];
  if (by("ya existe trips")[0]?.objeto !== "no") problems.push("public.trips ya existe (¿ya inicializado?)");
  const publicTables = by("tabla").filter((r) => r.objeto.startsWith("public.")).map((r) => r.objeto.slice(7));
  const extra = publicTables.filter((t) => !["drivers", "driver_documents", "driver_vehicles"].includes(t));
  if (!publicTables.includes("driver_vehicles")) problems.push("falta public.driver_vehicles (¿proyecto equivocado?)");
  if (extra.length) problems.push(`tablas no previstas en public: ${extra.join(", ")}`);
  for (const r of by("filas")) if (Number(r.detalle) > 0) problems.push(`${r.objeto} tiene ${r.detalle} filas`);
  if (by("vista").length) problems.push("hay vistas en public");
  const fnRefs = await client.query(
    `select p.oid::regprocedure::text as f from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prosrc ~* '\\m(public\\.)?(drivers|driver_documents|driver_vehicles)\\M'`,
  );
  if (fnRefs.rows.length) problems.push(`funciones que nombran las tablas heredadas: ${fnRefs.rows.map((r) => r.f).join(", ")}`);

  if (problems.length) {
    console.error("\n✖ Preflight NO superado:\n  - " + problems.join("\n  - "));
    process.exit(1);
  }
  console.log("\n✔ Preflight superado.");
  if (process.argv.includes("--preflight-only")) process.exit(0);

  // ---- Inicialización (una transacción; el archivo trae begin/commit y validaciones)
  console.log("\nAplicando 10_init_staging.sql…");
  const started = Date.now();
  try {
    await client.query(read("10_init_staging.sql"));
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    console.error(`✖ Inicialización revertida por completo: ${error.message}`);
    if (error.where) console.error(`  en: ${String(error.where).slice(0, 300)}`);
    process.exit(1);
  }
  const meta = await client.query("select * from staging_meta.bootstrap_runs order by id desc limit 1");
  const summary = await client.query(`
    select (select count(*) from pg_tables where schemaname = 'public') as public_tables,
           (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity) as without_rls,
           (select count(*) from pg_tables where schemaname = 'legacy_v1') as legacy_tables,
           (select string_agg(slug, ',' order by slug) from public.cities where active) as cities,
           (select count(*) from public.drivers) as drivers`);
  console.log(`✔ Staging inicializado en ${((Date.now() - started) / 1000).toFixed(1)} s`, summary.rows[0], meta.rows[0]);
} finally {
  await client.end();
}
