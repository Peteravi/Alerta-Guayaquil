import { createHash } from "node:crypto";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { fail } from "./security.js";
const compress = promisify(gzip);

// Una sola consulta y una sola compresión por versión y proceso.
export function reportCache(load) {
  let snapshot,
    inflight,
    revision = 0,
    dirty = false,
    retryAt = 0;
  const stats = { builds: 0, hits: 0, shared: 0, stale: 0, deltas: 0 };
  const history = new Map();
  async function differences(item, base) {
    const upsert = [],
      remove = [];
    for (const [id, json] of item.records)
      if (base.get(id) !== json) upsert.push(JSON.parse(json));
    for (const id of base.keys()) if (!item.records.has(id)) remove.push(id);
    const body = Buffer.from(JSON.stringify({ upsert, remove }));
    return { body, zipped: await compress(body, { level: 3 }) };
  }
  async function build() {
    const version = revision;
    stats.builds++;
    const result = await load();
    const rows = result.slice(0, 1000),
      truncated = String(result.length > 1000);
    const body = Buffer.from(JSON.stringify(rows));
    const etag =
      'W/"' +
      createHash("sha256").update(body).update(truncated).digest("base64url") +
      '"';
    const zipped = await compress(body, { level: 3 });
    const time = Date.now();
    const token = etag.slice(3, -1);
    const records = new Map(rows.map((r) => [r.id, JSON.stringify(r)]));
    history.set(token, records);
    if (history.size > 6) history.delete(history.keys().next().value);
    snapshot = {
      etag,
      body,
      zipped,
      truncated,
      time,
      records,
      token,
      patches: new Map(),
      expires: Math.min(
        time + 5000,
        ...rows.map((r) => Date.parse(r.expires_at)),
      ),
    };
    dirty = version !== revision;
    retryAt = 0;
    return snapshot;
  }
  async function get() {
    const now = Date.now();
    if (
      snapshot &&
      now < snapshot.expires &&
      (!dirty || now - snapshot.time < 750)
    ) {
      stats.hits++;
      return snapshot;
    }
    if (now < retryAt)
      throw Object.assign(new Error("Mapa en espera"), { dependency: true });
    if (!inflight)
      inflight = build()
        .catch((e) => {
          retryAt = Date.now() + 2000;
          throw e;
        })
        .finally(() => {
          inflight = null;
        });
    else stats.shared++;
    return inflight;
  }
  async function serve(req, res) {
    let item;
    try {
      item = await get();
    } catch (e) {
      if (!snapshot || Date.now() - snapshot.time > 30000) throw e;
      stats.stale++;
      item = snapshot;
      res.set("X-Map-Stale", "1");
    }
    if (res.destroyed) return;
    const since = req.query.since;
    const base = typeof since === "string" && history.get(since);
    let content = item;
    if (base) {
      if (!item.patches.has(since))
        item.patches.set(since, differences(item, base));
      content = await item.patches.get(since);
      stats.deltas++;
      res.set("X-Map-Delta", "1");
    }
    res
      .set({
        "Cache-Control": base ? "no-store" : "private, no-cache",
        "X-Map-Version": item.token,
        "X-Truncated": item.truncated,
        ETag: base ? 'W/"' + since + "." + item.token + '"' : item.etag,
        "Content-Type": "application/json; charset=utf-8",
      })
      .vary("Accept-Encoding");
    if (req.fresh) return res.status(304).end();
    const zip = req.acceptsEncodings("gzip", "identity") === "gzip";
    const body = zip ? content.zipped : content.body;
    if (zip) res.set("Content-Encoding", "gzip");
    res.set("Content-Length", String(body.length));
    res.end(req.method === "HEAD" ? undefined : body);
  }
  return {
    serve,
    stats,
    invalidate() {
      retryAt = 0;
      dirty = true;
      revision++;
    },
  };
}

export function gate(max, queueLimit = 0) {
  let active = 0;
  const queue = new Set();
  const counts = { queued: 0, rejected: 0 };
  function admit(req, res, next) {
    function reject() {
      counts.rejected++;
      res.set("Retry-After", "3");
      return fail(
        res,
        503,
        "Alta demanda. Espera unos segundos y vuelve a intentar.",
      );
    }
    if (active >= max) {
      if (queue.size >= queueLimit || !req.is("application/json"))
        return reject();
      counts.queued++;
      const expire = setTimeout(() => {
        cancel();
        if (!res.destroyed) reject();
      }, 2500);
      function cancel() {
        clearTimeout(expire);
        queue.delete(start);
        res.off("close", cancel);
      }
      function start() {
        cancel();
        if (!res.destroyed) admit(req, res, next);
      }
      res.once("close", cancel);
      queue.add(start);
      return;
    }
    active++;
    let done = false;
    const release = () => {
      if (!done) {
        done = true;
        active--;
        if (queue.size) queue.values().next().value();
      }
    };
    res.once("finish", release);
    res.once("close", release);
    next();
  }
  admit.stats = () => ({ ...counts, active, waiting: queue.size });
  return admit;
}

// El canal utiliza una sesión PostgreSQL exclusiva, independiente del pool HTTP.
export function listenChanges(createClient, changed) {
  let stopped = false,
    client,
    timer,
    attempt = 0;
  async function connect() {
    if (stopped) return;
    const next = createClient();
    client = next;
    let failed = false;
    function reconnect() {
      if (stopped || failed) return;
      failed = true;
      next.end().catch(() => {});
      console.warn("Canal de réplicas desconectado. Reintentando.");
      timer = setTimeout(
        connect,
        Math.min(30000, 1000 * 2 ** Math.min(attempt++, 5)) +
          Math.random() * 1000,
      );
      timer.unref();
    }
    next.on("error", reconnect);
    next.on("end", reconnect);
    next.on("notification", () => changed());
    try {
      await next.connect();
      await next.query("LISTEN guayaquil_changes");
      attempt = 0;
      changed();
    } catch {
      reconnect();
    }
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    client?.end().catch(() => {});
  };
}
