/**
 * Genera supabase/staging/950_staging_seed.sql (ignorado por Git) con cuentas
 * de prueba para staging: 2 conductores en Ibagué y 1 pasajero.
 * La contraseña de prueba se genera al azar y se guarda en
 * supabase/staging/staging-credentials.local.json (también ignorado por Git).
 *
 * Uso: node scripts/staging/build-seed.mjs   (luego volver a correr build-bootstrap.mjs)
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes, scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import { root } from "./guard.mjs";

const scrypt = promisify(scryptCb);

async function hashPassword(plain) {
  // Mismo formato que src/lib/driver-password.ts: scrypt$<salt>$<hash>
  const salt = randomBytes(16);
  const derived = await scrypt(plain, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

const credsFile = path.join(root, "supabase", "staging", "staging-credentials.local.json");
const existing = fs.existsSync(credsFile) ? JSON.parse(fs.readFileSync(credsFile, "utf8")) : null;
const password = existing?.password ?? `wx-${randomBytes(6).toString("base64url")}`;

const drivers = [
  { id: "5ac0ffee-0000-4000-8000-000000000001", doc: "9000000001", phone: "573000000001", name: "Conductor Prueba Uno", plate: "TST001" },
  { id: "5ac0ffee-0000-4000-8000-000000000002", doc: "9000000002", phone: "573000000002", name: "Conductor Prueba Dos", plate: "TST002" },
];
const passenger = { id: "5ac0ffee-0000-4000-8000-0000000000a1", phone: "573000000099", name: "Pasajero Prueba" };

const DOLLAR = "$";
const block = `${DOLLAR}${DOLLAR}`;
const lines = [
  "-- Datos de prueba de STAGING (generado por scripts/staging/build-seed.mjs).",
  "-- Teléfonos 5730000000xx: no son números reales.",
  `do ${block} declare ibague uuid := (select id from public.cities where slug = 'ibague'); begin`,
];
for (const d of drivers) {
  const hash = await hashPassword(password);
  lines.push(
    `  insert into public.drivers (id, phone, name, full_name, plate, document_id, city, city_id, status, is_available,
     vehicle_brand, vehicle_model, vehicle_color, vehicle_year,
     soat_expires_at, techno_expires_at, license_expires_at, operation_expires_at, password_hash)
   values ('${d.id}', '${d.phone}', '${d.name}', '${d.name}', '${d.plate}', '${d.doc}', 'Ibagué', ibague, 'active', false,
     'Hyundai', 'Atos', 'Amarillo', 2016,
     now() + interval '1 year', now() + interval '1 year', now() + interval '3 years', now() + interval '1 year', '${hash}')
   on conflict (id) do update set password_hash = excluded.password_hash, status = 'active', city_id = excluded.city_id;`,
  );
}
lines.push(
  `  insert into public.passengers (id, phone, name, full_name, preferred_name, city_id)
   values ('${passenger.id}', '${passenger.phone}', '${passenger.name}', '${passenger.name}', 'Pasajero', ibague)
   on conflict (id) do nothing;`,
  `end ${block};`,
  "",
);

fs.writeFileSync(path.join(root, "supabase", "staging", "950_staging_seed.sql"), lines.join("\n"));
fs.writeFileSync(
  credsFile,
  JSON.stringify(
    { password, drivers: drivers.map(({ doc, phone, name }) => ({ document_id: doc, phone, name })), passenger },
    null,
    2,
  ),
);
console.log("950_staging_seed.sql generado. Credenciales de prueba en", path.relative(root, credsFile));
