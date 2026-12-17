/**
 * Convierte el proyecto Supabase whatxia-driver-v1 en el staging de WhatXia.
 *
 *   node scripts/staging/apply-driver-v1.mjs [--preflight-only]
 *
 * 1. Regenera los scripts (build-init-driver-v1.mjs).
 * 2. Preflight de solo lectura + comprobaciones de seguridad.
 * 3. Ejecuta 10_init_staging.sql (una transacción con validaciones; si algo falla, nada queda).
 *
 * Conexión: STAGING_DB_URL (pg) si existe; si no, la sesión de Supabase CLI
 * (`supabase db query --remote=<ref>`), sin contraseña de base.
 * Bloqueado contra producción por guard.mjs.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { loadStagingEnv, pgConfig, root } from "./guard.mjs";

const env = loadStagingEnv();
console.log(`Staging: proyecto ${env.ref} (producción ${env.prodRef} bloqueada).`);

execFileSync(process.execPath, [path.join(root, "scripts", "staging", "build-init-driver-v1.mjs")], {
  stdio: "inherit",
});
const dir = path.join(root, "supabase", "staging", "driver-v1");
const fileOf = (f) => path.join(dir, f);
const read = (f) => fs.readFileSync(fileOf(f), "utf8");

/** Ejecutor por pg (contraseña de base) o por Supabase CLI (sesión). */
async function openDb() {
  if (env.STAGING_DB_URL) {
    const client = new pg.Client(pgConfig(env));
    client.on("notice", (n) => console.log(`  NOTICE: ${n.message}`));
    await client.connect();
    return {
      via: "pg",
      async readOnly(sql) {
        await client.query("begin read only");
        try {
          return (await client.query(sql)).rows;
        } finally {
          await client.query("rollback");
        }
      },
      async run(file) {
        try {
          await client.query(read(file));
        } catch (error) {
          await client.query("rollback").catch(() => undefined);
          throw error;
        }
      },
      query: async (sql) => (await client.query(sql)).rows,
      close: () => client.end(),
    };
  }
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const cli = (args) => {
    const r = spawnSync(npx, ["--yes", "supabase@3.6.0", "db", "query", `--remote=${env.ref}`, "-o", "json", ...args], {
      encoding: "utf8",
      shell: process.platform === "win32",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, SUPABASE_YES: "1" },
    });
    if (r.status !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n"));
    const out = r.stdout;
    const start = out.indexOf("{");
    return start >= 0 ? JSON.parse(out.slice(start)).rows ?? [] : [];
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wx-sql-"));
  const tmpFile = (sql) => {
    const f = path.join(tmp, `q${Date.now()}.sql`);
    fs.writeFileSync(f, sql);
    return f;
  };
  return {
    via: "Supabase CLI",
    readOnly: async (sql) => cli(["--read-only", "-f", tmpFile(sql)]),
    run: async (file) => void cli(["--yes", "-f", fileOf(file)]),
    query: async (sql) => cli(["--read-only", "-f", tmpFile(sql)]),
    close: async () => fs.rmSync(tmp, { recursive: true, force: true }),
  };
}

const db = await openDb();
console.log(`Conexión: ${db.via}`);
try {
  const [state] = await db.query("select to_regclass('staging_meta.bootstrap_runs') is not null as initialized");
  if (state?.initialized) {
    const [run] = await db.query("select source_commit, migrations, applied_at from staging_meta.bootstrap_runs order by id desc limit 1");
    console.log("✔ Staging ya inicializado:", run);
    process.exit(0);
  }
  // ---- Preflight (solo lectura)
  const rows = await db.readOnly(read("00_preflight_readonly.sql"));
  const by = (tipo) => rows.filter((r) => r.tipo === tipo);
  console.log("\nPreflight:");
  for (const tipo of ["tabla", "filas", "política", "trigger", "función", "event trigger", "tipo", "vista", "esquema", "bucket", "extensión"]) {
    const list = by(tipo);
    if (!list.length) continue;
    const shown =
      tipo === "extensión"
        ? list.map((r) => r.objeto).join(", ")
        : list.map((r) => `${r.objeto}${r.detalle ? ` (${String(r.detalle).slice(0, 70)})` : ""}`).join("\n    ");
    console.log(`  ${tipo} [${list.length}]:\n    ${shown}`);
  }
  fs.writeFileSync(path.join(dir, "preflight-result.local.json"), JSON.stringify(rows, null, 2));

  const problems = [];
  if (by("ya existe trips")[0]?.objeto !== "no") problems.push("public.trips ya existe (¿ya inicializado?)");
  const publicTables = by("tabla").filter((r) => r.objeto.startsWith("public.")).map((r) => r.objeto.slice(7));
  const extra = publicTables.filter((t) => !["drivers", "driver_documents", "driver_vehicles"].includes(t));
  if (!publicTables.includes("driver_vehicles")) problems.push("falta public.driver_vehicles (¿proyecto equivocado?)");
  if (extra.length) problems.push(`tablas no previstas en public: ${extra.join(", ")}`);
  for (const r of by("filas")) if (Number(r.detalle) > 0) problems.push(`${r.objeto} tiene ${r.detalle} filas`);
  if (by("vista").length) problems.push("hay vistas en public");
  const fnRefs = await db.query(
    `select p.oid::regprocedure::text as f from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.prosrc ~* '\\m(public\\.)?(drivers|driver_documents|driver_vehicles)\\M'`,
  );
  if (fnRefs.length) problems.push(`funciones que nombran las tablas heredadas: ${fnRefs.map((r) => r.f).join(", ")}`);

  if (problems.length) {
    console.error("\n✖ Preflight NO superado:\n  - " + problems.join("\n  - "));
    process.exitCode = 1;
  } else {
    console.log("\n✔ Preflight superado.");
    if (!process.argv.includes("--preflight-only")) {
      console.log("\nAplicando 10_init_staging.sql…");
      const started = Date.now();
      try {
        await db.run("10_init_staging.sql");
      } catch (error) {
        console.error(`✖ Inicialización revertida por completo: ${error.message}`);
        process.exitCode = 1;
      }
      if (!process.exitCode) {
        const [summary] = await db.query(`
          select (select count(*) from pg_tables where schemaname = 'public') as public_tables,
                 (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity) as without_rls,
                 (select count(*) from pg_tables where schemaname = 'legacy_v1') as legacy_tables,
                 (select string_agg(slug, ',' order by slug) from public.cities where active) as cities,
                 (select count(*) from public.drivers) as drivers,
                 (select source_commit || ' · ' || migrations || ' migraciones' from staging_meta.bootstrap_runs order by id desc limit 1) as run`);
        console.log(`✔ Staging inicializado en ${((Date.now() - started) / 1000).toFixed(1)} s`, summary);
      }
    }
  }
} finally {
  await db.close();
}
