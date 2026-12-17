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
import { chromium } from "playwright-core";
import { registerReports } from "../backend/reports.js";
import { randomUUID } from "node:crypto";
const help = parseReport({
  terms: "2026-12-17",
  consent: "2026-12-17",
  kind: "blue",
  latitude: -2.17,
  longitude: -79.92,
});
const key = randomUUID();
assert((await save(pool, help, null, auth, key)).id);
assert.equal(await save(pool, help, null, auth, key), null);
assert((await save(pool, help, null, null, randomUUID())).id);
const ids = [];
for (let i = 0; i < 3; i++)
  ids.push(
    (
      await save(
        pool,
        parseReport({
          terms: "2026-12-17",
          consent: "2026-12-17",
          kind: "red",
          latitude: -2.17 - i * 0.01,
          longitude: -79.9,
        }),
        null,
        null,
        null,
        true,
      )
    ).id,
  );
await query(
  "UPDATE public.reports SET remind_at=now() WHERE reminder_id IS NOT NULL",
);
const received = [];
push.sendNotification = async (s, p) => {
  throw Object.assign(Error(), { statusCode: 503 });
};
await live.reminders();
assert.equal(
  (
    await one(
      "SELECT count(*)::int AS n FROM public.push_jobs WHERE attempts=1",
    )
  ).n,
  4,
);
await query("UPDATE public.push_jobs SET available_at=now()");
push.sendNotification = async (s, p) => received.push(JSON.parse(p));
await live.reminders();
assert.equal(received.length, 4);
assert(ids.every((id) => received.some((x) => x.id === id)));
assert(received.some((x) => x.reminder));
assert.equal(
  (await one("SELECT count(*)::int AS n FROM public.push_jobs")).n,
  0,
);
console.log("Ayudas independientes, reenvío, cola y reintentos OK");
await query(
  "INSERT INTO public.reports(kind,latitude,longitude) SELECT 'green',-2.18,-79.93 FROM generate_series(1,1000)",
);
registerReports(app, pool, () => {});
app.use(express.static("frontend"));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", (e) => console.error(e));
  await page.route("https://**/*", (r) => r.abort());
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", {
      value: {
        watchPosition(ok, fail) {
          window.fix = (accuracy) =>
            ok({ coords: { latitude: -2.17, longitude: -79.92, accuracy } });
          window.lose = () => fail({ code: 3 });
          return 0;
        },
        clearWatch() {
          window.stopped = true;
        },
        getCurrentPosition(ok) {
          ok({ coords: { latitude: -2.18, longitude: -79.93, accuracy: 250 } });
        },
      },
    });
  });
  await page.goto(url);
  page.setDefaultTimeout(10000);
  await page.waitForFunction(() => reports.length === 1005);
  assert.equal(
    await page.evaluate(() => new Set(reports.map((x) => x.id)).size),
    1005,
  );
  await page.click("#gps");
  await page.evaluate(() => lose());
  await page.click("#report");
  assert(await page.evaluate(() => !document.querySelector("#dialog").open));
  await page.evaluate(() => fix(8));
  assert.match(await page.textContent("#gpsMessage"), /8 m/);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  assert.match(await page.textContent("#networkMessage"), /Sin conexión/);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForFunction(
    () => !document.querySelector("#networkMessage").textContent,
  );
  assert.match(await page.textContent("#gpsMessage"), /8 m/);
  await page.click("#report");
  assert(
    await page.evaluate(
      () => window.stopped && document.querySelector("#dialog").open,
    ),
  );
  console.log("1005 avisos, GPS, precisión, formulario y reconexión OK");
} finally {
  await browser.close();
  live.close();
  server.close();
  await db.close();
}
