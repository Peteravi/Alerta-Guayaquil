import { WebSocketServer } from "ws";
import webpush from "web-push";
import { fields, throttle, allowedOrigin, fail } from "./security.js";
import proxyaddr from "proxy-addr";
import { createECDH, ECDH } from "node:crypto";

function validSubscription({ endpoint, keys } = {}) {
  try {
    const u = new URL(endpoint);
    if (
      !fields(keys, ["p256dh", "auth"]) ||
      typeof keys.auth !== "string" ||
      typeof keys.p256dh !== "string" ||
      u.hash ||
      u.pathname === "/" ||
      typeof endpoint !== "string" ||
      u.href !== endpoint ||
      u.protocol !== "https:" ||
      u.port ||
      u.username ||
      u.password ||
      endpoint.length > 2048 ||
      !u.pathname.startsWith("/")
    )
      return false;
    if (
      !/^(fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/.test(
        u.hostname,
      )
    )
      return false;
    if (!/^[\w-]{22}$/.test(keys.auth) || !/^[\w-]{87}$/.test(keys.p256dh))
      return false;
    ECDH.convertKey(Buffer.from(keys.p256dh, "base64url"), "prime256v1");
    return true;
  } catch {
    return false;
  }
}

export function installLive(server, app, pool, origins) {
  const counts = new Map();
  const address = (req) => proxyaddr(req, app.get("trust proxy fn"));
  const sockets = new WebSocketServer({
    server,
    path: "/live",
    maxPayload: 1024,
    perMessageDeflate: false,
    verifyClient: ({ origin, req }) => {
      return (
        allowedOrigin(origin, req, origins) &&
        sockets.clients.size < 1000 &&
        (counts.get(address(req)) || 0) < 30
      );
    },
  });
  sockets.on("error", (error) =>
    console.error("Error de WebSocket.", error.code || error.name),
  );
  sockets.on("connection", (ws, req) => {
    const ip = address(req);
    counts.set(ip, (counts.get(ip) || 0) + 1);
    ws.once("close", () => {
      const left = counts.get(ip) - 1;
      if (left) counts.set(ip, left);
      else counts.delete(ip);
    });
    ws.alive = true;
    ws.on("error", () => ws.terminate());
    ws.on("pong", () => (ws.alive = true));
    ws.on("message", () => ws.close(1008));
  });
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 30000);
  heartbeat.unref();
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = process.env;
  let enabled = false;
  if (publicKey || privateKey || subject) {
    try {
      const pair = createECDH("prime256v1");
      pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
      if (
        pair.getPublicKey().toString("base64url") !== publicKey ||
        !["https:", "mailto:"].includes(URL.parse(subject)?.protocol)
      )
        throw Error();
      webpush.setVapidDetails(subject, publicKey, privateKey);
      enabled = true;
    } catch {
      console.error(
        "Configuración VAPID inválida. Se desactivaron los avisos push.",
      );
    }
  }
  app.get("/api/push/key", (req, res) =>
    res.json({ publicKey: enabled ? publicKey : null }),
  );
  app.post("/api/push", throttle(20), async (req, res) => {
    if (!enabled) return fail(res, 503, "Notificaciones no configuradas.");
    const { endpoint, keys, remove } = req.body || {};
    if (
      !fields(req.body, ["keys", "endpoint", "expirationTime", "remove"]) ||
      (remove !== undefined && typeof remove !== "boolean") ||
      !validSubscription({ endpoint, keys })
    )
      return fail(res, 400, "Suscripción inválida.");
    if (remove)
      await pool.query(
        "DELETE FROM public.push_subscriptions WHERE endpoint=$1 AND auth=$2",
        [endpoint, keys.auth],
      );
    else
      await pool.query(
        "INSERT INTO public.push_subscriptions(endpoint,auth,p256dh) VALUES($1,$2,$3) ON CONFLICT(endpoint) DO NOTHING",
        [endpoint, keys.auth, keys.p256dh],
      );
    res.sendStatus(204);
  });
  async function notify(id) {
    const payload = JSON.stringify({ id });
    let last = 0;
    while (true) {
      const { rows } = await pool.query(
        "SELECT id,endpoint,auth,p256dh FROM public.push_subscriptions WHERE id>$1 ORDER BY id LIMIT 10",
        [last],
      );
      if (!rows.length) break;
      await Promise.all(
        rows.map(async ({ endpoint, auth, p256dh }) => {
          if (!validSubscription({ endpoint, keys: { auth, p256dh } })) return;
          try {
            await webpush.sendNotification(
              { endpoint, keys: { auth, p256dh } },
              payload,
              { TTL: 600, timeout: 8000 },
            );
          } catch (e) {
            if ([404, 410].includes(e.statusCode))
              await pool.query(
                "DELETE FROM public.push_subscriptions WHERE endpoint=$1 AND auth=$2",
                [endpoint, auth],
              );
            else console.warn("Push", e.statusCode || e.code);
          }
        }),
      );
      last = rows.at(-1).id;
    }
  }
  let broadcast,
    sending = false,
    pending,
    closed = false;
  async function deliver(id) {
    if (sending) {
      pending = id;
      return;
    }
    sending = true;
    try {
      await notify(id);
    } catch (e) {
      console.error("Push", e.code);
    } finally {
      sending = false;
      if (pending && !closed) {
        const newest = pending;
        pending = null;
        void deliver(newest);
      }
    }
  }
  function flush() {
    broadcast = null;
    for (const ws of sockets.clients)
      if (ws.readyState === 1 && ws.bufferedAmount === 0) ws.send("refresh");
  }
  return {
    async reminders() {
      if (!enabled || closed) return;
      const { rows } =
        await pool.query(`WITH due AS (SELECT id,reminder_id FROM public.reports WHERE reminder_id IS NOT NULL AND remind_at<=now() AND expires_at>now() AND outcome IS NULL ORDER BY remind_at LIMIT 50 FOR UPDATE SKIP LOCKED),
 claimed AS (UPDATE public.reports r SET reminder_id=NULL FROM due WHERE r.id=due.id RETURNING r.id,due.reminder_id)
 SELECT c.id,s.endpoint,s.auth,s.p256dh FROM claimed c JOIN public.push_subscriptions s ON c.reminder_id=s.id`);
      for (let i = 0; i < rows.length; i += 5)
        await Promise.all(
          rows.slice(i, i + 5).map(async ({ id, endpoint, auth, p256dh }) => {
            const sub = { endpoint, keys: { auth, p256dh } };
            if (!validSubscription(sub)) return;
            try {
              await webpush.sendNotification(
                sub,
                JSON.stringify({ id, reminder: true }),
                { TTL: 300, timeout: 8000 },
              );
            } catch (e) {
              console.warn("Recordatorio", e.statusCode || e.code);
            }
          }),
        );
    },
    get count() {
      return sockets.clients.size;
    },
    changed(kind, id) {
      if (closed) return;
      if (!broadcast) broadcast = setTimeout(flush, 800);
      if (enabled && kind === "red") void deliver(id);
    },
    close() {
      closed = true;
      clearTimeout(broadcast);
      clearInterval(heartbeat);
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
    },
  };
}
