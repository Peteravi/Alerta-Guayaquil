import { randomUUID } from "node:crypto";
import rateLimit from "express-rate-limit";
import multer from "multer";

export function allowedOrigin(origin, req, origins) {
  const url = URL.parse(origin);
  return (
    !!url &&
    url.origin === origin &&
    ["https:", "http:"].includes(url.protocol) &&
    (origins.includes(origin) ||
      (url.host === req.headers.host &&
        (url.protocol === "https:" ||
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
  );
}

export function headers(origins) {
  return (req, res, next) => {
    res.locals.requestId = randomUUID();
    res.set({
      "X-Request-Id": res.locals.requestId,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "geolocation=(self), camera=(), microphone=()",
      "Content-Security-Policy":
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' wss: ws://localhost:* ws://127.0.0.1:* https://nominatim.openstreetmap.org; form-action 'self'",
    });
    if (req.secure) res.set("Strict-Transport-Security", "max-age=15552000");
    if (req.path.startsWith("/api/") || req.path === "/health")
      res.set("Cache-Control", "no-store");
    if (
      req.headers.origin &&
      ["POST", "OPTIONS"].includes(req.method) &&
      !allowedOrigin(req.headers.origin, req, origins)
    )
      return fail(res, 403, "Origen no autorizado.");
    next();
  };
}
export function fail(res, status, error) {
  return res.status(status).json({ error, requestId: res.locals.requestId });
}
export function throttle(limit, windowMs = 600000) {
  return rateLimit({
    limit,
    windowMs,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) =>
      fail(res, 429, "Demasiadas solicitudes. Intenta de nuevo más tarde."),
  });
}
export function bodyType(req, res, next) {
  if (req.method !== "POST") return next();
  const multipart =
    req.is("multipart/form-data") && /^\/api\/reports\/?$/i.test(req.path);
  if (!multipart && !req.is("application/json"))
    return fail(res, 415, "Usa JSON o el formulario de reportes.");
  if (
    Number(req.headers["content-length"]) >
    (multipart ? 5 * 1024 * 1024 + 16384 : 16384)
  )
    return fail(res, 413, "Solicitud demasiado grande.");
  next();
}
export function fields(body, names) {
  return (
    body !== null &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    Object.keys(body).every((k) => names.includes(k))
  );
}
export function errors(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (req.aborted) return;
  if (err instanceof multer.MulterError) {
    const tooLarge = ["LIMIT_FILE_SIZE", "LIMIT_FIELD_VALUE"].includes(
      err.code,
    );
    return fail(
      res,
      tooLarge ? 413 : 400,
      tooLarge
        ? "Foto o campo demasiado grande."
        : "Formulario inválido. Revisa los campos y adjunta solo una foto.",
    );
  }
  if (err.type === "entity.too.large")
    return fail(res, 413, "Solicitud demasiado grande.");
  if (err.status === 415) return fail(res, 415, "Codificación no admitida.");
  if (err.status === 400 || err instanceof URIError)
    return fail(res, 400, "Solicitud inválida.");
  const code = String(err.code || err.name || "ERROR");
  console.error(
    "API",
    res.locals.requestId,
    /^[a-z0-9_]{1,40}$/i.test(code) ? code : "ERROR",
  );
  const temporary =
    err.dependency ||
    /^(08|53|57|58|55P03|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)/.test(code) ||
    code === "TimeoutError";
  if (temporary) res.set("Retry-After", "10");
  return fail(
    res,
    temporary ? 503 : 500,
    temporary
      ? "Servicio temporalmente no disponible."
      : "No se pudo procesar la solicitud.",
  );
}
