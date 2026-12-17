import { archiveExpired, heatRoute } from "./lifecycle.js";
import { parseReport, save, registerReports, uuid } from "./reports.js";

import { gate, listenChanges } from "./capacity.js";

import { createServer } from "node:http";
import { installLive } from "./live.js";
import express from "express";
import cors from "cors";
import { fileURLToPath } from "node:url";
import { receive, convert } from "./photos.js";
import { bodyType, errors, fail, headers, throttle } from "./security.js";
import { createClient } from "@supabase/supabase-js";

import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  pool,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  origins,
  eventClient,
} from "./config.js";
// Reservar el puerto antes de migrar, iniciar WebSockets o ejecutar mantenimiento.
const port = Number(process.env.PORT || 3000);
const address = process.env.BIND_LOCAL === "true" ? "127.0.0.1" : "0.0.0.0";
function starting(_req, res) {
  res.writeHead(503, {
    "Content-Type": "application/json; charset=utf-8",
    "Retry-After": "3",
  });
  res.end(JSON.stringify({ error: "Servidor iniciando." }));
}
const server = createServer(starting);
server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(
      `El puerto ${port} ya está ocupado. Comprueba http://localhost:${port}/health o detén la instancia anterior antes de iniciar otra.`,
    );
  } else {
    console.error("Error del servidor HTTP.", error.code);
  }
  process.exit(1);
});
await new Promise((resolve) => server.listen(port, address, resolve));
const storage = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
  global: {
    fetch: (input, options = {}) =>
      fetch(input, {
        ...options,
        signal: AbortSignal.any([
          AbortSignal.timeout(12000),
          ...(options.signal ? [options.signal] : []),
        ]),
      }),
  },
}).storage.from("report-photos");
try {
  const db = await pool.connect();
  try {
    if (process.env.AUTO_MIGRATE === "false") {
      await db.query(
        "SELECT r.submission_hash,j.available_at,r.archived,f.voted_at,s.endpoint,c.total FROM public.push_jobs j,public.reports r,public.report_feedback f,public.push_subscriptions s,public.flood_cells c LIMIT 0",
      );
    } else {
      for (const file of ["init.sql", "flood-history.sql"]) {
        const sql = await readFile(new URL(file, import.meta.url), "utf8");
        await db.query(sql.trim());
      }
    }
  } catch (e) {
    if (process.env.AUTO_MIGRATE !== "false") await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
} catch (e) {
  console.error(
    "No se pudo inicializar PostgreSQL. Revisa la conexión, TLS y permisos.",
    e.code || e.name,
  );
  await pool.end();
  process.exit(1);
}
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY || 0));
app.use(headers(origins));
app.use(
  cors({
    exposedHeaders: [
      "X-Truncated",
      "X-Map-Stale",
      "X-Map-Delta",
      "X-Map-Version",
      "X-Request-Id",
      "Retry-After",
    ],
    origin: origins,
    methods: ["GET", "POST"],
  }),
);
app.use(
  express.static(fileURLToPath(new URL("../frontend/", import.meta.url))),
);
const writeGate = gate(pool.options.max * 4, pool.options.max * 16);
app.use(
  throttle(120, 60000),
  bodyType,
  (req, res, next) =>
    req.method === "POST" ? writeGate(req, res, next) : next(),
  express.json({ limit: "16kb", inflate: false }),
);
app.get("/health", gate(8), async (req, res) => {
  try {
    await pool.query("SELECT 1");
  } catch (e) {
    throw Object.assign(e, { dependency: true });
  }
  res.json({
    ok: true,
    apiVersion: 2,
    feedbackActions: ["confirm", "clear", "flag"],
  });
});
heatRoute(app, pool);
app.get("/api/flood-history", gate(6), async (req, res) => {
  const { rows } = await pool.query(
    "SELECT reported_at,intersection,agency,latitude,longitude,source_url,corroboration_url FROM public.flood_history WHERE reported_at<=now() ORDER BY reported_at DESC,intersection LIMIT 100",
  );
  res.set("Cache-Control", "public, max-age=300").json(rows);
});
const live = installLive(server, app, pool, origins);
function changed(kind, id) {
  cache.invalidate();
  live.changed(kind, id);
}
const cache = registerReports(app, pool, changed);
const stopEvents =
  process.env.DB_EVENTS === "true"
    ? listenChanges(eventClient, () => changed())
    : () => {};
if (process.env.CAPACITY_LOG === "true")
  setInterval(() => {
    console.log(
      JSON.stringify({
        event: "capacity",
        ...cache.stats,
        writes: writeGate.stats(),
        connections: pool.totalCount,
        waiting: pool.waitingCount,
        websockets: live.count,
        rssMB: Math.round(process.memoryUsage().rss / 1048576),
      }),
    );
  }, 60000).unref();
app.get(
  "/api/reports/:id/photo",
  throttle(60, 60000),
  gate(16),
  async (req, res) => {
    if (!uuid.test(req.params.id))
      return fail(res, 400, "Identificador inválido.");
    const { rows } = await pool.query(
      "SELECT photo_path FROM public.reports WHERE id=$1 AND kind NOT IN ('blue','purple') AND expires_at>now()",
      [req.params.id],
    );
    if (!rows[0]?.photo_path) return fail(res, 404, "Foto no disponible.");
    const { data, error } = await storage.createSignedUrl(
      rows[0].photo_path,
      60,
    );
    if (
      error ||
      URL.parse(data?.signedUrl)?.origin !== new URL(SUPABASE_URL).origin
    )
      throw Object.assign(new Error("Storage"), { dependency: true });
    res.redirect(data.signedUrl);
  },
);
app.post("/api/reports", throttle(8), receive, async (req, res) => {
  const values = parseReport(req.body, Boolean(req.file));
  if (!values)
    return fail(res, 400, "Reporte inválido o fuera de la zona habilitada.");
  if (req.file && ["blue", "purple"].includes(values[0]))
    return fail(
      res,
      400,
      "Por privacidad, los avisos de ayuda no admiten fotos.",
    );
  let path = null;
  try {
    if (req.file) {
      const buffer = await convert(req.file);
      if (!buffer)
        return fail(
          res,
          400,
          "Usa una imagen JPEG, PNG o WebP válida, sin animación y de hasta 25 megapíxeles.",
        );
      path = randomUUID() + ".webp";
      const { error } = await storage.upload(path, buffer, {
        contentType: "image/webp",
      });
      if (error) {
        path = null;
        throw Object.assign(error, { dependency: true });
      }
    }
    const row = await save(
      pool,
      values,
      path,
      req.body.reminder,
      req.body.submission,
      live.enabled,
    );
    if (!row) {
      if (path) await removePhoto(path);
      return fail(
        res,
        409,
        req.body.submission
          ? "Este aviso ya fue recibido. Revisa el mapa."
          : "Ya hay un reporte similar en este punto. Puedes confirmarlo en el mapa.",
      );
    }
    path = null;
    res.status(201).json(row);
    changed(values[0], row.id);
  } catch (e) {
    if (path) await removePhoto(path);
    throw e;
  }
});
app.use((req, res) => fail(res, 404, "Ruta no encontrada."));
app.use(errors);
server.headersTimeout = 15000;
server.requestTimeout = 45000;
server.keepAliveTimeout = 5000;
server.maxRequestsPerSocket = 200;
server.off("request", starting);
server.on("request", app);
console.log("Guayaquil Alerta · http://localhost:" + server.address().port);
// Los archivos fallidos quedan pendientes de reintento.
async function removePhoto(path) {
  try {
    const { error } = await storage.remove([path]);
    if (!error) return true;
  } catch {}
  console.warn("No se pudo eliminar una foto de Storage.");
  return false;
}
async function cleanup() {
  const results = await Promise.allSettled([
    live.reminders(),
    archiveExpired(pool, removePhoto),
  ]);
  for (const r of results)
    if (r.status === "rejected")
      console.error("Mantenimiento", r.reason.code || r.reason.name);
}
let running;
function scheduleCleanup() {
  if (!running)
    running = cleanup()
      .catch((e) => console.error("Limpieza", e.code || e.name))
      .finally(() => {
        running = null;
      });
}
const timer = setInterval(scheduleCleanup, 60000);
timer.unref();
scheduleCleanup();
function shutdown() {
  clearInterval(timer);
  stopEvents();
  live.close();
  server.close(async () => {
    await running;
    await pool.end();
  });
  setTimeout(() => process.exit(1), 30000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
