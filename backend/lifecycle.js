import { fail, throttle } from "./security.js";
import { gate } from "./capacity.js";

export const reviewMinutes = {
  red: 60,
  yellow: 30,
  green: 15,
  blue: 15,
  purple: 30,
};
export const voteStats = `count(*) FILTER(WHERE action='confirm' AND voted_at>now()-interval '30 minutes')::int AS confirmations,
count(*) FILTER(WHERE action='clear' AND voted_at>now()-interval '30 minutes')::int AS clear_votes,
max(voted_at) FILTER(WHERE action='confirm') AS last_confirmation`;

// Serializar votos por reporte evita que dos solicitudes concedan dos prórrogas.
export async function vote(pool, id, actor, action) {
  const db = await pool.connect();
  let discard = false;
  try {
    await db.query("BEGIN");
    const {
      rows: [report],
    } = await db.query(
      "SELECT kind,extended FROM public.reports WHERE id=$1 AND expires_at>clock_timestamp() AND outcome IS NULL FOR UPDATE",
      [id],
    );
    if (!report) {
      await db.query("ROLLBACK");
      return null;
    }
    const flood = ["red", "yellow"].includes(report.kind);
    if (action === "clear" && !flood) {
      await db.query("ROLLBACK");
      return { invalid: true };
    }
    await db.query(
      `INSERT INTO public.report_feedback(report_id,actor,action,voted_at) VALUES($1,$2,$3,now())
 ON CONFLICT(report_id,actor) DO UPDATE SET action=excluded.action,voted_at=now()
 WHERE report_feedback.action<>excluded.action OR report_feedback.voted_at IS NULL OR report_feedback.voted_at<=now()-interval '30 minutes'`,
      [id, actor, action],
    );
    const {
      rows: [stats],
    } = await db.query(
      "SELECT " + voteStats + " FROM public.report_feedback WHERE report_id=$1",
      [id],
    );
    const resolved =
      flood &&
      action === "clear" &&
      stats.clear_votes >= 3 &&
      !stats.confirmations;
    const extend =
      flood &&
      action === "confirm" &&
      stats.confirmations >= 3 &&
      !stats.clear_votes &&
      !report.extended;
    if (resolved)
      await db.query(
        "UPDATE public.reports SET expires_at=now(),outcome='resolved',reminder_id=NULL WHERE id=$1",
        [id],
      );
    if (extend)
      await db.query(
        "UPDATE public.reports SET extended=true, expires_at=expires_at+interval '60 minutes' WHERE id=$1",
        [id],
      );
    await db.query("COMMIT");
    return { ...stats, resolved, extended: report.extended || extend };
  } catch (e) {
    try {
      await db.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw e;
  } finally {
    db.release(discard);
  }
}

export async function archiveExpired(pool, removePhoto) {
  // El mismo comando marca y agrega cada lote, incluso si hay varias réplicas.
  const result = await pool.query(`WITH batch AS (
 SELECT id FROM public.reports WHERE NOT archived AND expires_at<=now() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
 ), closed AS (
 UPDATE public.reports r SET archived=true,outcome=coalesce(outcome,'expired'),reminder_id=NULL,remind_at=NULL,
 description=CASE WHEN kind IN ('blue','purple') OR outcome='discarded' THEN '' ELSE description END
 FROM batch WHERE r.id=batch.id RETURNING r.*),
 daily AS (INSERT INTO public.report_totals(day_ec,kind,outcome,total)
 SELECT (created_at AT TIME ZONE 'America/Guayaquil')::date,kind,outcome,count(*) FROM closed
 WHERE kind IN ('yellow','red') AND outcome<>'discarded' GROUP BY 1,2,3 ORDER BY 1,2,3
 ON CONFLICT(day_ec,kind,outcome) DO UPDATE SET total=report_totals.total+excluded.total)
 INSERT INTO public.flood_cells(hour_at,lat100,lng100,kind,outcome,total)
 SELECT date_trunc('hour',created_at),round(latitude*100)::int,round(longitude*100)::int,kind,outcome,count(*) FROM closed
 WHERE kind IN ('red','yellow') AND outcome<>'discarded' GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5
 ON CONFLICT(hour_at,lat100,lng100,kind,outcome) DO UPDATE SET total=flood_cells.total+excluded.total`);
  await pool.query(
    "DELETE FROM public.flood_cells WHERE hour_at<now()-interval '2 years'",
  );
  await pool.query(
    "DELETE FROM public.report_feedback f USING public.reports r WHERE r.id=f.report_id AND r.archived AND r.outcome<>'discarded'",
  );
  await pool.query(
    "DELETE FROM public.reports WHERE archived AND kind IN ('blue','purple') AND photo_path IS NULL",
  );
  const { rows } =
    await pool.query(`SELECT id,photo_path FROM public.reports WHERE archived AND photo_path IS NOT NULL AND
 (expires_at<=now()-interval '24 hours' OR kind IN ('blue','purple') OR outcome='discarded') ORDER BY expires_at LIMIT 250`);
  const removed = [];
  for (const r of rows) if (await removePhoto(r.photo_path)) removed.push(r.id);
  if (removed.length)
    await pool.query(
      "UPDATE public.reports SET photo_path=NULL WHERE id=ANY($1::uuid[])",
      [removed],
    );
  await pool.query(
    "UPDATE public.reports SET description='' WHERE archived AND description<>'' AND expires_at<=now()-interval '7 days'",
  );
  await pool.query(`DELETE FROM public.reports WHERE archived AND photo_path IS NULL AND
 (kind IN ('blue','purple') OR expires_at<=now()-CASE WHEN outcome='discarded' THEN interval '30 days' ELSE interval '7 days' END)`);
  return result.rowCount;
}

export function heatRoute(app, pool) {
  const cache = new Map();
  app.get("/api/heat", throttle(40, 60000), gate(10), async (req, res) => {
    const days = String(req.query.days ?? "7"),
      source = req.query.source ?? "community";
    if (
      !["1", "7", "30", "365", "730"].includes(days) ||
      !["community", "documented"].includes(source)
    )
      return fail(res, 400, "Filtro inválido.");
    const key = source + days;
    let entry = cache.get(key);
    if (!entry || entry.until < Date.now()) {
      const sql =
        source === "community"
          ? `SELECT lat100/100.0::float8 AS lat,lng100/100.0::float8 AS lng,sum(total)::int AS total FROM public.flood_cells WHERE hour_at>=date_trunc('hour',now()-$1::int*interval '1 day') GROUP BY 1,2`
          : `SELECT round(latitude*100)/100 AS lat,round(longitude*100)/100 AS lng,count(*)::int AS total FROM public.flood_history WHERE reported_at BETWEEN now()-$1::int*interval '1 day' AND now() GROUP BY 1,2`;
      entry = {
        until: Date.now() + 60000,
        data: pool.query(sql, [days]).then((r) => r.rows),
      };
      cache.set(key, entry);
    }
    try {
      res.set("Cache-Control", "public,max-age=60").json(await entry.data);
    } catch (e) {
      cache.delete(key);
      throw e;
    }
  });
}
