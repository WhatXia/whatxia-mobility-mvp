"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import styles from "@/app/ops/ops.module.css";
import {
  cancelServiceAction,
  createServiceAction,
  historyAction,
  quoteAction,
  statusAction,
} from "@/app/ops/pruebas/actions";
import { TestPanelMap } from "@/app/ops/pruebas/test-panel-map";
import type { PolylinePoint } from "@/lib/geo/polyline";
import { nextPickTarget, parsePoint, routePath, type PickTarget } from "@/lib/test-panel/map-picker";
import type { TestPlace } from "@/lib/test-panel/places";
import type { DriverSummary, QuoteResult, ServiceStatus, TripRow } from "@/lib/test-panel/service";

type Props = { places: TestPlace[]; phones: string[]; mapsKey: string | null; routesConfigured: boolean };
type PointState = { placeId: string; lat: string; lng: string };

const STATUS_LABEL: Record<string, string> = {
  SEARCHING: "Buscando conductor",
  ASSIGNED: "Asignado",
  ETA_INFORMED: "Conductor en camino",
  DRIVER_ARRIVED: "Conductor llegó",
  IN_PROGRESS: "En viaje",
  COMPLETED: "Finalizado",
  CANCELLED: "Cancelado",
};
const ACTIVE = ["SEARCHING", "ASSIGNED", "ETA_INFORMED", "DRIVER_ARRIVED", "IN_PROGRESS"];

const cop = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit", day: "2-digit", month: "2-digit" }) : "—";
function ago(iso: string | null | undefined): string {
  if (!iso) return "nunca";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;
}
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

function PointPicker({ label, places, value, onChange }: { label: string; places: TestPlace[]; value: PointState; onChange: (v: PointState) => void }) {
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>{label}</legend>
      <select
        className={styles.searchInput}
        value={value.placeId}
        onChange={(e) => {
          const p = places.find((x) => x.id === e.target.value);
          onChange(p ? { placeId: p.id, lat: String(p.lat), lng: String(p.lng) } : { ...value, placeId: "custom" });
        }}
      >
        {places.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
        <option value="custom">Coordenadas manuales…</option>
      </select>
      {value.placeId === "custom" ? (
        <div className={styles.searchRow}>
          <input className={styles.searchInput} placeholder="Latitud" value={value.lat} onChange={(e) => onChange({ ...value, lat: e.target.value })} />
          <input className={styles.searchInput} placeholder="Longitud" value={value.lng} onChange={(e) => onChange({ ...value, lng: e.target.value })} />
        </div>
      ) : null}
    </fieldset>
  );
}

function DriverLine({ d }: { d: DriverSummary }) {
  return (
    <li>
      <strong>{d.full_name ?? "Conductor"}</strong> · cédula {d.document_id ?? "—"} · {d.is_available ? "conectado" : "desconectado"} · última
      ubicación {ago(d.last_location_at)}
    </li>
  );
}

export function PruebasDashboard({ places, phones, mapsKey, routesConfigured }: Props) {
  const [pending, startTransition] = useTransition();
  const [pickup, setPickup] = useState<PointState>({ placeId: places[1].id, lat: String(places[1].lat), lng: String(places[1].lng) });
  const [dropoff, setDropoff] = useState<PointState>({ placeId: places[2].id, lat: String(places[2].lat), lng: String(places[2].lng) });
  const [phone, setPhone] = useState(phones[0]);
  const [distanceKm, setDistanceKm] = useState("");
  const [durationMin, setDurationMin] = useState("");
  const [manualFare, setManualFare] = useState("");
  const [quote, setQuote] = useState<QuoteResult | { ok: false; error: string; needsManual: boolean; notes: string[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState<ServiceStatus | null>(null);
  const [history, setHistory] = useState<TripRow[]>([]);
  const [pickTarget, setPickTarget] = useState<PickTarget>("pickup");

  // Cambiar un punto invalida la tarifa y la ruta calculadas.
  const changePickup = useCallback((v: PointState) => { setPickup(v); setQuote(null); }, []);
  const changeDropoff = useCallback((v: PointState) => { setDropoff(v); setQuote(null); }, []);
  const onMapPick = useCallback((target: PickTarget, p: PolylinePoint) => {
    const v = { placeId: "custom", lat: String(p.lat), lng: String(p.lng) };
    if (target === "pickup") changePickup(v);
    else changeDropoff(v);
    setPickTarget(nextPickTarget(target));
  }, [changePickup, changeDropoff]);
  const pickupPoint = useMemo(() => parsePoint(pickup.lat, pickup.lng), [pickup.lat, pickup.lng]);
  const dropoffPoint = useMemo(() => parsePoint(dropoff.lat, dropoff.lng), [dropoff.lat, dropoff.lng]);
  const path = useMemo(
    () => routePath(pickupPoint, dropoffPoint, quote?.ok ? quote.route : null),
    [pickupPoint, dropoffPoint, quote],
  );

  const input = () => {
    const name = (p: PointState) => places.find((x) => x.id === p.placeId)?.name ?? `Punto ${p.lat}, ${p.lng}`;
    return {
      pickup: { name: name(pickup), lat: Number(pickup.lat), lng: Number(pickup.lng) },
      dropoff: { name: name(dropoff), lat: Number(dropoff.lat), lng: Number(dropoff.lng) },
      manualDistanceKm: num(distanceKm),
      manualDurationMin: num(durationMin),
      manualFare: num(manualFare),
    };
  };

  const refreshHistory = useCallback(async () => {
    const r = await historyAction();
    if (r.ok) setHistory(r.trips);
  }, []);

  const refreshStatus = useCallback(async (tripId: string) => {
    const r = await statusAction(tripId);
    if (r.ok) setStatus(r.status);
    else setMessage(r.error);
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void refreshHistory(), 0);
    return () => clearTimeout(first);
  }, [refreshHistory]);

  // Seguimiento en vivo del servicio seleccionado (cada 4 s mientras esté activo).
  useEffect(() => {
    if (!selected) return;
    const first = setTimeout(() => void refreshStatus(selected), 0);
    const t = setInterval(() => {
      if (status && !ACTIVE.includes(status.trip.status)) return;
      void refreshStatus(selected);
      void refreshHistory();
    }, 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [selected, status?.trip.status, refreshStatus, refreshHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  const onQuote = () =>
    startTransition(async () => {
      setMessage(null);
      setQuote(await quoteAction(input()));
    });

  const onCreate = () =>
    startTransition(async () => {
      setMessage(null);
      const r = await createServiceAction({ ...input(), passengerPhone: phone });
      if ("quote" in r && r.quote) setQuote(r.quote);
      if (r.ok) {
        setMessage(`Servicio creado y enviado al despacho: ${r.trip.id}`);
        setStatus(null);
        setSelected(r.trip.id);
      } else setMessage(r.error);
      await refreshHistory();
    });

  const onCancel = (tripId: string) =>
    startTransition(async () => {
      const r = await cancelServiceAction(tripId);
      setMessage(!r.ok ? r.error : r.cancelled ? "Servicio cancelado." : `No se canceló (estado ${r.status}).`);
      await refreshStatus(tripId);
      await refreshHistory();
    });

  const t = status?.trip;
  return (
    <section className={styles.panel}>
      <p className={styles.breadcrumb}>Ops / Pruebas</p>
      <h2 className={styles.panelTitle}>Panel de Pruebas · STAGING</h2>
      <p className={styles.panelLead}>
        Crea servicios como un pasajero de prueba usando el despacho real (offerTripToDrivers). WhatsApp en DRY_RUN: no se envían
        mensajes reales.
      </p>

      <div className={styles.formCard}>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Mapa</legend>
          {mapsKey ? (
            <>
              <div className={styles.formActions}>
                <span className={styles.fieldHint}>Clic en el mapa fija el:</span>
                <button className={pickTarget === "pickup" ? styles.searchBtn : styles.actionBtn} onClick={() => setPickTarget("pickup")}>A · Origen</button>
                <button className={pickTarget === "dropoff" ? styles.searchBtn : styles.actionBtn} onClick={() => setPickTarget("dropoff")}>B · Destino</button>
              </div>
              <TestPanelMap apiKey={mapsKey} pickup={pickupPoint} dropoff={dropoffPoint} path={path} target={pickTarget} onPick={onMapPick} />
              <p className={styles.fieldHint}>
                Arrastra A o B para ajustar. Línea azul: ruta de Google Routes API. Línea gris: recta aproximada (aún sin calcular).
              </p>
            </>
          ) : (
            <p className={styles.fieldHint}>
              Mapa no configurado: falta GOOGLE_MAPS_BROWSER_API_KEY (llave de navegador restringida por referente). Usa los puntos o
              coordenadas manuales.
            </p>
          )}
          {!routesConfigured ? (
            <p className={styles.fieldHint}>
              ⚠ Sin GOOGLE_MAPS_API_KEY en el servidor: la distancia y la duración no se calculan con Routes API; ingrésalas manualmente.
            </p>
          ) : null}
        </fieldset>
        <PointPicker label="Origen (A)" places={places} value={pickup} onChange={changePickup} />
        <PointPicker label="Destino (B)" places={places} value={dropoff} onChange={changeDropoff} />
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Pasajero de prueba</legend>
          <select className={styles.searchInput} value={phone} onChange={(e) => setPhone(e.target.value)}>
            {phones.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </fieldset>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Sin proveedor de rutas (opcional)</legend>
          <div className={styles.searchRow}>
            <input className={styles.searchInput} placeholder="Distancia (km)" value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} />
            <input className={styles.searchInput} placeholder="Duración (min)" value={durationMin} onChange={(e) => setDurationMin(e.target.value)} />
            <input className={styles.searchInput} placeholder="Tarifa manual (COP)" value={manualFare} onChange={(e) => setManualFare(e.target.value)} />
          </div>
          <p className={styles.fieldHint}>
            Con distancia y duración se calcula la tarifa con el motor real. La tarifa manual sustituye a la calculada.
          </p>
        </fieldset>

        {quote ? (
          quote.ok ? (
            <p className={styles.fieldHint}>
              Tarifa estimada: <strong>{cop(quote.quote.amount)}</strong> ({quote.fareSource === "engine" ? "motor de tarifas" : "manual"})
              {quote.route ? ` · ${(quote.route.distanceMeters / 1000).toFixed(1)} km, ${Math.round(quote.route.durationSeconds / 60)} min (${quote.routeSource === "provider" ? "proveedor de rutas" : "manual"})` : " · sin ruta"}
              {quote.notes.length ? ` · ${quote.notes.join(" · ")}` : ""}
            </p>
          ) : (
            <p className={styles.fieldHint}>⚠ {quote.error}{quote.notes.length ? ` · ${quote.notes.join(" · ")}` : ""}</p>
          )
        ) : null}

        <div className={styles.formActions}>
          <button className={styles.actionBtn} disabled={pending} onClick={onQuote}>Calcular tarifa</button>
          <button className={styles.searchBtn} disabled={pending} onClick={onCreate}>CREAR Y ENVIAR SERVICIO</button>
        </div>
        {message ? <p className={styles.bulkMsg}>{message}</p> : null}
      </div>

      {t ? (
        <div className={styles.formCard}>
          <h3 className={styles.legend}>Servicio {t.id}</h3>
          <div className={styles.statsGrid}>
            <div className={styles.statCard}><span className={styles.statLabel}>Estado</span><span className={styles.statValue}>{STATUS_LABEL[t.status] ?? t.status}</span><span className={styles.statHint}>{t.status}</span></div>
            <div className={styles.statCard}><span className={styles.statLabel}>Tarifa</span><span className={styles.statValue}>{cop(t.final_fare ?? t.quoted_fare)}</span><span className={styles.statHint}>{t.final_fare != null ? "final" : "cotizada"}</span></div>
            <div className={styles.statCard}><span className={styles.statLabel}>Conductor asignado</span><span className={styles.statValue}>{status?.assignedDriver?.full_name ?? "—"}</span><span className={styles.statHint}>{status?.assignedDriver ? `cédula ${status.assignedDriver.document_id}` : "sin asignar"}</span></div>
            <div className={styles.statCard}><span className={styles.statLabel}>Creado</span><span className={styles.statValue}>{when(t.created_at)}</span><span className={styles.statHint}>inicio {when(t.started_at)} · fin {when(t.finished_at)}</span></div>
          </div>
          {t.status === "SEARCHING" ? (
            <>
              <p className={styles.fieldHint}>
                Oferta visible en WhatXia Driver para {status?.offerAudience.length ?? 0} conductor(es) (misma regla que /api/driver/services):
              </p>
              {status?.offerAudience.length ? <ul>{status.offerAudience.map((d) => <DriverLine key={d.id} d={d} />)}</ul> : <p className={styles.empty}>Ningún conductor la ve ahora (desconectados, otra ciudad o excluidos).</p>}
            </>
          ) : null}
          <p className={styles.fieldHint}>
            Rechazos/exclusiones registradas: {status?.excludedDriverIds.length ?? 0}. La app no informa al servidor cuándo muestra la
            oferta: «visible» significa que el conductor la recibe en su próxima consulta (cada pocos segundos si está conectado).
          </p>
          {ACTIVE.includes(t.status) ? (
            <div className={styles.formActions}>
              <button className={styles.actionBtn} disabled={pending} onClick={() => onCancel(t.id)}>Cancelar como pasajero</button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={styles.tableWrap}>
        <h3 className={styles.legend}>Historial de pruebas</h3>
        {history.length === 0 ? (
          <p className={styles.empty}>Aún no hay servicios de prueba.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr><th>Creado</th><th>Origen → destino</th><th>Pasajero</th><th>Estado</th><th>Tarifa</th><th></th></tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{when(h.created_at)}</td>
                  <td>{h.pickup_label ?? h.pickup_neighborhood ?? "—"} → {h.dropoff_label ?? "—"}</td>
                  <td>{h.passenger_phone}</td>
                  <td><span className={styles.badge}>{STATUS_LABEL[h.status] ?? h.status}</span></td>
                  <td>{cop(h.final_fare ?? h.quoted_fare)}</td>
                  <td><button className={styles.actionBtn} onClick={() => { setStatus(null); setSelected(h.id); }}>Ver</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
