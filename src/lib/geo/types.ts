export type GeoPoint = {
  lat: number;
  lng: number;
};

export type PlaceCandidate = {
  placeId: string;
  name: string;
  address: string;
  location: GeoPoint;
  confidenceScore: number;
  types?: string[];
  primaryType?: string | null;
};

export type ResolvedPlace = {
  placeId: string | null;
  name: string;
  address: string;
  location: GeoPoint;
};

export type RouteEstimate = {
  distanceMeters: number;
  durationSeconds: number;
  polylineEncoded?: string;
};

export type FareQuote = {
  amount: number;
  currency: "COP";
  distanceKm: number;
  durationMin: number;
  breakdown: {
    flagDrop: number;
    distanceComponent: number;
    waitComponent: number;
    officialRaw: number;
    officialFare: number;
    minimumApplied: boolean;
    surchargeNight: number;
    surchargeSundayHoliday: number;
    surchargeAirport: number;
    surchargeWhatxia: number;
    /** @deprecated alias flagDrop */
    base: number;
    /** @deprecated alias waitComponent */
    timeComponent: number;
    /** @deprecated alias officialRaw */
    raw: number;
  };
  /** Trazabilidad del motor tarifario V1 (versión y desglose completo). */
  tariff?: {
    versionId: string | null;
    versionLabel: string;
    breakdown: unknown;
    quotedAt: string;
  };
};

export type BookingDraft = {
  /** Texto libre del pasajero: "¿Dónde te recogemos?" */
  pickupLabel?: string;
  /** Coordenadas obligatorias de WhatsApp (origen para ruta). */
  pickupLocation?: GeoPoint;
  /**
   * Origen compuesto para ruta/createTrip:
   * name = pickupLabel, location = pickupLocation.
   */
  pickup?: ResolvedPlace;
  dropoff?: ResolvedPlace;
  /**
   * Destino mencionado al inicio pero aún no resuelto con Places
   * (p. ej. falló resolución dual origen+destino).
   */
  pendingDropoffText?: string;
  candidates?: PlaceCandidate[];
  candidateRole?: "pickup" | "dropoff";
  /**
   * places_text: origen resuelto por Places.
   * label_plus_whatsapp_location: pin GPS (fallback / bajo demanda).
   */
  originCapture?: "label_plus_whatsapp_location" | "places_text";
  route?: RouteEstimate;
  quote?: FareQuote;
};
