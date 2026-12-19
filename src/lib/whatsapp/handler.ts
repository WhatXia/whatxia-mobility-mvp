import type { IncomingMessage } from "@/types";
import {
  cancelTripAsDriver,
  cancelTripAsPassenger,
  cancelTripByPhone,
  handlePassengerYaVoy,
  parseCancelCausalButton,
  parseCancelServicioButton,
  parseYaVoyButton,
  sendDriverCancelCausalMenu,
} from "@/lib/cancellations";
import {
  handleSearchCancel,
  handleSearchContinue,
  parseSearchCancelButton,
  parseSearchContinueButton,
  processDueSearchTimeouts,
} from "@/lib/search";
import {
  handleDriverAccept,
  handleDriverEta,
  handleDriverFinalizarViaje,
  handleDriverIniciarViaje,
  handleDriverLlegue,
  handleDriverNavegarDestino,
  handleDriverReject,
  handleDriverVerUbicacion,
  parseDriverButton,
} from "@/lib/dispatch";
import {
  handleBookingMessage,
  isBookingState,
  startBookingFromIntent,
  BOOKING_BUTTON_IDS,
} from "@/lib/booking/flow";
import {
  isGreetingOnly,
  parseMobilityIntent,
  type MobilityIntentResult,
} from "@/lib/booking/intent";
import { cms } from "@/lib/bot-cms/copy";
import {
  continueDriverRegistration,
  getActiveRegistrationSession,
  handleDriverRegistrationButton,
  isDriverRegistrationButton,
  startDriverRegistration,
} from "@/lib/driver-registration";
import {
  continueDriverLogin,
  continueDriverPasswordReset,
  continueDriverPasswordSetup,
  continueDriverPreferredName,
  getActiveDriverPreferredNameSession,
  getActiveLoginSession,
  getActivePasswordResetSession,
  getActivePasswordSetupSession,
  handleDriverAuthButton,
  isDriverAuthButton,
  requireDriverAuthenticated,
  routeAuthenticatedDriverEntry,
} from "@/lib/driver-auth";
import {
  continueDriverUpdate,
  getActiveUpdateSession,
  handleUpdateCategorySelection,
  handleUpdateFlowButton,
  isUpdateFlowButton,
  UPDATE_CATEGORY_IDS,
} from "@/lib/driver-update";
import {
  continueDriverPhoneChange,
  getActivePhoneChangeSession,
  handlePhoneChangeConfirmButton,
  parsePhoneChangeButton,
} from "@/lib/driver-phone-change";
import {
  ACTUALIZAR_DOCUMENTOS_ID,
  continueExpiredDocumentsUpdate,
  getActiveExpiredDocsSession,
  startExpiredDocumentsUpdate,
} from "@/lib/driver-expired-docs-update";
import {
  DRIVER_MENU_IDS,
  handleDriverAccountMenu,
  handleDriverContactAdmin,
  handleDriverNavBackToAccount,
  handleDriverNavBackToMain,
  handleDriverNavBackToProfile,
  handleDriverProfile,
  handleDriverReport,
  handleToggleAvailability,
  handleUpdateDriverData,
  sendDriverMainMenu,
  sendDriverProfileMenu,
  sendDriverSupportMenu,
} from "@/lib/driver-menu";
import { handleDriverPerformance } from "@/lib/driver-performance";
import {
  handlePassengerRating,
  handlePostRatingChoice,
  parsePostRatingButton,
  parseRatingButton,
} from "@/lib/rating";
import {
  handleDriverRatesPassenger,
  parseDriverRatesPassengerButton,
} from "@/lib/reputation";

import {
  continueFavoriteFlow,
  getActiveFavoriteSession,
  handleFavoriteNameChoice,
  handleFavoriteOfferChoice,
  handleUseFavorite,
  parseFavoriteNameButton,
  parseFavoriteOfferButton,
  parseFavoriteUseButton,
  sendPassengerActionMenu,
} from "@/lib/route-favorites";


import {
  handleTaximeterMessage,
  isTaximeterButton,
  getTaximeterSession,
} from "@/lib/taximeter-test";
import { findDriverByPhone } from "@/lib/supabase/drivers";
import { allowDriverWhatsAppOperation } from "@/lib/driver-whatsapp-operations";
import { findPassengerByPhone } from "@/lib/supabase/passengers";
import {
  continuePreferredNameFlow,
  ensureIdentityOrPrompt,
  isWaitingIdentity,
} from "@/lib/preferred-name";
import {
  resolvePassengerForServiceRequest,
  handlePreLaunchNewUserIfNeeded,
} from "@/lib/passenger-access";
import {
  accessDeniedMessage,
  canPassengerRequestService,
  isPreLaunchMode,
} from "@/lib/passenger-status";
import {
  drainLaunchOutboundQueue,
  processDueLaunchProgramClosures,
} from "@/lib/launch-programs/config";
import { handleMaintenanceIfNeeded } from "@/lib/bot-operational-status/config";
import {
  captureReferralCodeFromInbound,
} from "@/lib/referrals";
import { isReferralOnlyMessage } from "@/lib/referrals/codes";
import {
  handleDriverReferralCopy,
  handleDriverReferrals,
  handleDriverReferralShare,
} from "@/lib/referrals/bot";
import { sendTextMessage } from "@/lib/whatsapp/client";

import {
  clearSession,
  getSession,
  upsertSession,
} from "@/lib/sessions";
import {
  notifyIfTunnelClosed,
  routeTunnelLocation,
  routeTunnelMessage,
} from "@/lib/tunnels";
import { getTrip, samePhone } from "@/lib/trips";

export const BUTTON_IDS = {
  SOLICITAR_SERVICIO: "solicitar_servicio",
  CANCELAR: "cancelar",
} as const;

const GREETINGS = new Set([
  "hola",
  "buenas",
  "buenos dias",
  "buenas tardes",
  "buenas noches",
]);


/** Frases exactas (tras normalizar) que abren el módulo conductor. */
const DRIVER_INTENT_EXACT = new Set([
  "quiero ser conductor",
  "ser conductor",
  "conductor",
  "soy conductor",
  "trabajar como conductor",
  "trabajo como conductor",
  "modo conductor",
  "menu conductor",
  "menu del conductor",
  "modulo conductor",
]);

/** Intenciones equivalentes (texto normalizado). */
const DRIVER_INTENT_PATTERNS: RegExp[] = [
  /\b(quiero|deseo|me gustaria)\s+(ser|hacerme)\s+conductor\b/,
  /\b(soy|trabajo como|trabajar como)\s+conductor\b/,
  /\b(registrarme|inscribirme|registro)\s+(como\s+)?conductor\b/,
  /\b(modo|menu|modulo)\s+(de\s+|del\s+)?conductor\b/,
  /\bhacerme\s+conductor\b/,
];

function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/** WhatsApp suele enviar 🚖/🚕 con Variation Selector-16 (U+FE0F). */
function stripEmojiVariationSelectors(text: string): string {
  return text.replace(/\uFE0F|\uFE0E/g, "");
}

function codePointsHex(text: string | null): string[] {
  if (!text) {
    return [];
  }
  return [...text].map((ch) => {
    const cp = ch.codePointAt(0);
    return cp == null ? "?" : cp.toString(16);
  });
}

/**
 * 🚖 / 🚕 exacto, con espacios, con VS16, o seguido de texto ("🚖 hola").
 * Debe evaluarse ANTES de parseMobilityIntent / saludo pasajero.
 */
export function matchesDriverTaxiEmoji(text: string | null): boolean {
  if (!text) {
    return false;
  }
  const cleaned = stripEmojiVariationSelectors(text).trim();
  if (!cleaned) {
    return false;
  }
  // Exacto o emoji al inicio + resto opcional (espacios / texto).
  return /^[🚖🚕](?:\s+.*)?$/u.test(cleaned);
}

function isGreeting(text: string | null): boolean {
  if (!text) {
    return false;
  }

  // "Hola", "Buenas tardes", "Hola, ¿cómo estás?"… (solo saludo, sin datos del viaje).
  return GREETINGS.has(normalizeText(text)) || isGreetingOnly(text);
}

/**
 * Intención de entrar al módulo conductor (emoji o frase).
 * No cubre booking de pasajero (“necesito un taxi”, etc.).
 */
export function isDriverIntent(text: string | null): boolean {
  if (!text) {
    return false;
  }

  // Emoji taxi ANTES de normalizar a minúsculas / clasificador de frases.
  if (matchesDriverTaxiEmoji(text)) {
    return true;
  }

  const trimmed = text.trim();
  const normalized = normalizeText(trimmed);
  if (!normalized) {
    return false;
  }

  if (DRIVER_INTENT_EXACT.has(normalized)) {
    return true;
  }

  return DRIVER_INTENT_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Log temporal de diagnóstico de enrutamiento (Sprint debug 🚖). */
function logRouteDiag(payload: {
  received: string | null;
  intentDetected: string;
  flowSelected: string;
  reason: string;
  extra?: Record<string, unknown>;
}) {
  console.log("[route:diag]", {
    received: payload.received,
    receivedCodePoints: codePointsHex(payload.received),
    intentDetected: payload.intentDetected,
    flowSelected: payload.flowSelected,
    reason: payload.reason,
    isDriverIntent: isDriverIntent(payload.received),
    matchesDriverTaxiEmoji: matchesDriverTaxiEmoji(payload.received),
    ...payload.extra,
  });
}

/**
 * Conductor existente → menú. Si no existe → inscripción (sin duplicar).
 */
async function routeDriverModuleEntry(phone: string): Promise<void> {
  const driver = await findDriverByPhone(phone);
  if (driver) {
    await routeAuthenticatedDriverEntry(phone, driver);
    console.log("[core-agent] módulo conductor → auth/menú", { phone });
    return;
  }

  await startDriverRegistration(phone);
  console.log("[core-agent] módulo conductor → inscripción", { phone });
}

/** Saludo: "¡Hola! Bienvenido a WhatXia. ¿A dónde vamos hoy?" y espera el destino. */
async function sendPassengerWelcomeMenu(phone: string, name: string) {
  await sendPassengerActionMenu(phone, name, {
    awaitDestination: true,
    defaultBody: await cms("P_WELCOME_ASK_DESTINATION"),
  });
}


async function startPassengerRequest(
  phone: string,
  name: string,
  intent: MobilityIntentResult | null = null,
): Promise<void> {
  console.log("[user-001:prelaunch] startPassengerRequest enter", {
    phone,
    preLaunch: await isPreLaunchMode(),
    source: "launch_programs.PIONEERS_USERS",
  });

  // BUG-001: identidad conocida (conductor) tiene prioridad sobre ensureIdentity/Pionero.
  const passenger = await resolvePassengerForServiceRequest(phone, name);
  if (!passenger) {
    return;
  }

  const displayName =
    passenger.preferred_name?.trim() ||
    passenger.name?.trim() ||
    name;
  await startBookingFromIntent(
    phone,
    displayName,
    {
      pickupText: intent?.pickupText ?? null,
      destinationText: intent?.destinationText ?? null,
    },
    // Mensaje escrito sin datos del viaje ("Necesito un taxi") → bienvenida.
    { welcome: Boolean(intent) },
  );
}

export async function handleIncomingMessage(
  message: IncomingMessage,
): Promise<void> {
  console.log("[whatsapp] mensaje recibido:", message);

  // TEMP DIAG: punto de entrada (equivalente a processIncomingMessage).
  logRouteDiag({
    received: message.text,
    intentDetected: "pending",
    flowSelected: "handleIncomingMessage",
    reason: "mensaje entrante; evaluación de ramas pendientes",
    extra: {
      phone: message.phone,
      button: message.button,
      hasLocation: Boolean(message.location),
    },
  });

  try {
    await processDueSearchTimeouts();
  } catch (error) {
    console.error("[search] processDueSearchTimeouts:", error);
  }

  // BUG-PIONEERS-003: cierre por ends_at (misma lógica que Desactivar).
  try {
    await processDueLaunchProgramClosures();
  } catch (error) {
    console.error("[launch-programs] processDueLaunchProgramClosures:", error);
  }

  // CFG-001: drenar cola de mensajes de activación masiva (best-effort).
  void drainLaunchOutboundQueue(25).catch((error) => {
    console.error("[launch-programs] drain outbound:", error);
  });

  // SYS-001: mantenimiento — no flujos conversacionales (usuarios/conductores).
  // Webhooks, crons y procesos automáticos de arriba no se bloquean.
  if (await handleMaintenanceIfNeeded(message.phone)) {
    logRouteDiag({
      received: message.text,
      intentDetected: "system_maintenance",
      flowSelected: "handleMaintenanceIfNeeded",
      reason:
        "SYS-001 MAINTENANCE → solo mensaje configurado; sin onboarding/servicios/login",
      extra: { phone: message.phone },
    });
    return;
  }

  // REF-005: REF DRV-XXXXX (wa.me) → stash + link_opened, luego saludo normal.
  try {
    const captured = await captureReferralCodeFromInbound(
      message.phone,
      message.text,
    );
    if (captured && isReferralOnlyMessage(message.text)) {
      message = { ...message, text: "hola" };
    }
  } catch (error) {
    console.error("[referrals] capture inbound:", error);
  }

  // HOTFIX: conductor registrado → nunca onboarding/Pionero ni creación de pasajero.
  // Cubre 🚖, "Iniciar sesión" y cualquier mensaje antes de los gates de pasajero.
  const registeredDriver = await findDriverByPhone(message.phone);
  if (registeredDriver) {
    const identitySession = await getSession(message.phone);
    if (isWaitingIdentity(identitySession)) {
      await clearSession(message.phone);
      console.log(
        "[hotfix:driver-route] limpiar sesión identidad pasajero (conductor registrado)",
        { phone: message.phone },
      );
    }

    if (isDriverAuthButton(message.button)) {
      logRouteDiag({
        received: message.text,
        intentDetected: "driver_auth_button",
        flowSelected: "handleDriverAuthButton_early",
        reason:
          "HOTFIX: Iniciar sesión / auth con conductor registrado; bypass Pionero",
        extra: { driverId: registeredDriver.id, button: message.button },
      });
      await handleDriverAuthButton(message.phone, message.button);
      return;
    }

    if (isDriverIntent(message.text)) {
      logRouteDiag({
        received: message.text,
        intentDetected: matchesDriverTaxiEmoji(message.text)
          ? "driver_taxi_emoji"
          : "driver_phrase",
        flowSelected: "routeDriverModuleEntry_early",
        reason:
          "HOTFIX: conductor registrado; bypass onboarding pasajero/Pionero",
        extra: { driverId: registeredDriver.id },
      });
      await routeDriverModuleEntry(message.phone);
      return;
    }

    // No ejecutar gates de pasajero (identidad / PRE_LAUNCH / Pionero) más abajo.
  } else {
    // USER-001: identidad en curso — solo usuarios que no son conductores registrados.
    if (await continuePreferredNameFlow(message)) {
      logRouteDiag({
        received: message.text,
        intentDetected: matchesDriverTaxiEmoji(message.text)
          ? "driver_emoji_but_swallowed"
          : "passenger_identity_session",
        flowSelected: "continuePreferredNameFlow",
        reason:
          "Sesión identidad pasajero activa; no continúa a solicitud de servicios",
      });
      return;
    }

    // Solicitud de servicio: no forzar onboarding Pionero / "hola" previo.
    // El nombre se captura después de la ubicación en booking.
    const isServiceRequestEntry =
      message.button === BUTTON_IDS.SOLICITAR_SERVICIO ||
      (Boolean(message.text) &&
        !message.button &&
        parseMobilityIntent(message.text).isServiceIntent);

    // USER-001 / CFG-001: !passenger && programa Pioneros activo → onboarding
    // (excepto entrada directa a solicitud de servicio).
    if (
      !isServiceRequestEntry &&
      (await handlePreLaunchNewUserIfNeeded(message.phone, message.name))
    ) {
      logRouteDiag({
        received: message.text,
        intentDetected: "pre_launch_new_user",
        flowSelected: "handlePreLaunchNewUserIfNeeded",
        reason:
          "!passenger && programa Pioneros activo → onboarding; return inmediato",
        extra: {
          preLaunch: await isPreLaunchMode(),
          source: "launch_programs.PIONEERS_USERS",
        },
      });
      return;
    }

    // USER-001: pasajero existente sin acceso — bloquea saludo/menú y Solicitar.
    {
      const existingPassenger = await findPassengerByPhone(message.phone);
      if (
        existingPassenger &&
        !canPassengerRequestService(existingPassenger.status)
      ) {
        const blockNow =
          message.button === BUTTON_IDS.SOLICITAR_SERVICIO ||
          (isGreeting(message.text) && !message.button);

        if (blockNow) {
          console.log("[user-001:prelaunch] rama PIONEER_EXISTENTE bloqueado", {
            phone: message.phone,
            status: existingPassenger.status,
            button: message.button,
            text: message.text,
          });
          await sendTextMessage(
            message.phone,
            await accessDeniedMessage(
              existingPassenger.status,
              existingPassenger.preferred_name,
            ),
          );
          return;
        }
      }
    }
  }

  // Conductor: captura preferred_name post-login (antes del flujo de pasajero).
  const driverPreferredSession = await getActiveDriverPreferredNameSession(
    message.phone,
  );
  if (driverPreferredSession) {
    const handled = await continueDriverPreferredName(
      message,
      driverPreferredSession,
    );
    if (handled) {
      logRouteDiag({
        received: message.text,
        intentDetected: matchesDriverTaxiEmoji(message.text)
          ? "driver_emoji_but_swallowed"
          : "driver_preferred_name_session",
        flowSelected: "continueDriverPreferredName",
        reason:
          "Sesión preferred_name de conductor activa; se evalúa ANTES de isDriverIntent",
      });
      return;
    }
  }

  const ratingButton = parseRatingButton(message.button);

  if (ratingButton) {
    await handlePassengerRating(
      message.phone,
      ratingButton.tripId,
      ratingButton.rating,
    );
    return;
  }

  const driverRatesPax = parseDriverRatesPassengerButton(message.button);
  if (driverRatesPax) {
    await handleDriverRatesPassenger(
      message.phone,
      driverRatesPax.tripId,
      driverRatesPax.rating,
    );
    return;
  }

  const postRatingButton = parsePostRatingButton(message.button);

  if (postRatingButton) {
    await handlePostRatingChoice(
      message.phone,
      message.name,
      postRatingButton.action,
      postRatingButton.tripId,
    );
    return;
  }

  const favoriteOffer = parseFavoriteOfferButton(message.button);
  if (favoriteOffer) {
    await handleFavoriteOfferChoice(
      message.phone,
      favoriteOffer.action,
      favoriteOffer.tripId,
    );
    return;
  }

  const favoriteName = parseFavoriteNameButton(message.button);
  if (favoriteName) {
    await handleFavoriteNameChoice(
      message.phone,
      favoriteName.kind,
      favoriteName.tripId,
    );
    return;
  }

  const favoriteUseId = parseFavoriteUseButton(message.button);
  if (favoriteUseId) {
    await handleUseFavorite(message.phone, message.name, favoriteUseId);
    return;
  }

  const cancelServicio = parseCancelServicioButton(message.button);

  if (cancelServicio) {
    const trip = await getTrip(cancelServicio.tripId);

    if (trip && samePhone(message.phone, trip.passengerPhone)) {
      await cancelTripAsPassenger(message.phone, cancelServicio.tripId);
      return;
    }

    if (!(await allowDriverWhatsAppOperation(message.phone, "cancel_menu"))) return;
    await sendDriverCancelCausalMenu(message.phone, cancelServicio.tripId);
    return;
  }

  const cancelCausal = parseCancelCausalButton(message.button);

  if (cancelCausal) {
    if (!(await allowDriverWhatsAppOperation(message.phone, "cancel_causal"))) return;
    await cancelTripAsDriver(
      message.phone,
      cancelCausal.tripId,
      cancelCausal.causal,
    );
    return;
  }

  const yaVoy = parseYaVoyButton(message.button);

  if (yaVoy) {
    await handlePassengerYaVoy(message.phone, yaVoy.tripId);
    return;
  }

  const searchContinue = parseSearchContinueButton(message.button);

  if (searchContinue) {
    await handleSearchContinue(message.phone, searchContinue.tripId);
    return;
  }

  const searchCancel = parseSearchCancelButton(message.button);

  if (searchCancel) {
    await handleSearchCancel(message.phone, searchCancel.tripId);
    return;
  }

  const driverButton = parseDriverButton(message.button);

  // Gestión de servicios del conductor: solo por WhatXia Driver si está apagada.
  if (driverButton && !(await allowDriverWhatsAppOperation(message.phone, driverButton.action))) {
    return;
  }

  if (driverButton?.action === "accept") {
    await handleDriverAccept(message.phone, driverButton.tripId);
    return;
  }

  if (driverButton?.action === "reject") {
    await handleDriverReject(message.phone, driverButton.tripId);
    return;
  }

  if (driverButton?.action === "eta") {
    await handleDriverEta(
      message.phone,
      driverButton.tripId,
      driverButton.minutes,
    );
    return;
  }

  if (driverButton?.action === "ver_ubicacion") {
    await handleDriverVerUbicacion(message.phone, driverButton.tripId);
    return;
  }

  if (driverButton?.action === "llegue") {
    await handleDriverLlegue(message.phone, driverButton.tripId);
    return;
  }

  if (driverButton?.action === "iniciar") {
    await handleDriverIniciarViaje(message.phone, driverButton.tripId);
    return;
  }

  if (driverButton?.action === "navegar") {
    await handleDriverNavegarDestino(message.phone, driverButton.tripId);
    return;
  }

  if (driverButton?.action === "finalizar") {
    await handleDriverFinalizarViaje(message.phone, driverButton.tripId);
    return;
  }

  // Auth: Iniciar sesión / Olvidé contraseña / Cerrar sesión
  if (isDriverAuthButton(message.button)) {
    await handleDriverAuthButton(message.phone, message.button);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.TOGGLE_AVAILABILITY) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    if (!(await allowDriverWhatsAppOperation(message.phone, "toggle_availability"))) return;
    await handleToggleAvailability(message.phone);
    return;
  }

  // Navegación jerárquica (máx. 3 botones): Mi cuenta → Perfil | Soporte
  if (message.button === DRIVER_MENU_IDS.MI_CUENTA) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverAccountMenu(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.REFERIDOS) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverReferrals(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.REFERIDOS_COPY) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverReferralCopy(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.REFERIDOS_SHARE) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverReferralShare(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.MI_PERFIL) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await sendDriverProfileMenu(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.SOPORTE) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await sendDriverSupportMenu(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.VOLVER_PRINCIPAL) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverNavBackToMain(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.VOLVER_CUENTA) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverNavBackToAccount(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.VOLVER_PERFIL) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverNavBackToProfile(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.RENDIMIENTO) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverPerformance(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.MIS_DATOS) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverProfile(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.ACTUALIZAR_DATOS) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleUpdateDriverData(message.phone);
    return;
  }

  if (message.button === ACTUALIZAR_DOCUMENTOS_ID) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await startExpiredDocumentsUpdate(message.phone);
    return;
  }

  if (
    message.button === UPDATE_CATEGORY_IDS.PERSONAL ||
    message.button === UPDATE_CATEGORY_IDS.VEHICLE ||
    message.button === UPDATE_CATEGORY_IDS.DOCUMENTS
  ) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleUpdateCategorySelection(message.phone, message.button);
    return;
  }

  if (isUpdateFlowButton(message.button)) {
    // Confirmación / post-menú: no exige re-auth si la sesión de update sigue abierta.
    const handled = await handleUpdateFlowButton(
      message.phone,
      message.button!,
    );
    if (handled) {
      return;
    }
  }

  const phoneChangeButton = parsePhoneChangeButton(message.button);
  if (phoneChangeButton) {
    await handlePhoneChangeConfirmButton(
      message.phone,
      phoneChangeButton.action,
      phoneChangeButton.requestId,
    );
    return;
  }

  if (message.button === DRIVER_MENU_IDS.REPORTAR) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverReport(message.phone);
    return;
  }

  if (message.button === DRIVER_MENU_IDS.CONTACTAR_ADMIN) {
    if (!(await requireDriverAuthenticated(message.phone))) {
      return;
    }
    await handleDriverContactAdmin(message.phone);
    return;
  }

  // Inscripción conductor: Cancelar / Salir / Continuar / Empezar de nuevo
  if (isDriverRegistrationButton(message.button)) {
    await handleDriverRegistrationButton(message.phone, message.button);
    return;
  }

  // Taxímetro de prueba: sesión activa o botones (🚖/🚕 abren módulo conductor).
  if (
    isTaximeterButton(message.button) ||
    (await getTaximeterSession(message.phone))
  ) {
    const handled = await handleTaximeterMessage(message);
    if (handled) {
      return;
    }
  }

  if (message.button === BUTTON_IDS.SOLICITAR_SERVICIO) {
    await startPassengerRequest(message.phone, message.name);
    return;
  }

  if (
    message.button === BOOKING_BUTTON_IDS.REQUEST_TRIP ||
    message.button === BOOKING_BUTTON_IDS.CANCEL_QUOTE ||
    message.button === BOOKING_BUTTON_IDS.CONFIRM_PLACE ||
    message.button === BOOKING_BUTTON_IDS.REJECT_PLACE ||
    message.button === BOOKING_BUTTON_IDS.SHARE_HINT ||
    message.button === BOOKING_BUTTON_IDS.SHARE_DROPOFF_LOCATION ||
    message.button === BOOKING_BUTTON_IDS.RETRY_DROPOFF_TEXT ||
    message.button?.startsWith(BOOKING_BUTTON_IDS.CANDIDATE_PREFIX)
  ) {
    const bookingSession = await getSession(message.phone);
    if (bookingSession && isBookingState(bookingSession.state)) {
      const handled = await handleBookingMessage(message, bookingSession);
      if (handled) {
        return;
      }
    }
  }

  if (message.button === BUTTON_IDS.CANCELAR) {
    await clearSession(message.phone);
    const cancelled = await cancelTripByPhone(message.phone);
    if (!cancelled) {
      await sendPassengerActionMenu(message.phone, message.name, {
        body: "Operación cancelada.",
      });
    }
    // Si canceló un viaje, cancelTripAsPassenger ya envió el menú de acción.
    return;
  }

  const session = await getSession(message.phone);

  // Booking geo/tarifa (texto, ubicación o confirmaciones).
  if (session && isBookingState(session.state)) {
    const handled = await handleBookingMessage(message, session);
    if (handled) {
      logRouteDiag({
        received: message.text,
        intentDetected: matchesDriverTaxiEmoji(message.text)
          ? "driver_emoji_but_swallowed"
          : "booking_session",
        flowSelected: "handleBookingMessage",
        reason: `Sesión booking activa (${session.state}); se evalúa ANTES de isDriverIntent`,
        extra: { sessionState: session.state },
      });
      return;
    }
  }

  // Cancelar viaje (texto): cierra el túnel de inmediato y no reenvía el mensaje.
  if (
    message.text &&
    !message.button &&
    normalizeText(message.text) === "cancelar"
  ) {
    await clearSession(message.phone);
    const cancelled = await cancelTripByPhone(message.phone);
    if (cancelled) {
      return;
    }
    await sendPassengerActionMenu(message.phone, message.name, {
      body: "Operación cancelada.",
    });
    return;
  }

  // Conversation Tunnel: ANTES del Core Agent y de flujos guiados.
  // Si hay túnel active/closing para este teléfono → enrutar y no continuar.
  if (message.location && !message.button) {
    const locationResult = await routeTunnelLocation(
      message.phone,
      message.location,
    );
    console.log("[tunnel:handler] location", {
      phone: message.phone,
      found: locationResult.found,
      tripId: locationResult.tripId,
      status: locationResult.status,
      outcome: locationResult.outcome,
      reason: locationResult.reason,
    });
    if (locationResult.outcome === "routed") {
      return;
    }
  }

  if (message.text && !message.button) {
    const tunnelResult = await routeTunnelMessage(
      message.phone,
      message.text,
    );

    console.log("[tunnel:handler]", {
      phone: message.phone,
      found: tunnelResult.found,
      tripId: tunnelResult.tripId,
      status: tunnelResult.status,
      outcome: tunnelResult.outcome,
      reason: tunnelResult.reason,
    });

    if (tunnelResult.outcome === "routed") {
      console.log("[tunnel:handler] enrutado → no pasa al Core Agent", {
        tripId: tunnelResult.tripId,
        status: tunnelResult.status,
      });
      return;
    }

    // Reasignación / búsqueda en curso: no caer al Core Agent.
    if (session?.state === "SEARCHING_DRIVER") {
      await sendTextMessage(
        message.phone,
        "Seguimos buscando un conductor para ti. Un momento, por favor.",
      );
      return;
    }

    console.log(
      "[tunnel:handler] sin túnel usable → continúa al Core Agent",
      {
        phone: message.phone,
        found: tunnelResult.found,
        tripId: tunnelResult.tripId,
        status: tunnelResult.status,
        reason: tunnelResult.reason,
      },
    );
  }

  const expiredDocsSession = await getActiveExpiredDocsSession(message.phone);

  if (expiredDocsSession) {
    const handled = await continueExpiredDocumentsUpdate(
      message,
      expiredDocsSession,
    );
    if (handled) {
      return;
    }
  }

  const phoneChangeSession = await getActivePhoneChangeSession(message.phone);

  if (phoneChangeSession) {
    const handled = await continueDriverPhoneChange(
      message,
      phoneChangeSession,
    );
    if (handled) {
      return;
    }
  }

  const updateSession = await getActiveUpdateSession(message.phone);

  if (updateSession) {
    const handled = await continueDriverUpdate(message, updateSession);
    if (handled) {
      return;
    }
  }

  const favoriteSession = await getActiveFavoriteSession(message.phone);

  if (favoriteSession) {
    const handled = await continueFavoriteFlow(message, favoriteSession);
    if (handled) {
      return;
    }
  }

  const registrationSession = await getActiveRegistrationSession(message.phone);

  if (registrationSession) {
    const handled = await continueDriverRegistration(
      message,
      registrationSession,
    );
    if (handled) {
      return;
    }
  }

  const passwordSetupSession = await getActivePasswordSetupSession(
    message.phone,
  );

  if (passwordSetupSession) {
    const handled = await continueDriverPasswordSetup(
      message,
      passwordSetupSession,
    );
    if (handled) {
      return;
    }
  }

  const passwordResetSession = await getActivePasswordResetSession(
    message.phone,
  );

  if (passwordResetSession) {
    const handled = await continueDriverPasswordReset(
      message,
      passwordResetSession,
    );
    if (handled) {
      return;
    }
  }

  const loginSession = await getActiveLoginSession(message.phone);

  if (loginSession) {
    const handled = await continueDriverLogin(message, loginSession);
    if (handled) {
      return;
    }
  }

  if (isDriverIntent(message.text)) {
    // Conductor registrado: ya se manejó arriba; aquí solo inscripción nueva.
    const existingDriver = await findDriverByPhone(message.phone);
    if (existingDriver) {
      logRouteDiag({
        received: message.text,
        intentDetected: matchesDriverTaxiEmoji(message.text)
          ? "driver_taxi_emoji"
          : "driver_phrase",
        flowSelected: "routeDriverModuleEntry",
        reason:
          "isDriverIntent=true y driver existe → módulo conductor (auth/menú)",
        extra: { driverId: existingDriver.id },
      });
      await routeDriverModuleEntry(message.phone);
      return;
    }
    // HOTFIX: inscripción conductor sin crear/forzar registro de pasajero.
    logRouteDiag({
      received: message.text,
      intentDetected: matchesDriverTaxiEmoji(message.text)
        ? "driver_taxi_emoji"
        : "driver_phrase",
      flowSelected: "routeDriverModuleEntry_new_driver",
      reason:
        "isDriverIntent=true sin driver → inscripción conductor (sin onboarding pasajero)",
    });
    await routeDriverModuleEntry(message.phone);
    return;
  }

  logRouteDiag({
    received: message.text,
    intentDetected: "not_driver_intent",
    flowSelected: "fallthrough_after_isDriverIntent",
    reason:
      "isDriverIntent=false → continúa a saludo / parseMobilityIntent (clasificador general). Si el texto era 🚖, aquí se perdió el enrutamiento conductor.",
  });

  // Core Agent: menú / saludo (solo si no hubo túnel activo).
  if (isGreeting(message.text)) {
    const driver = await findDriverByPhone(message.phone);

    if (driver) {
      logRouteDiag({
        received: message.text,
        intentDetected: "greeting",
        flowSelected: "routeAuthenticatedDriverEntry",
        reason: "Saludo + driver existente",
      });
      await routeAuthenticatedDriverEntry(message.phone, driver);
      return;
    }

    // No borrar inscripción pausada / setup de contraseña.
    const pendingReg = await getSession(message.phone);
    if (
      pendingReg?.state === "DRIVER_REGISTRATION_WELCOME" ||
      pendingReg?.state === "DRIVER_REGISTRATION_PAUSED" ||
      pendingReg?.state === "DRIVER_REGISTRATION_RESUME_CHOICE" ||
      pendingReg?.state === "DRIVER_PASSWORD_CREATE" ||
      pendingReg?.state === "DRIVER_PASSWORD_CONFIRM" ||
      pendingReg?.state === "DRIVER_LOGIN_DOCUMENT" ||
      pendingReg?.state === "DRIVER_LOGIN_PASSWORD" ||
      pendingReg?.state === "DRIVER_RESET_DOCUMENT" ||
      pendingReg?.state === "DRIVER_RESET_PASSWORD" ||
      pendingReg?.state === "DRIVER_RESET_CONFIRM"
    ) {
      if (
        pendingReg.state === "DRIVER_PASSWORD_CREATE" ||
        pendingReg.state === "DRIVER_PASSWORD_CONFIRM"
      ) {
        await continueDriverPasswordSetup(message, pendingReg);
        return;
      }
      if (
        pendingReg.state === "DRIVER_RESET_DOCUMENT" ||
        pendingReg.state === "DRIVER_RESET_PASSWORD" ||
        pendingReg.state === "DRIVER_RESET_CONFIRM"
      ) {
        await continueDriverPasswordReset(message, pendingReg);
        return;
      }
      if (
        pendingReg.state === "DRIVER_LOGIN_DOCUMENT" ||
        pendingReg.state === "DRIVER_LOGIN_PASSWORD"
      ) {
        await continueDriverLogin(message, pendingReg);
        return;
      }
      await startDriverRegistration(message.phone);
      return;
    }

    const passenger = await ensureIdentityOrPrompt(
      message.phone,
      message.name,
    );
    if (!passenger) {
      logRouteDiag({
        received: message.text,
        intentDetected: "greeting",
        flowSelected: "passenger_identity_from_greeting",
        reason: "Saludo sin driver → ensureIdentityOrPrompt (flujo pasajero)",
      });
      return;
    }

    const displayName =
      passenger.preferred_name?.trim() ||
      passenger.name?.trim() ||
      message.name;

    await upsertSession(message.phone, {
      name: displayName,
      state: "IDLE",
      pickupNeighborhood: null,
      driverName: null,
      driverDraft: null,
      driverFlowStep: null,
      driverUpdateCategory: null,
      driverUpdateField: null,
      bookingDraft: null,
    });

    logRouteDiag({
      received: message.text,
      intentDetected: "greeting",
      flowSelected: "sendPassengerWelcomeMenu",
      reason: "Saludo sin driver → menú de pasajero",
    });
    await sendPassengerWelcomeMenu(message.phone, displayName);
    return;
  }

  // Intención de servicio sin depender de "Hola" (Agent Zero).
  if (message.text && !message.button) {
    const mobility = parseMobilityIntent(message.text);
    if (mobility.isServiceIntent) {
      const driver = await findDriverByPhone(message.phone);
      if (driver) {
        // Conductores siguen con menú / setup contraseña; no forzar booking.
        logRouteDiag({
          received: message.text,
          intentDetected: "mobility_service_intent",
          flowSelected: "routeAuthenticatedDriverEntry",
          reason:
            "Clasificador general (parseMobilityIntent) detectó servicio, pero hay driver",
        });
        await routeAuthenticatedDriverEntry(message.phone, driver);
        return;
      }

      console.log("[core-agent] intención de servicio detectada", {
        phone: message.phone,
        pickupText: mobility.pickupText,
        destinationText: mobility.destinationText,
      });
      logRouteDiag({
        received: message.text,
        intentDetected: "mobility_service_intent",
        flowSelected: "startPassengerRequest",
        reason:
          "Clasificador general parseMobilityIntent → booking pasajero (isDriverIntent ya fue false)",
        extra: {
          pickupText: mobility.pickupText,
          destinationText: mobility.destinationText,
        },
      });
      await startPassengerRequest(message.phone, message.name, mobility);
      return;
    }
  }

  // Texto no-saludo / sin intención con túnel cerrado → aviso de canal.
  if (message.text) {
    const closed = await notifyIfTunnelClosed(message.phone);
    if (closed) {
      return;
    }

    console.log("[core-agent] sin intención clara", {
      phone: message.phone,
    });

    // Cualquier mensaje inicial de un pasajero abre la solicitud:
    // misma bienvenida que el saludo ("¿A dónde vamos hoy?").
    const fallbackSession = await getSession(message.phone);
    const isDriverContext =
      Boolean(await findDriverByPhone(message.phone)) ||
      Boolean(fallbackSession?.state?.startsWith("DRIVER_"));
    if (!isDriverContext) {
      const passenger = await ensureIdentityOrPrompt(message.phone, message.name);
      if (passenger) {
        await sendPassengerWelcomeMenu(
          message.phone,
          passenger.preferred_name?.trim() ||
            passenger.name?.trim() ||
            message.name,
        );
      }
      return;
    }

    await sendTextMessage(
      message.phone,
      'Puedes escribir, por ejemplo: "Necesito un servicio en Jordán" o "Estoy en la 60 y voy para Multicentro". También puedes decir Hola para ver el menú.',
    );
  }
}
