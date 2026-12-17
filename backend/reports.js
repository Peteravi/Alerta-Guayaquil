import { vote, voteStats, reviewMinutes } from "./lifecycle.js";
import { reportCache } from "./capacity.js";
import { createHash, randomUUID } from "node:crypto";
import { fields, throttle, fail } from "./security.js";
const minutes = { red: 180, yellow: 120, green: 45, blue: 60, purple: 120 };
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const version = "2026-12-17";
export function parseReport(body = {}, photo = false) {
  if (
    body?.terms !== version ||
    body?.consent !== version ||
    body?.photoConsent !== (photo ? version : undefined)
  )
    return null;
  if (
    !fields(body, [
      "terms",
      "consent",
      "photoConsent",
      "kind",
      "latitude",
      "longitude",
      "description",
      "reminder",
      "submission",
    ])
  )
    return null;
  if (
    ![body.latitude, body.longitude].every((x) =>
      typeof x === "number"
        ? Number.isFinite(x)
        : typeof x === "string" &&
          x.length <= 32 &&
          /^-?\d{1,3}(?:\.\d+)?$/.test(x),
    )
  )
    return null;
  if (
    body.reminder !== undefined &&
    (typeof body.reminder !== "string" ||
      !/^[-_a-zA-Z0-9]{22}$/.test(body.reminder))
  )
    return null;
  if (
    body.submission !== undefined &&
    (typeof body.submission !== "string" ||
      !uuid.test(body.submission) ||
      !["blue", "purple"].includes(body.kind))
  )
    return null;
  const { kind, description = "" } = body;
  const latitude = Number(body.latitude),
    longitude = Number(body.longitude);
  if (
    typeof kind !== "string" ||
    !Object.hasOwn(minutes, kind) ||
    typeof description !== "string" ||
    description.length > 280 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(
      description,
    ) ||
    !description.isWellFormed() ||
    !(
      latitude >= -2.4 &&
      latitude <= -1.95 &&
      longitude >= -80.15 &&
      longitude <= -79.8
    )
  )
    return null;
  const precision = ["blue", "purple"].includes(kind) ? 3 : 6;
  return [
    kind,
    +latitude.toFixed(precision),
    +longitude.toFixed(precision),
    description.trim(),
    minutes[kind],
  ];
}
export async function save(
  pool,
  values,
  path,
  reminder = null,
  submission = null,
  notify = false,
) {
  const db = await pool.connect();
  let discard = false;
  try {
    await db.query("BEGIN");
    const hash = submission
      ? createHash("sha256").update(submission.toLowerCase()).digest("hex")
      : null;
    if (!hash) {
      // Dos ubicaciones a menos de 0.00035 grados comparten al menos una celda.
      // El orden fijo evita bloqueos circulares al pedir varias celdas.
      const cell =
        Math.floor(values[1] * 1000) * 100000 + Math.floor(values[2] * 1000);
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtext($1),cell) FROM unnest($2::integer[]) AS cells(cell) ORDER BY cell",
        [values[0], [cell, cell + 1, cell + 100000, cell + 100001]],
      );
      const existing = await db.query(
        "SELECT id FROM public.reports WHERE kind=$1 AND created_at>now()-interval '10 minutes' AND expires_at>now() AND latitude > $2::float8-0.00035 AND latitude < $2::float8+0.00035 AND longitude > $3::float8-0.00035 AND longitude < $3::float8+0.00035 LIMIT 1",
        values.slice(0, 3),
      );
      if (existing.rowCount) {
        await db.query("ROLLBACK");
        return null;
      }
    }
    const closeToken = ["blue", "purple"].includes(values[0])
      ? randomUUID()
      : null;
    const result = await db.query(
      "INSERT INTO public.reports(kind,latitude,longitude,description,expires_at,photo_path,reminder_id,remind_at,close_hash,submission_hash,consent_version,photo_consent) VALUES($1,$2,$3,$4,now()+$5::int*interval '1 minute',$6,(SELECT id FROM public.push_subscriptions WHERE auth=$7 LIMIT 1),now()+$8::int*interval '1 minute',$9,$10,$11,$12) ON CONFLICT (submission_hash) WHERE submission_hash IS NOT NULL DO NOTHING RETURNING id,reminder_id IS NOT NULL AS reminder,expires_at",
      [
        ...values,
        path,
        reminder,
        reviewMinutes[values[0]],
        closeToken
          ? createHash("sha256").update(closeToken).digest("hex")
          : null,
        hash,
        version,
        Boolean(path),
      ],
    );
    if (!result.rows.length) {
      await db.query("ROLLBACK");
      return null;
    }
    if (notify && values[0] === "red")
      await db.query(
        "INSERT INTO public.push_jobs(report_id,subscriber_id,reminder) SELECT $1,id,false FROM public.push_subscriptions",
        [result.rows[0].id],
      );
    await db.query("COMMIT");
    return { ...result.rows[0], closeToken };
  } catch (e) {
    try {
      await db.query("ROLLBACK");
    } catch {
      discard = true;
      console.warn("No se pudo revertir la transacción.");
    }
    throw e;
  } finally {
    db.release(discard);
  }
}
export function registerReports(app, pool, changed) {
  async function page(before) {
    const { rows } = await pool.query(
      `SELECT r.id,r.kind,CASE WHEN kind IN ('blue','purple') THEN round(latitude::numeric,3)::float8 ELSE latitude END latitude,CASE WHEN kind IN ('blue','purple') THEN round(longitude::numeric,3)::float8 ELSE longitude END longitude,description,(kind NOT IN ('blue','purple') AND photo_path IS NOT NULL) AS has_photo,created_at,expires_at,extended,v.* FROM (SELECT * FROM public.reports WHERE expires_at>now() AND outcome IS NULL ${before ? "AND (created_at,id)<(SELECT created_at,id FROM public.reports WHERE id=$1)" : ""} ORDER BY created_at DESC,id DESC LIMIT 1001) r CROSS JOIN LATERAL (SELECT ${voteStats} FROM public.report_feedback WHERE report_id=r.id) v ORDER BY created_at DESC,id DESC`,
      before ? [before] : [],
    );
    return rows;
  }
  const cache = reportCache(() => page());
  app.get(
    "/api/reports",
    async (req, res, next) => {
      const { before } = req.query;
      if (before === undefined) return next();
      if (typeof before !== "string" || !uuid.test(before))
        return fail(res, 400, "Página inválida.");
      const rows = await page(before);
      res
        .set("Cache-Control", "no-store")
        .set("X-Truncated", String(rows.length > 1000))
        .json(rows.slice(0, 1000));
    },
    cache.serve,
  );
  app.post("/api/reports/:id/close", throttle(12), async (req, res) => {
    const token = req.body?.token;
    if (
      !uuid.test(req.params.id) ||
      typeof token !== "string" ||
      !uuid.test(token)
    )
      return fail(res, 400, "Datos de cierre inválidos.");
    const result = await pool.query(
      "UPDATE public.reports SET expires_at=now(),outcome='resolved',description='',close_hash=NULL,reminder_id=NULL WHERE id=$1 AND close_hash=$2 AND kind IN ('blue','purple') AND expires_at>now() AND outcome IS NULL",
      [req.params.id, createHash("sha256").update(token).digest("hex")],
    );
    if (!result.rowCount)
      return fail(res, 404, "No se pudo cerrar este aviso.");
    res.json({ ok: true });
    changed();
  });
  app.post("/api/reports/:id/feedback", throttle(40), async (req, res) => {
    const { action, device } = req.body || {};
    if (!uuid.test(req.params.id))
      return fail(res, 400, "Identificador de reporte inválido.");
    if (
      !fields(req.body, ["action", "device"]) ||
      !["confirm", "flag", "clear"].includes(action)
    )
      return fail(res, 400, "Selecciona una acción válida para este reporte.");
    if (typeof device !== "string" || !uuid.test(device))
      return fail(
        res,
        400,
        "Identificador de navegador inválido. Actualiza la página.",
      );
    const hash = createHash("sha256")
      .update(req.params.id.toLowerCase() + device.toLowerCase())
      .digest("hex");
    const result = await vote(pool, req.params.id, hash, action);
    if (!result) return fail(res, 404, "Este reporte ya no está activo.");
    if (result.invalid)
      return fail(
        res,
        400,
        "Solo puedes indicar que la vía se despejó en avisos de inundación.",
      );
    res.json({ ok: true, ...result });
    changed();
  });
  return cache;
}
