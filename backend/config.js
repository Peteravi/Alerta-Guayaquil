import "dotenv/config";
import pg from "pg";
const {
  DATABASE_URL,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  FRONTEND_ORIGIN,
} = process.env;
const url = URL.parse(DATABASE_URL);
const project = URL.parse(SUPABASE_URL);
const errors = [];
if (
  !url ||
  !["postgresql:", "postgres:"].includes(url.protocol) ||
  !url.hostname ||
  url.hostname.toLowerCase() === "host" ||
  url.username === "postgres.PROJECT" ||
  url.password === "PASSWORD"
)
  errors.push(
    "DATABASE_URL — copia la URI del Session Pooler de Supabase y sustituye la contraseña por la real, codificada para URL.",
  );
if (
  !project ||
  (project.protocol !== "https:" &&
    !(
      project.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(project.hostname)
    )) ||
  project.username ||
  project.password ||
  project.search ||
  project.hash ||
  project.hostname === "project.supabase.co"
)
  errors.push("SUPABASE_URL — indica la URL de tu proyecto.");
if (!SUPABASE_SERVICE_ROLE_KEY || SUPABASE_SERVICE_ROLE_KEY === "replace_me")
  errors.push(
    "SUPABASE_SERVICE_ROLE_KEY — indica la clave service_role del proyecto.",
  );
export const origins = (FRONTEND_ORIGIN ?? "")
  .split(",")
  .map((value) => value.trim());
if (
  !origins.every((origin) => {
    const url = URL.parse(origin);
    return url?.origin === origin && ["http:", "https:"].includes(url.protocol);
  })
)
  errors.push(
    "FRONTEND_ORIGIN debe contener orígenes HTTP o HTTPS sin rutas ni barras finales.",
  );
if (
  !/^\d{1,5}$/.test(process.env.PORT ?? "3000") ||
  Number(process.env.PORT) > 65535 ||
  Number(process.env.PORT) === 0
)
  errors.push("PORT debe estar entre 1 y 65535.");
if (!/^\d$/.test(process.env.TRUST_PROXY ?? "0"))
  errors.push("TRUST_PROXY debe indicar de 0 a 9 saltos.");
if (!["true", "false"].includes(process.env.AUTO_MIGRATE ?? "true"))
  errors.push("AUTO_MIGRATE debe ser true o false.");
const max = Number(process.env.DB_POOL_MAX ?? 5);
if (!Number.isInteger(max) || max < 2 || max > 50)
  errors.push("DB_POOL_MAX debe estar entre 2 y 50.");
if (!["true", "false"].includes(process.env.DB_EVENTS ?? "false"))
  errors.push("DB_EVENTS debe ser true o false.");
if (errors.length) {
  console.error(
    ["Revisa backend/.env o las variables del entorno", ...errors].join("\n"),
  );
  process.exit(1);
}
for (const key of [...url.searchParams.keys()])
  if (/^ssl|^uselibpqcompat$/i.test(key)) url.searchParams.delete(key);
const settings = {
  connectionString: url.toString(),
  ssl: {
    rejectUnauthorized: true,
    ...(process.env.DATABASE_CA
      ? { ca: process.env.DATABASE_CA.replace(/\\n/g, "\n") }
      : {}),
  },
  max,
  statement_timeout: 15000,
  lock_timeout: 5000,
  idle_in_transaction_session_timeout: 20000,
  connectionTimeoutMillis: 5000,
  keepAlive: true,
};
const pool = new pg.Pool(settings);
export const eventClient = () => new pg.Client(settings);
pool.on("error", (e) => console.error("PostgreSQL", e.code));
export { pool, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY };
