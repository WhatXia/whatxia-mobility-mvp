-- Staging: columnas que existen en producción pero no están en ninguna migración
-- versionada (se aplicaron a mano). Ver docs/driver-app/INVENTARIO_ESQUEMA_2026-12-16.md.
-- Solo para que staging tenga la misma forma que producción. No aplicar en producción.

alter table public.drivers
  add column if not exists expo_push_token text,
  add column if not exists auth_user_id uuid;

-- Las RPC anónimas de whatxia-driver-v1 (set_driver_availability,
-- update_driver_location, lookup_driver_by_document, …) NO se crean en staging:
-- la app v2 usa solo la API del backend.
