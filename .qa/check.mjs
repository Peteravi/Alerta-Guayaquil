import { PGlite } from "@electric-sql/pglite";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import pg from "../backend/node_modules/pg/lib/index.js";

import assert from "node:assert/strict";
import push from "../backend/node_modules/web-push/src/index.js";
import { createECDH, randomBytes } from "node:crypto";
const keys = push.generateVAPIDKeys();
Object.assign(process.env, {
  VAPID_PRIVATE_KEY: keys.privateKey,
  VAPID_PUBLIC_KEY: keys.publicKey,
  VAPID_SUBJECT: "https://example.org/",
});
const calls = [];
push.sendNotification = async (s, p, options) => {
  const signed = push.generateRequestDetails(s, p, options);
  assert(signed.headers.Authorization && signed.body.length);
  calls.push(JSON.parse(p));
};
const db = new PGlite();
await db.exec(
  "CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA storage;CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit int,allowed_mime_types text[])",
);
const query = async (sql, args) => {
  if (sql.includes("CREATE TABLE")) return db.exec(sql);
  const result = await db.query(sql, args);
  return { ...result, rowCount: result.rows.length || result.affectedRows };
};
pg.Pool.prototype.connect = async () => ({ query, release() {} });
pg.Pool.prototype.query = query;
Object.assign(process.env, {
  DATABASE_URL: "postgres://test:test@127.0.0.1/test",
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "dummy",
  PORT: "38931",
  AUTO_MIGRATE: "true",
  DB_EVENTS: "false",
  BIND_LOCAL: "true",
  DB_POOL_MAX: "5",
  FRONTEND_ORIGIN: "http://127.0.0.1:38932",
});
await import("../backend/server.js");
const historySQL = (
  await readFile("backend/flood-20261216.sql", "utf8")
).trim();
await db.exec(historySQL);
await db.exec(historySQL);
assert.equal(
  (await (await fetch("http://127.0.0.1:38931/api/flood-history")).json())
    .length,
  15,
);

const url = "http://127.0.0.1:38931/api/reports";
const baseFetch = globalThis.fetch;
globalThis.fetch = async (input, opts) => {
  const uri = new URL(input.url || input);
  if (uri.hostname === "test.supabase.co") {
    if (uri.pathname.startsWith("/storage/v1/object/sign/report-photos/"))
      return Response.json({
        signedURL: "/object/sign/report-photos/fixture.webp?token=mock",
      });
    throw Error("Ruta de almacenamiento inesperada");
  }
  return baseFetch(input, opts);
};
assert.deepEqual(
  (await (await fetch(new URL("/health", url))).json()).feedbackActions,
  ["confirm", "clear", "flag"],
);
assert.equal(
  (await (await fetch(new URL("/api/push/key", url))).json()).publicKey,
  keys.publicKey,
);
assert.equal(
  (await fetch(new URL("/api/heat?source=community&days=7", url))).status,
  200,
);
const fixture = "5655e664-1e75-48b0-b0ce-16b8467c2df1";
await query(
  "INSERT INTO public.reports(id,kind,latitude,longitude,photo_path) VALUES($1,'red',-2.12,-79.92,'fixture.webp')",
  [fixture],
);
const photo = await fetch(url + "/" + fixture + "/photo", {
  redirect: "manual",
});
assert.equal(photo.status, 302);
assert.equal(
  new URL(photo.headers.get("location")).hostname,
  "test.supabase.co",
);
await query("DELETE FROM public.reports WHERE id=$1", [fixture]);
const send = (body) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const data = {
  terms: "2026-12-17",
  consent: "2026-12-17",
  kind: "blue",
  latitude: -2.14567,
  longitude: -79.94678,
};
const bad = async (response, status) => {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const body = await response.json();
  assert.equal(typeof body.error, "string");
  assert(!JSON.stringify(body).includes("private-test"));
  assert.equal(body.requestId, response.headers.get("x-request-id"));
};
const post = (mime, body, headers = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": mime, ...headers },
    body,
  });
await bad(await post("text/plain", "dato"), 415);
await bad(await post("application/json", "{"), 400);
await bad(await post("application/json", "x".repeat(17000)), 413);
await bad(
  await post("application/json", "{}", { Origin: "https://invalid.example" }),
  403,
);
await bad(await fetch(url + "/invalid/photo"), 400);
await bad(await fetch(url + "/invalid"), 404);
const form = new FormData();
for (const [k, v] of Object.entries({
  ...data,
  photoConsent: "2026-12-17",
  kind: "green",
}))
  form.set(k, v);
form.set("photo", new Blob(["datos"], { type: "image/png" }), "foto.png");
await bad(await fetch(url, { method: "POST", body: form }), 400);
pg.Pool.prototype.query = async () => {
  throw Object.assign(Error("private-test"), { code: "ECONNRESET" });
};
await bad(await fetch(url), 503);
await bad(await fetch(new URL("/health", url)), 503);
pg.Pool.prototype.query = query;
assert.equal((await fetch(new URL("/health", url))).status, 200);
assert.equal((await send({ ...data, latitude: 0 })).status, 400);
const createdHelp = await send(data);
assert.equal(createdHelp.status, 201);
const help = await createdHelp.json();
assert(help.closeToken);
assert.equal((await send(data)).status, 409);
assert.equal((await (await fetch(url)).json())[0].latitude, -2.146);
const subscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/test",
  keys: {
    p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  },
};
const subscribe = (body) =>
  fetch("http://127.0.0.1:38931/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
assert.equal(
  (await subscribe({ ...subscription, endpoint: "https://localhost/test" }))
    .status,
  400,
);
assert.equal((await subscribe(subscription)).status, 204);
await bad(await subscribe({ ...subscription, remove: "false" }), 400);
console.log("API OK");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => {
    console.log(e);
    errors.push(e);
  });
  await page.route("https://**/*", (r) => r.abort());
  page.on("console", (m) => {
    if (!m.text().includes("ERR_FAILED")) console.log(m.text().slice(0, 120));
  });
  await page.goto("http://127.0.0.1:38931");
  await page.waitForSelector("#feed button");
  await page.click("#archive summary");
  await page.click("#past button");
  await page.getByText(/Cruce aproximado/).waitFor();
  await page.click(".leaflet-popup-close-button");
  await page.click("#archive summary");
  await page.evaluate(() => {
    map.setView([-2.17, -79.92], 13, { animate: false });
    document.getElementById("panel").scrollTop = 0;
  });
  await page.waitForSelector(".live-state.active");
  await page.click("#bell");
  await page.locator("#alerts .btn-close").click();
  await page.click("#map", { position: { x: 310, y: 305 } });
  await page.click("#report");
  await page.selectOption("#kind", "red");
  assert.equal(
    await page.locator("#form").evaluate((f) => f.checkValidity()),
    false,
  );
  await page.click("#form [data-legal=policy]");
  await page.waitForSelector("#legal #policy");
  await page.click("#legal .btn-close");
  await page.setInputFiles("#photo", {
    name: "test.png",
    mimeType: "image/png",
    buffer: Buffer.from("test"),
  });
  await page.waitForSelector("#photoPermission");
  await page.setInputFiles("#photo", []);
  await page.check("[name=terms]");
  await page.check("[name=consent]");
  await page.click("#form [type=submit]");
  await page.waitForSelector("#feed button:nth-child(2)");
  assert.equal(calls.length, 1);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const worker = page.context().serviceWorkers()[0];
  const shown = await worker.evaluate(async (payload) => {
    let notification;
    const original = self.registration.showNotification;
    self.registration.showNotification = async (title, opts) => {
      notification = opts.data.id;
    };
    self.dispatchEvent(
      new PushEvent("push", { data: JSON.stringify(payload) }),
    );
    self.registration.showNotification = original;
    return notification;
  }, calls[0]);
  assert.equal(shown, calls[0].id);
  assert.equal(
    (await subscribe({ ...subscription, remove: true })).status,
    204,
  );
  await page.click("#feed button");
  await page.evaluate(() => localStorage.setItem("alertDevice", "obsoleto"));
  await page.getByText("Ya está libre", { exact: true }).click();
  await page.getByText("Aviso de despeje registrado").waitFor();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("alertDevice").length),
    36,
  );
  await page.getByText("Sigue inundado", { exact: true }).click();
  await page.getByText("Confirmación registrada").waitFor();
  await page.getByText("Denunciar", { exact: true }).click();
  await page.getByText("Denuncia registrada").waitFor();
  await page.click("#openHeat");
  await page.selectOption("#heatSource", "documented");
  await page.selectOption("#heatDays", "730");
  await page.getByText(/15 reportes ·/).waitFor();
  await page.click("#closeHeat");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.click("#toggle");
  await page.click("#theme");
  await page.click("#filters button");
  await page.click("#all");
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= 360),
  );
  await page.click("#toggle");
  assert.equal(errors.length, 0);
  await send({ ...data, kind: "yellow" });
  await page
    .locator("#total")
    .filter({ hasText: /^3$/ })
    .waitFor({ state: "attached" });
  console.log("UI + WebSocket + push mock OK");
  await page.click("#mapSearch");
  const search = page.locator("#search");
  for (const q of ["9 de octubre", "calle 8", "10 de agosto 99999"]) {
    await search.fill(q);
    await page.locator("#results strong").first().waitFor();
    assert.match(
      await page.locator("#results button").first().innerText(),
      /Tramo de calle/,
    );
  }
  for (const q of ["9 de Octubre y Boyaca", "Boyacá con Av. 9 de Octubre"]) {
    await search.fill(q);
    await page
      .locator("#results button")
      .filter({ hasText: "Intersección" })
      .first()
      .waitFor();
    assert.match(
      await page.locator("#results strong").first().innerText(),
      /Boyacá/,
    );
  }
  await search.fill("10 de Agosto 213");
  await page
    .locator("#results button")
    .filter({ hasText: "Dirección registrada" })
    .first()
    .waitFor();
  assert.equal(
    await page.locator("#results strong").first().innerText(),
    "10 de Agosto 213",
  );
  await search.fill("av. victor emilio estrada");
  await page
    .locator("#results button")
    .filter({ hasText: "Tramo de calle" })
    .first()
    .waitFor();
  await search.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.getByText(/Tramo aproximado/).waitFor();
  assert.equal(errors.length, 0);
  console.log("Búsqueda móvil, cruces, números y calles OK");
  for (let i = 0; i < 2; i++) assert.equal((await send({})).status, 400);
  await bad(await send({}), 429);
  console.log("Validaciones HTTP y límites OK");
  const closeHelp = (token) =>
    fetch(url + "/" + help.id + "/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
  assert.equal((await closeHelp(crypto.randomUUID())).status, 404);
  assert.equal((await closeHelp(help.closeToken)).status, 200);
  assert.equal((await closeHelp(help.closeToken)).status, 404);
} finally {
  await browser.close();
}
process.exit(0);
