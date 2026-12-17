/** Puntos de referencia de Ibagué para el Panel de Pruebas (datos públicos aproximados). */
export type TestPlace = { id: string; name: string; lat: number; lng: number };

export const IBAGUE_TEST_PLACES: readonly TestPlace[] = [
  { id: "centro", name: "Plaza de Bolívar (Centro)", lat: 4.4389, lng: -75.2322 },
  { id: "cra5-60", name: "Cra. 5 #60-12", lat: 4.4447, lng: -75.2424 },
  { id: "multicentro", name: "C.C. Multicentro", lat: 4.4466, lng: -75.2016 },
  { id: "terminal", name: "Terminal de Transportes", lat: 4.4322, lng: -75.2111 },
  { id: "aeropuerto", name: "Aeropuerto Perales", lat: 4.4216, lng: -75.1333 },
  { id: "ut", name: "Universidad del Tolima", lat: 4.4277, lng: -75.2135 },
  { id: "picaleña", name: "Picaleña", lat: 4.4144, lng: -75.1656 },
  { id: "salado", name: "El Salado", lat: 4.4728, lng: -75.1981 },
];
