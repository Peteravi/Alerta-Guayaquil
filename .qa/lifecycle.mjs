import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { archiveExpired, vote } from "../backend/lifecycle.js";
import { save, parseReport } from "../backend/reports.js";
import { installLive } from "../backend/live.js";
import express from "../backend/node_modules/express/index.js";
import { createServer } from "node:http";
import push from "../backend/node_modules/web-push/src/index.js";
import { createECDH, randomBytes } from "node:crypto";
const db = new PGlite();
await db.exec(
  "CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA storage;CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit int,allowed_mime_types text[])",
);
const migration = await readFile("backend/init.sql", "utf8");
await db.exec(migration);
await db.exec(migration);
const query = async (sql, params) => {
  const r = await db.query(sql, params);
  return { ...r, rowCount: r.affectedRows || r.rows.length };
};
const pool = { query, connect: async () => ({ query, release() {} }) };
const one = async (sql, p) => (await query(sql, p)).rows[0];
const pushKeys = push.generateVAPIDKeys();
Object.assign(process.env, {
  VAPID_SUBJECT: "https://example.org/",
  VAPID_PRIVATE_KEY: pushKeys.privateKey,
  VAPID_PUBLIC_KEY: pushKeys.publicKey,
});
const auth = randomBytes(16).toString("base64url");
await query(
  "INSERT INTO public.push_subscriptions(endpoint,auth,p256dh) VALUES('https://fcm.googleapis.com/fcm/send/test',$1,$2)",
  [auth, createECDH("prime256v1").generateKeys().toString("base64url")],
);
const app = express(),
  server = createServer(app),
  live = installLive(server, app, pool, []);
const notices = [];
push.sendNotification = async (s, p) => notices.push(JSON.parse(p));
const insert = async (kind, path = null) =>
  (
    await save(
      pool,
      parseReport({
        terms: "2026-12-17",
        consent: "2026-12-17",
        kind,
        description: "dato privado",
        latitude: -2.1654,
        longitude: -79.9534,
      }),
      path,
      auth,
    )
  ).id;
const red = await insert("red", "test.webp"),
  blue = await insert("blue"),
  yellow = await insert("yellow");
await query(
  "UPDATE public.reports SET remind_at=now()-interval '1 min' WHERE id=$1",
  [blue],
);
await live.reminders();
await live.reminders();
assert.deepEqual(notices, [{ id: blue, reminder: true }]);
assert((await vote(pool, blue, "a", "clear")).invalid);
const row = (id) =>
  one(
    "SELECT *,extract(epoch FROM expires_at-created_at)/60 AS minutes FROM public.reports WHERE id=$1",
    [id],
  );
assert.equal(Number((await row(blue)).minutes), 60);
for (const actor of ["a", "a", "b"]) await vote(pool, red, actor, "confirm");
assert.equal((await row(red)).extended, false);
for (const actor of ["c", "d"]) await vote(pool, red, actor, "confirm");
assert.equal(Number((await row(red)).minutes), 240);
for (const actor of ["e", "f", "g"])
  assert.equal((await vote(pool, red, actor, "clear")).resolved, false);
for (const actor of ["a", "b", "c"]) await vote(pool, yellow, actor, "clear");
assert.equal((await row(yellow)).outcome, "resolved");
assert.equal(await vote(pool, yellow, "d", "confirm"), null);
await query(
  "UPDATE public.reports SET expires_at=now()-interval '25 hours' WHERE kind IN ('red','blue')",
);
const files = [];
const remove = async (path) => {
  files.push(path);
  return true;
};
await archiveExpired(pool, remove);
await archiveExpired(pool, remove);
assert.deepEqual(files, ["test.webp"]);
assert.equal(await row(blue), undefined);
assert.equal((await row(red)).outcome, "expired");
assert.equal(
  (await one("SELECT sum(total)::int AS n FROM public.flood_cells")).n,
  2,
);
assert.equal(
  (await one("SELECT sum(total)::int AS n FROM public.report_totals")).n,
  2,
);
await query("UPDATE public.reports SET expires_at=now()-interval '8 days'");
await archiveExpired(pool, remove);
assert.equal(await row(red), undefined);
assert.equal(
  (await one("SELECT sum(total)::int AS n FROM public.flood_cells")).n,
  2,
);
live.close();
await db.close();
console.log("Ciclo, votos, recordatorio simulado, archivo y purga OK");
