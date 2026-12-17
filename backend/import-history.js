import { pool } from "./config.js";
import { readFile } from "node:fs/promises";
const db = await pool.connect();
try {
  await db.query("BEGIN");
  const read = async (file) =>
    (await readFile(new URL(file, import.meta.url), "utf8")).trim();
  await db.query(await read("./flood-history.sql"));
  const result = await db.query(await read("./flood-20261216.sql"));
  const { rows } = await db.query(
    "SELECT count(*)::int AS total, min(reported_at) AS first_report,max(reported_at) AS last_report FROM public.flood_history WHERE (reported_at AT TIME ZONE 'America/Guayaquil')::date='2026-12-16'",
  );
  if (rows[0].total < 15 || new Date(rows[0].last_report) >= new Date())
    throw Error("Fecha o cantidad inesperada");
  await db.query("COMMIT");
  console.log("Historial confirmado", result.rowCount, rows[0]);
} catch (e) {
  await db.query("ROLLBACK");
  console.error(e.code || e.name);
  process.exitCode = 1;
} finally {
  db.release();
  await pool.end();
}
