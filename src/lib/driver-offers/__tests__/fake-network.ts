/**
 * Red simulada para pruebas del despacho legado sin base de datos ni Meta.
 *
 * - PostgREST mínimo en memoria (GET/PATCH/POST/DELETE) con filtros
 *   eq, neq, is, not.is, in, lt, lte, gt, gte y columnas anidadas (a.b).
 *   `or=` y `order`/`limit` se ignoran.
 * - WhatsApp Cloud API: registra cada envío y responde OK (o error forzado).
 *
 * Instala un `fetch` global; `restore()` lo devuelve a su estado original.
 */

export type Row = Record<string, unknown>;

export type SentWhatsApp = {
  to: string;
  type: string;
  body: string;
  buttonIds: string[];
};

export type Mutation = { method: string; table: string; body: unknown; query: string };

export const FAKE_SUPABASE_URL = "http://fake-supabase.test";

type FakeOptions = {
  tables: Record<string, Row[]>;
  /** Claves únicas por tabla: un insert repetido responde 409 / 23505 como Postgres. */
  uniqueKeys?: Record<string, string[]>;
  /** Tablas que responden error 500 (p. ej. simular migración faltante). */
  failingTables?: string[];
  /** Teléfonos a los que Meta responde error. */
  failingPhones?: string[];
  /**
   * Google Places simulado: si el textQuery contiene la clave (minúsculas),
   * responde ese lugar. Sin coincidencia → sin resultados.
   */
  places?: Record<string, FakePlace>;
};

export type FakePlace = { name: string; address: string; lat: number; lng: number };

/** Llamadas a Google registradas (para comprobar que no se repiten búsquedas). */
export type GoogleCall = { api: "places" | "routes" | "geocode"; query: string };

function getPath(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => {
    if (Array.isArray(value)) value = value[0];
    return value && typeof value === "object" ? (value as Row)[key] : undefined;
  }, row);
}

function asText(value: unknown): string {
  return value === null || value === undefined ? "null" : String(value);
}

function matches(row: Row, column: string, expression: string): boolean {
  if (["select", "order", "limit", "offset", "or", "on_conflict", "columns"].includes(column)) return true;
  const value = getPath(row, column);
  const negate = expression.startsWith("not.");
  const expr = negate ? expression.slice(4) : expression;
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const operand = decodeURIComponent(expr.slice(dot + 1));
  let result: boolean;
  switch (op) {
    case "eq":
      result = asText(value) === operand;
      break;
    case "neq":
      result = asText(value) !== operand;
      break;
    case "is":
      result = asText(value) === operand;
      break;
    case "in": {
      const list = operand.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, ""));
      result = list.includes(asText(value));
      break;
    }
    case "lt":
    case "lte":
    case "gt":
    case "gte": {
      if (value === null || value === undefined) {
        result = false;
        break;
      }
      const a = typeof value === "number" ? value : Date.parse(String(value));
      const b = Number.isNaN(Number(operand)) ? Date.parse(operand) : Number(operand);
      result = op === "lt" ? a < b : op === "lte" ? a <= b : op === "gt" ? a > b : a >= b;
      break;
    }
    default:
      result = true;
  }
  return negate ? !result : result;
}

// El cliente de Supabase es un singleton que captura `fetch` al crearse.
// Se instala UNA vez un fetch estable que delega en la red activa de cada prueba.
const realFetch = globalThis.fetch;
let activeHandler: typeof fetch = realFetch;
let delegatorInstalled = false;

function ensureDelegator(): void {
  if (delegatorInstalled) return;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => activeHandler(...args)) as typeof fetch;
  delegatorInstalled = true;
}

export function installFakeNetwork(options: FakeOptions) {
  const tables = options.tables;
  const sent: SentWhatsApp[] = [];
  const mutations: Mutation[] = [];
  const google: GoogleCall[] = [];
  ensureDelegator();

  process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-key";
  process.env.WHATSAPP_TOKEN = "fake-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "000000";
  process.env.GOOGLE_MAPS_API_KEY = "fake-google-key-000000";

  const json = (status: number, body: unknown) =>
    new Response(status === 204 || body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  activeHandler = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const rawBody = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.host === "places.googleapis.com") {
      const query = String((rawBody as Row | undefined)?.textQuery ?? "");
      google.push({ api: "places", query });
      const hits = Object.entries(options.places ?? {})
        .filter(([key]) => query.toLowerCase().includes(key.toLowerCase()))
        .map(([key, p]) => ({
          id: `fake-place-${key}`,
          displayName: { text: p.name },
          formattedAddress: p.address,
          location: { latitude: p.lat, longitude: p.lng },
          types: ["point_of_interest"],
        }));
      return json(200, { places: hits.slice(0, 1) });
    }

    if (url.host === "routes.googleapis.com") {
      google.push({ api: "routes", query: "" });
      return json(200, { routes: [{ distanceMeters: 5155, duration: "831s" }] });
    }

    if (url.host === "maps.googleapis.com") {
      google.push({ api: "geocode", query: url.searchParams.get("address") ?? "" });
      return json(200, { status: "ZERO_RESULTS", results: [] });
    }

    if (url.host === "graph.facebook.com") {
      const payload = rawBody as Row;
      const interactive = payload.interactive as Row | undefined;
      const action = interactive?.action as { buttons?: { reply: { id: string } }[] } | undefined;
      const bodyText =
        (payload.text as Row | undefined)?.body ?? (interactive?.body as Row | undefined)?.text ?? "";
      sent.push({
        to: String(payload.to),
        type: String(interactive?.type ?? payload.type),
        body: String(bodyText),
        buttonIds: action?.buttons?.map((b) => b.reply.id) ?? [],
      });
      if (options.failingPhones?.includes(String(payload.to))) {
        return json(400, { error: { message: "fake meta failure" } });
      }
      return json(200, { messages: [{ id: `wamid.fake.${sent.length}` }] });
    }

    if (!url.href.startsWith(`${FAKE_SUPABASE_URL}/rest/v1/`)) {
      return json(404, { message: `fake network: host no simulado ${url.host}` });
    }

    const table = url.pathname.replace("/rest/v1/", "");
    if (options.failingTables?.includes(table)) {
      return json(500, { message: `fake failure on ${table}`, code: "XX000" });
    }
    const rows = (tables[table] ??= []);
    const filters = [...url.searchParams.entries()];
    const selected = () => rows.filter((row) => filters.every(([col, expr]) => matches(row, col, expr)));
    const wantsObject = (headers.get("accept") ?? "").includes("vnd.pgrst.object");

    const respond = (result: Row[]) => {
      if (!wantsObject) return json(method === "GET" || headers.get("prefer")?.includes("return=representation") ? 200 : 204, result);
      if (result.length === 1) return json(200, result[0]);
      return json(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
    };

    switch (method) {
      case "GET":
      case "HEAD":
        return respond(selected());
      case "PATCH": {
        mutations.push({ method, table, body: rawBody, query: url.search });
        const target = selected();
        for (const row of target) Object.assign(row, rawBody);
        return respond(target);
      }
      case "POST": {
        mutations.push({ method, table, body: rawBody, query: url.search });
        const incoming = (Array.isArray(rawBody) ? rawBody : [rawBody]) as Row[];
        const upsert = (headers.get("prefer") ?? "").includes("merge-duplicates");
        const conflictKeys = url.searchParams.get("on_conflict")?.split(",") ?? ["id", "phone"];
        const stored: Row[] = [];
        const unique = options.uniqueKeys?.[table];
        if (!upsert && unique) {
          const clash = incoming.some((row) => rows.some((r) => unique.every((k) => r[k] === row[k])));
          if (clash) return json(409, { code: "23505", message: `duplicate key value violates unique constraint on ${table}` });
        }
        for (const row of incoming) {
          const keys = conflictKeys.filter((k) => row[k] !== undefined);
          const existing = upsert && keys.length > 0
            ? rows.find((r) => keys.every((k) => r[k] === row[k]))
            : undefined;
          if (existing) {
            Object.assign(existing, row);
            stored.push(existing);
          } else {
            const now = new Date().toISOString();
            const created: Row = { id: crypto.randomUUID(), created_at: now, updated_at: now, ...row };
            rows.push(created);
            stored.push(created);
          }
        }
        return respond(stored);
      }
      case "DELETE": {
        mutations.push({ method, table, body: undefined, query: url.search });
        const target = new Set(selected());
        tables[table] = rows.filter((row) => !target.has(row));
        return respond([...target]);
      }
      default:
        return json(405, {});
    }
  }) as typeof fetch;

  return {
    sent,
    google,
    mutations,
    tables,
    /** Deja de simular: cualquier petición posterior falla (nunca sale a la red real). */
    restore() {
      activeHandler = (async () => {
        throw new Error("fake network: red simulada desactivada");
      }) as typeof fetch;
    },
  };
}
