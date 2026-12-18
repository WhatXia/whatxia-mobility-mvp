"use client";

/**
 * Mapa del Panel de Pruebas con Google Maps JavaScript API.
 * - Clic en el mapa: fija el origen o el destino (según `target`).
 * - Los marcadores A/B se pueden arrastrar.
 * - Dibuja la ruta devuelta por Routes API (servidor) o, sin ella, una línea
 *   recta gris (aproximada).
 * La llave es la de navegador (restringida por referente), nunca la del servidor.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { PolylinePoint } from "@/lib/geo/polyline";
import { roundCoordinate, type PickTarget } from "@/lib/test-panel/map-picker";

type LatLngLiteral = { lat: number; lng: number };
type MapsMouseEvent = { latLng?: { lat(): number; lng(): number } | null };
type MapsListener = { remove(): void };
type GMap = {
  addListener(event: string, handler: (e: MapsMouseEvent) => void): MapsListener;
  fitBounds(bounds: GBounds, padding?: number): void;
};
type GMarker = {
  setMap(map: GMap | null): void;
  setPosition(p: LatLngLiteral): void;
  addListener(event: string, handler: (e: MapsMouseEvent) => void): MapsListener;
};
type GPolyline = { setPath(p: LatLngLiteral[]): void; setOptions(o: Record<string, unknown>): void };
type GBounds = { extend(p: LatLngLiteral): void };
type MapsNamespace = {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GMap;
  Marker: new (opts: Record<string, unknown>) => GMarker;
  Polyline: new (opts: Record<string, unknown>) => GPolyline;
  LatLngBounds: new () => GBounds;
};

declare global {
  interface Window {
    google?: { maps?: MapsNamespace };
    __wxTestPanelMapsReady?: () => void;
    gm_authFailure?: () => void;
  }
}

const IBAGUE: LatLngLiteral = { lat: 4.4389, lng: -75.2322 };
let loader: Promise<MapsNamespace> | null = null;

function loadGoogleMaps(apiKey: string): Promise<MapsNamespace> {
  if (window.google?.maps?.Map) return Promise.resolve(window.google.maps);
  if (loader) return loader;
  loader = new Promise<MapsNamespace>((resolve, reject) => {
    window.__wxTestPanelMapsReady = () => {
      const maps = window.google?.maps;
      if (maps?.Map) resolve(maps);
      else reject(new Error("Google Maps no se inicializó"));
    };
    const script = document.createElement("script");
    script.src =
      "https://maps.googleapis.com/maps/api/js" +
      `?key=${encodeURIComponent(apiKey)}&v=weekly&language=es&region=CO&callback=__wxTestPanelMapsReady`;
    script.async = true;
    script.onerror = () => {
      loader = null;
      script.remove();
      reject(new Error("No se pudo descargar Google Maps"));
    };
    document.head.appendChild(script);
  });
  return loader;
}

type Props = {
  apiKey: string;
  pickup: PolylinePoint | null;
  dropoff: PolylinePoint | null;
  path: { points: PolylinePoint[]; exact: boolean };
  target: PickTarget;
  onPick: (target: PickTarget, point: PolylinePoint) => void;
};

export function TestPanelMap({ apiKey, pickup, dropoff, path, target, onPick }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const [maps, setMaps] = useState<{ ns: MapsNamespace; map: GMap } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const markers = useRef<{ pickup: GMarker | null; dropoff: GMarker | null }>({ pickup: null, dropoff: null });
  const line = useRef<GPolyline | null>(null);
  const handlers = useRef({ target, onPick });

  useEffect(() => {
    handlers.current = { target, onPick };
  }, [target, onPick]);

  // Carga única del SDK y creación del mapa.
  useEffect(() => {
    let cancelled = false;
    window.gm_authFailure = () =>
      setError("Google rechazó la llave del navegador (revisa restricciones de referente y que Maps JavaScript API esté habilitada).");
    loadGoogleMaps(apiKey)
      .then((ns) => {
        if (cancelled || !el.current) return;
        const map = new ns.Map(el.current, {
          center: IBAGUE,
          zoom: 13,
          clickableIcons: false,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: false,
          gestureHandling: "greedy",
        });
        map.addListener("click", (e) => {
          if (!e.latLng) return;
          handlers.current.onPick(handlers.current.target, {
            lat: roundCoordinate(e.latLng.lat()),
            lng: roundCoordinate(e.latLng.lng()),
          });
        });
        line.current = new ns.Polyline({ map, path: [], strokeWeight: 5, strokeColor: "#1E5EFF", strokeOpacity: 0.9 });
        setMaps({ ns, map });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar Google Maps");
      });
    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  // Marcadores A (origen) y B (destino), arrastrables.
  useEffect(() => {
    if (!maps) return;
    const sync = (kind: PickTarget, point: PolylinePoint | null) => {
      const current = markers.current[kind];
      if (!point) {
        current?.setMap(null);
        markers.current[kind] = null;
        return;
      }
      if (current) {
        current.setPosition(point);
        return;
      }
      const marker = new maps.ns.Marker({
        map: maps.map,
        position: point,
        draggable: true,
        label: { text: kind === "pickup" ? "A" : "B", color: "#ffffff", fontWeight: "700" },
        title: kind === "pickup" ? "Origen" : "Destino",
      });
      marker.addListener("dragend", (e) => {
        if (!e.latLng) return;
        handlers.current.onPick(kind, { lat: roundCoordinate(e.latLng.lat()), lng: roundCoordinate(e.latLng.lng()) });
      });
      markers.current[kind] = marker;
    };
    sync("pickup", pickup);
    sync("dropoff", dropoff);
  }, [maps, pickup, dropoff]);

  // Trazo: ruta del proveedor (azul) o línea recta aproximada (gris).
  useEffect(() => {
    if (!maps || !line.current) return;
    line.current.setPath(path.points);
    line.current.setOptions(
      path.exact
        ? { strokeColor: "#1E5EFF", strokeOpacity: 0.9, strokeWeight: 5 }
        : { strokeColor: "#6B7280", strokeOpacity: 0.6, strokeWeight: 3 },
    );
    if (path.exact && path.points.length > 1) {
      const bounds = new maps.ns.LatLngBounds();
      path.points.forEach((p) => bounds.extend(p));
      maps.map.fitBounds(bounds, 48);
    }
  }, [maps, path]);

  if (error) {
    return <div style={boxStyle}>⚠ {error} Puedes seguir usando los puntos predefinidos o las coordenadas manuales.</div>;
  }
  return (
    <div style={{ position: "relative" }}>
      <div ref={el} style={{ width: "100%", height: 420, borderRadius: 12, overflow: "hidden", background: "#E5E7EB" }} />
      {!maps ? <div style={{ ...boxStyle, position: "absolute", inset: 0 }}>Cargando Google Maps…</div> : null}
    </div>
  );
}

const boxStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  textAlign: "center",
  padding: 16,
  minHeight: 120,
  borderRadius: 12,
  background: "#F3F4F6",
  color: "#374151",
};
