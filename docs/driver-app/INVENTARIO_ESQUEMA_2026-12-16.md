# Inventario del esquema real (solo lectura) — 2026-12-16

Fuente: especificación OpenAPI de PostgREST del proyecto Supabase de producción, leída con la llave de servicio desde el entorno local. Solo metadatos: no se leyeron ni modificaron datos.

## Tablas expuestas (44)

- `app_role_permissions`
- `app_roles`
- `audit_logs`
- `bot_conversation_edges`
- `bot_conversation_node_media`
- `bot_conversation_nodes`
- `bot_conversation_tree_versions`
- `bot_conversation_trees`
- `bot_media_assets`
- `bot_message_categories`
- `bot_message_media`
- `bot_message_versions`
- `bot_messages`
- `bot_operational_status`
- `cities`
- `conversation_sessions`
- `conversation_tunnels`
- `document_reminders`
- `driver_auth_sessions`
- `driver_location_points`
- `driver_phone_change_requests`
- `driver_profile_audits`
- `driver_referral_links`
- `driver_referrals`
- `driver_telemetry_devices`
- `drivers`
- `fare_rules`
- `holidays`
- `launch_program_activation_runs`
- `launch_program_city_launches`
- `launch_program_outbound_messages`
- `launch_programs`
- `passenger_ratings`
- `passengers`
- `referral_attributions`
- `referral_events`
- `referral_pending`
- `route_favorites`
- `taximeter_test_runs`
- `taximeter_test_sessions`
- `trip_cancellations`
- `trip_driver_exclusions`
- `trips`
- `tunnel_messages`

## Funciones RPC en producción

| Función | Parámetros | ¿Definida en este repo? |
|---|---|---|
| `rls_auto_enable` |  | **no** |
| `register_driver_push_token` | p_document_id, p_expo_push_token | **no** |
| `update_driver_location` | p_accuracy_m, p_driver_id, p_lat, p_lng, p_phone | **no** |
| `set_driver_availability` | p_driver_id, p_is_available, p_phone | **no** |
| `identify_driver_by_document_id` | p_document_id | **no** |
| `activate_driver_session` | p_document_id, p_phone | **no** |
| `verify_driver_activation` | p_document_id, p_phone | **no** |
| `lookup_driver_by_document` | p_document_id | **no** |
| `deactivate_launch_program` | p_actor_email, p_actor_id, p_program_id, p_trigger_source | sí |

## Columnas relevantes para WhatXia Driver

**drivers**: `id`, `phone`, `name`, `plate`, `is_available`, `created_at`, `document_id`, `address`, `city`, `emergency_contact_name`, `emergency_contact_phone`, `vehicle_brand`, `vehicle_model`, `vehicle_color`, `vehicle_year`, `soat_expires_at`, `techno_expires_at`, `license_expires_at`, `documents_blocked`, `documents_blocked_reason`, `documents_reminder_sent_at`, `status`, `cancel_policy_count`, `suspended_until`, `city_id`, `email`, `operation_expires_at`, `password_hash`, `full_name`, `preferred_name`, `internal_notes`, `referral_code`, `last_lat`, `last_lng`, `last_accuracy_m`, `last_location_at`, `expo_push_token`, `auth_user_id`

**trips**: `id`, `passenger_phone`, `pickup_neighborhood`, `status`, `driver_id`, `driver_phone`, `driver_name`, `eta_minutes`, `rating`, `created_at`, `updated_at`, `passenger_id`, `search_deadline_at`, `continue_deadline_at`, `search_awaiting_continue`, `pickup_lat`, `pickup_lng`, `pickup_place_id`, `pickup_label`, `dropoff_lat`, `dropoff_lng`, `dropoff_place_id`, `dropoff_label`, `distance_meters`, `duration_seconds`, `quoted_fare`, `currency`, `city_id`, `search_reminder_count`, `started_at`, `finished_at`, `final_fare`, `wait_seconds`

**driver_auth_sessions**: `phone`, `driver_id`, `created_at`, `token_hash`, `whatsapp_authenticated`

Columnas de `drivers` que no aparecen en las migraciones de este repo: `internal_notes`, `last_accuracy_m`, `last_location_at`, `expo_push_token`, `auth_user_id`. Vienen de las migraciones de `whatxia-driver` / `whatxia-driver-v1` o se aplicaron a mano.

## Conclusiones

- No existe tabla de vehículos: el vehículo son columnas de `drivers`.
- No existe columna de foto del conductor ni código de seguridad del viaje.
- `drivers.expo_push_token` y `auth_user_id` ya existen: sirven para push y para un futuro JWT por conductor.
- Las RPC marcadas **no** deben versionarse (exportar su definición desde el SQL editor) antes de retirarlas.
