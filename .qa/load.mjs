// Ensayo cerrado en loopback. Nunca lee una URL de destino ni usa la base externa.
import { PGlite } from "@electric-sql/pglite";
import pg from "../backend/node_modules/pg/lib/index.js";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
const db = new PGlite();
await db.exec(
  "CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA storage;CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit int,allowed_mime_types text[])",
);
let builds = 0,
  blocked = false;
const query = async (sql, args) => {
  if (sql.includes("CREATE TABLE")) return db.exec(sql);
  if (sql.includes("LIMIT 1001")) {
    builds++;
    if (blocked) throw Object.assign(Error(), { code: "ECONNRESET" });
  }
  const result = await db.query(sql, args);
  return { ...result, rowCount: result.rows.length || result.affectedRows };
};
// PGlite tiene una única sesión. Se serializan transacciones completas.
let chain = Promise.resolve();
pg.Pool.prototype.connect = async function () {
  const before = chain;
  let release;
  chain = new Promise((r) => (release = r));
  await before;
  return { query, release };
};
pg.Pool.prototype.query = async function (...params) {
  const client = await this.connect();
  try {
    return await query(...params);
  } finally {
    client.release();
  }
};
Object.assign(process.env, {
  BIND_LOCAL: "true",
  PORT: "38933",
  DATABASE_URL: "postgres://demo:demo@127.0.0.1/test",
  SUPABASE_URL: "https://example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "fake",
  AUTO_MIGRATE: "true",
  DB_EVENTS: "false",
  DB_POOL_MAX: "5",
  TRUST_PROXY: "1",
  FRONTEND_ORIGIN: "http://127.0.0.1:38933",
  VAPID_PUBLIC_KEY: "",
  VAPID_PRIVATE_KEY: "",
  VAPID_SUBJECT: "",
});
await import("../backend/server.js");
await db.exec(
  "INSERT INTO public.reports(kind,latitude,longitude,description) SELECT 'green',-2.1,-79.9,'Prueba local '||i FROM generate_series(1,1000) i",
);
const url = "http://127.0.0.1:38933/api/reports";
async function batch(count, parallel, write = false, offset = 0) {
  const durations = [],
    statuses = {},
    start = performance.now();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (cursor < count) {
        const i = cursor++,
          t = performance.now();
        const headers = { "X-Forwarded-For": "192.0.2." + (1 + (i % 150)) };
        const opts = { headers, signal: AbortSignal.timeout(15000) };
        if (write) {
          opts.method = "POST";
          headers["content-type"] = "application/json";
          opts.body = JSON.stringify({
            terms: "2026-12-17",
            consent: "2026-12-17",
            kind: "yellow",
            latitude: -2.35 + (offset + i) * 0.001,
            longitude: -79.95,
          });
        }
        const res = await fetch(url, opts);
        await res.arrayBuffer();
        statuses[res.status] = (statuses[res.status] || 0) + 1;
        durations.push(performance.now() - t);
      }
    }),
  );
  durations.sort((a, b) => a - b);
  console.log({
    method: write ? "POST" : "GET",
    count,
    parallel,
    statuses,
    p95ms: Math.round(durations[Math.ceil(0.95 * count) - 1]),
    elapsedMs: Math.round(performance.now() - start),
    builds,
  });
  return statuses;
}
const initial = await batch(1000, 50);
assert.equal(initial[200], 1000);
assert(builds < 10);
const check = await fetch(url);
assert.equal(check.headers.get("content-encoding"), "gzip");
const original = await check.json();
assert.equal(original.length, 1000);
const since = check.headers.get("x-map-version");
const empty = await fetch(url + "?since=" + since);
assert.deepEqual(await empty.json(), { upsert: [], remove: [] });
const reset = await fetch(url + "?since=unknown");
assert.equal((await reset.json()).length, 1000);
const [reads, writes] = await Promise.all([batch(300, 25), batch(60, 8, true)]);
assert.equal(reads[200], 300);
assert.equal(writes[201], 60);
const burst = await batch(70, 70, true, 80);
assert.equal((burst[201] || 0) + (burst[503] || 0), 70);
const saved = await db.query(
  "SELECT count(*)::int AS n FROM public.reports WHERE kind='yellow'",
);
assert.equal(saved.rows[0].n, 60 + (burst[201] || 0));
await sleep(900);
const latest = await fetch(url);
assert.equal(latest.headers.get("x-truncated"), "true");
const current = await latest.json();
assert.equal(current[0].kind, "yellow");
const delta = await fetch(url + "?since=" + since);
if (delta.headers.get("x-map-delta") === "1") {
  const patch = await delta.json();
  const merged = new Map(original.map((r) => [r.id, r]));
  for (const id of patch.remove) merged.delete(id);
  for (const row of patch.upsert) merged.set(row.id, row);
  assert.deepEqual(merged, new Map(current.map((r) => [r.id, r])));
  console.log(
    "gzip bytes full/delta",
    latest.headers.get("content-length"),
    delta.headers.get("content-length"),
  );
} else assert.deepEqual(await delta.json(), current);
blocked = true;
await sleep(5100);
const fallback = await fetch(url);
assert.equal(fallback.headers.get("x-map-stale"), "1");
await fallback.arrayBuffer();
blocked = false;
await sleep(2100);
const again = await fetch(url);
assert.equal(again.status, 200);
assert.equal(again.headers.get("x-map-stale"), null);
await again.arrayBuffer();
console.log("Persistencia y recuperación OK");
await db.close();
process.exit(0);
