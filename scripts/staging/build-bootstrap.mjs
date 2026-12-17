/**
 * Genera supabase/staging/bootstrap.sql: el esquema completo de WhatXia para un
 * proyecto Supabase NUEVO (staging), en el orden en que se aplica.
 *
 *   1. whatxia-mobility-mvp/supabase/migrations   001…046 (bot). 047/048 excluidas:
 *      solo insertan ciudades de Nariño, no cambian el esquema (decisión 2026-12-16).
 *   2. whatxia-operations-panel/supabase/migrations 001…012 (panel: crea bot_messages)
 *   2b. whatxia-mobility-mvp/supabase/migrations   049… (049 actualiza bot_messages del panel)
 *   3. whatxia-driver/supabase/migrations          (columnas last_* de ubicación)
 *   4. supabase/staging/900_staging_extras.sql     (columnas aplicadas a mano en prod)
 *   5. supabase/staging/950_staging_seed.sql       (datos de prueba, si existe)
 *
 * Uso: node scripts/staging/build-bootstrap.mjs [--repos <carpeta con los repos hermanos>]
 * No se conecta a ninguna base: solo escribe un archivo.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const reposArg = process.argv.indexOf("--repos");
const repos = reposArg > 0 ? path.resolve(process.argv[reposArg + 1]) : path.resolve(root, "..");

const sources = [
  { label: "whatxia-mobility-mvp", dir: path.join(root, "supabase", "migrations"), only: /^0([0-3]\d|4[0-6])_.*\.sql$/ },
  { label: "whatxia-operations-panel", dir: path.join(repos, "whatxia-operations-panel", "supabase", "migrations") },
  { label: "whatxia-mobility-mvp", dir: path.join(root, "supabase", "migrations"), only: /^(049|0[5-9]\d|[1-9]\d\d)_.*\.sql$/ },
  { label: "whatxia-driver", dir: path.join(repos, "whatxia-driver", "supabase", "migrations") },
  { label: "staging", dir: path.join(root, "supabase", "staging"), only: /^9\d\d_.*\.sql$/ },
];

const parts = [
  "-- =====================================================================",
  "-- WhatXia — bootstrap de STAGING (generado; no editar a mano)",
  `-- Generado: ${new Date().toISOString()}`,
  "-- Aplicar SOLO en el proyecto Supabase de staging (SQL Editor → Run).",
  "-- =====================================================================",
  "",
];
const manifest = [];

for (const source of sources) {
  if (!fs.existsSync(source.dir)) {
    console.error(`Falta la carpeta ${source.dir}`);
    process.exit(1);
  }
  const files = fs
    .readdirSync(source.dir)
    .filter((f) => f.endsWith(".sql") && (!source.only || source.only.test(f)))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(source.dir, file), "utf8").replace(/^﻿/, "");
    parts.push(`-- >>> ${source.label}/${file}`, sql.trimEnd(), `-- <<< ${source.label}/${file}`, "");
    manifest.push(`${source.label}/${file}`);
  }
}

const out = path.join(root, "supabase", "staging", "bootstrap.sql");
fs.writeFileSync(out, parts.join("\n"));
console.log(`bootstrap.sql: ${manifest.length} archivos`);
for (const m of manifest) console.log(`  ${m}`);
