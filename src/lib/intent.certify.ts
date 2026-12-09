/**
 * Certificación – intención Mobility: un lugar = origen (salvo verbo de
 * desplazamiento: "voy para", "llévame a" → destino); ambos = cotización.
 * Ejecutar: npx tsx src/lib/intent.certify.ts
 */
export {};

import {
  extractBothPlaces,
  extractSinglePlaceFromText,
  hasServiceIntent,
  isGreetingOnly,
  parseMobilityIntent,
  resolvePickupLabelFromText,
  stripLeadingGreeting,
} from "@/lib/booking/intent";

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
  console.log(`OK: ${message}`);
}

assert(
  stripLeadingGreeting("Hola, necesito un servicio") ===
    "necesito un servicio",
  "strip saludo Hola,",
);

const cases: Array<{
  text: string;
  intent: boolean;
  pickup: string | null;
  dest: string | null;
}> = [
  {
    text: "Hola, necesito un servicio para Jordán Octava Etapa",
    intent: true,
    pickup: "Jordán Octava Etapa",
    dest: null,
  },
  {
    text: "Necesito un servicio para la 43 con Quinta",
    intent: true,
    pickup: "la 43 con Quinta",
    dest: null,
  },
  {
    text: "Quiero un viaje al Jordán Octava Etapa",
    intent: true,
    pickup: "Jordán Octava Etapa",
    dest: null,
  },
  {
    text: "Llévame al aeropuerto",
    intent: true,
    pickup: null,
    dest: "aeropuerto",
  },
  {
    text: "Voy para Multicentro",
    intent: true,
    pickup: null,
    dest: "Multicentro",
  },
  {
    text: "Hola, quiero ir a la terminal",
    intent: true,
    pickup: null,
    dest: "la terminal",
  },
  {
    text: "Necesito un taxi desde la calle 60 hasta el aeropuerto",
    intent: true,
    pickup: "la calle 60",
    dest: "el aeropuerto",
  },
  {
    text: "Estoy en la 60",
    intent: true,
    pickup: "la 60",
    dest: null,
  },
  {
    text: "Necesito un taxi",
    intent: true,
    pickup: null,
    dest: null,
  },
  {
    text: "Necesito un servicio",
    intent: true,
    pickup: null,
    dest: null,
  },
  {
    text: "Estoy en la 60 con Ambalá y voy para Multicentro",
    intent: true,
    pickup: "la 60 con Ambalá",
    dest: "Multicentro",
  },
  {
    text: "Desde el estadio hacia el aeropuerto",
    intent: true,
    pickup: "el estadio",
    dest: "el aeropuerto",
  },
  {
    text: "Necesito que me recojan",
    intent: true,
    pickup: null,
    dest: null,
  },
  {
    text: "Necesito que me recojan en Florida 4",
    intent: true,
    pickup: "Florida 4",
    dest: null,
  },
  {
    text: "Necesito un servicio para Florida 4",
    intent: true,
    pickup: "Florida 4",
    dest: null,
  },
  {
    text: "Necesito un servicio para Torre de Arzoyo",
    intent: true,
    pickup: "Torre de Arzoyo",
    dest: null,
  },
  {
    text: "Servicio para Jordan Octava",
    intent: true,
    pickup: "Jordan Octava",
    dest: null,
  },
  {
    text: "Un taxi para Torre de Arzoyo",
    intent: true,
    pickup: "Torre de Arzoyo",
    dest: null,
  },
  {
    text: "Servicio para Torre de Arzoyo",
    intent: true,
    pickup: "Torre de Arzoyo",
    dest: null,
  },
  {
    text: "Necesito un servicio para Prueba",
    intent: true,
    pickup: "Prueba",
    dest: null,
  },
  {
    text: "Servicio para Prueba",
    intent: true,
    pickup: "Prueba",
    dest: null,
  },
  {
    text: "Un taxi para Prueba",
    intent: true,
    pickup: "Prueba",
    dest: null,
  },
  {
    text: "Hola",
    intent: false,
    pickup: null,
    dest: null,
  },
  {
    text: "¿Cuánto cuesta la gasolina?",
    intent: false,
    pickup: null,
    dest: null,
  },
  {
    text: "para el aeropuerto Perales",
    intent: true,
    pickup: "el aeropuerto Perales",
    dest: null,
  },
];

for (const c of cases) {
  const parsed = parseMobilityIntent(c.text);
  assert(
    parsed.isServiceIntent === c.intent,
    `intent(${JSON.stringify(c.text)}) → ${c.intent}`,
  );
  assert(
    parsed.pickupText === c.pickup,
    `pickup(${JSON.stringify(c.text)}) → ${JSON.stringify(c.pickup)} (got ${JSON.stringify(parsed.pickupText)})`,
  );
  assert(
    parsed.destinationText === c.dest,
    `dest(${JSON.stringify(c.text)}) → ${JSON.stringify(c.dest)} (got ${JSON.stringify(parsed.destinationText)})`,
  );
}

assert(hasServiceIntent("Pido un taxi ya"), "hasServiceIntent taxi");

for (const greeting of ["Hola", "Buenas tardes", "Buenos días", "Hola, buenas noches!", "Hola, ¿cómo estás?"]) {
  assert(isGreetingOnly(greeting), `solo saludo: ${JSON.stringify(greeting)}`);
}
for (const notGreeting of ["Hola, necesito un taxi", "Voy para Multicentro", "Holanda", "Necesito un taxi"]) {
  assert(!isGreetingOnly(notGreeting), `no es solo saludo: ${JSON.stringify(notGreeting)}`);
}
assert(
  extractBothPlaces("Estoy en la 60 y voy para Multicentro")?.destinationText ===
    "Multicentro",
  "extractBothPlaces",
);
assert(
  extractSinglePlaceFromText("Necesito un servicio en el Centro") ===
    "el Centro",
  "un lugar = origen",
);

// WAITING_PICKUP_TEXT: solicitud natural → solo pickupText (no utterance completo).
assert(
  resolvePickupLabelFromText("Necesito un servicio para Florida 4") ===
    "Florida 4",
  "pickupLabel desde solicitud natural → Florida 4",
);

assert(
  resolvePickupLabelFromText(
    "Hola, necesito un servicio para la octava etapa, manzana 23, casa 1",
  ) === "la octava etapa, manzana 23, casa 1",
  "pickupLabel desde frase larga → dirección extraída (sin guardar frase completa)",
);

assert(
  resolvePickupLabelFromText("Florida 4") === "Florida 4",
  "ubicación directa → Florida 4",
);

assert(
  resolvePickupLabelFromText("Necesito un servicio") === null,
  "solicitud sin lugar → null (seguir preguntando)",
);

console.log("\nintent certify (origen primero): todas las aserciones OK");
