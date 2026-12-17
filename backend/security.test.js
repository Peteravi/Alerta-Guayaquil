import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { parseReport, save } from "./reports.js";
import { allowedOrigin } from "./security.js";
import { convert } from "./photos.js";
const data = {
  terms: "2026-12-17",
  consent: "2026-12-17",
  kind: "blue",
  latitude: -2.15678,
  longitude: -79.95678,
};
test("Exige la versión vigente y permiso específico para fotos", () => {
  assert.equal(parseReport({ ...data, terms: undefined }), null);
  assert.equal(parseReport({ ...data, consent: true }), null);
  const report = { ...data, kind: "green" };
  assert.equal(parseReport(report, true), null);
  assert.ok(parseReport({ ...report, photoConsent: data.consent }, true));
});
test("Coordenadas, privacidad, tipos y longitud", () => {
  assert.deepEqual(parseReport({ ...data, description: "  Ayuda  " }), [
    "blue",
    -2.157,
    -79.957,
    "Ayuda",
    60,
  ]);
  assert(
    parseReport({
      ...data,
      latitude: "-2.4",
      longitude: "-80.15",
      description: "a".repeat(280),
    }),
  );
  for (const invalid of [
    null,
    [],
    { ...data, kind: "otro" },
    { ...data, latitude: {} },
    { ...data, latitude: ["-2.1"] },
    { ...data, latitude: "-2.1e0" },
    { ...data, longitude: Infinity },
    { ...data, latitude: -2.401 },
    { ...data, description: "x".repeat(281) },
    { ...data, description: "a\u0000b" },
    { ...data, created_at: "hoy" },
  ])
    assert.equal(parseReport(invalid), null);
});
test("Orígenes exactos y desarrollo local", () => {
  const req = { headers: { host: "localhost:3000" } };
  const ok = "https://mapa.example.org";
  assert(allowedOrigin(ok, req, [ok]));
  assert(allowedOrigin("http://localhost:3000", req, []));
  for (const origin of [
    "null",
    undefined,
    ok + ".invalid",
    ok + "/ruta",
    "http://mapa.example.org",
  ])
    assert(!allowedOrigin(origin, req, [ok]));
});
test("Recodificación de imágenes y rechazo de formatos incorrectos", async () => {
  const image = sharp({
    create: { width: 1300, height: 300, channels: 3, background: "blue" },
  });
  for (const type of ["jpeg", "png", "webp"]) {
    const buffer = await image.clone().toFormat(type).toBuffer();
    const output = await convert({ buffer, mimetype: "image/" + type });
    const meta = await sharp(output).metadata();
    assert.equal(meta.width, 1200);
    assert.equal(meta.format, "webp");
    assert.equal(meta.exif, undefined);
    assert.equal(await convert({ buffer, mimetype: "text/plain" }), null);
  }
  assert.equal(
    await convert({ buffer: Buffer.from("datos"), mimetype: "image/png" }),
    null,
  );
});
test("Una escritura fallida revierte y devuelve el cliente al pool", async () => {
  const calls = [];
  const db = {
    query: async (sql) => {
      calls.push(sql);
      if (sql.startsWith("INSERT")) throw Error("fallo simulado");
      return { rowCount: 0 };
    },
    release: () => calls.push("release"),
  };
  await assert.rejects(
    save({ connect: async () => db }, parseReport(data), null),
    /simulado/,
  );
  assert.deepEqual(calls.slice(-2), ["ROLLBACK", "release"]);
});
