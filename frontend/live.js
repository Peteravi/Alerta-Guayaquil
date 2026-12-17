(() => {
  const badge = node("span", "Conectando", "live-state");
  $("status").after(badge);
  let connected = false,
    retry = 1000,
    timer,
    last = Date.now();
  function sync() {
    if (document.hidden || timer) return;
    timer = setTimeout(
      async () => {
        last = Date.now();
        await refresh();
        timer = null;
        if (pending) {
          pending = false;
          sync();
        }
      },
      Math.max(800, 2200 - (Date.now() - last)) + Math.random() * 650,
    );
  }
  let pending = false;
  let socket, reconnectTimer;
  function connect() {
    if (
      !("WebSocket" in window) ||
      !navigator.onLine ||
      (socket && socket.readyState < 2)
    )
      return;
    clearTimeout(reconnectTimer);
    const u = new URL(api + "/live", location.href);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    const ws = (socket = new WebSocket(u));
    ws.onopen = () => {
      if (socket !== ws) return;
      connected = true;
      retry = 1000;
      badge.textContent = "En vivo";
      badge.classList.add("active");
      if (Date.now() - last > 2000) sync();
    };
    ws.onmessage = (e) => {
      if (e.data === "refresh") {
        if (timer) pending = true;
        else sync();
      }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      connected = false;
      badge.classList.remove("active");
      badge.textContent = "Reconectando";
      reconnectTimer = setTimeout(connect, retry + Math.random() * 500);
      retry = Math.min(30000, retry * 2);
    };
  }
  window.addEventListener("offline", () => {
    clearTimeout(reconnectTimer);
    connected = false;
    badge.classList.remove("active");
    badge.textContent = "Sin conexión";
    socket?.close();
    socket = null;
    $("networkMessage").textContent =
      "Sin conexión · El mapa puede estar desactualizado";
    $("status").className = "";
    $("status").textContent = "Sin conexión";
  });
  window.addEventListener("online", () => {
    retry = 1000;
    connect();
    refresh();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      connect();
      refresh();
    }
  });
  if ("WebSocket" in window) connect();
  else badge.textContent = "Modo periódico";
  setInterval(() => {
    if (Date.now() - last >= (connected ? 60000 : 20000)) sync();
  }, 5000);
  const bell = $("bell"),
    button = $("subscribe"),
    status = $("pushStatus");
  let reg, key, sub;
  window.reminderAuth = () => sub?.toJSON().keys?.auth;
  function state() {
    $("reminderOption").hidden = !sub;
    if (!sub) $("reminder").checked = false;
    bell.firstChild.className = sub ? "bi bi-bell-fill" : "bi bi-bell";
    bell.classList.toggle("enabled", !!sub);
    button.textContent = sub
      ? "Desactivar notificaciones"
      : "Activar notificaciones";
    button.disabled = !reg || (!sub && !key);
  }
  async function init() {
    if (
      !window.isSecureContext ||
      !("PushManager" in window) ||
      !("serviceWorker" in navigator) ||
      !("Notification" in window)
    ) {
      status.textContent =
        "Usa un navegador compatible en HTTPS o localhost. En iPhone abre la aplicación desde la pantalla de inicio.";
      return;
    }
    try {
      await navigator.serviceWorker.register("./sw.js");
      reg = await navigator.serviceWorker.ready;
      sub = await reg.pushManager.getSubscription();
      const res = await fetch(api + "/api/push/key", {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw Error();
      key = (await res.json()).publicKey;
      status.textContent = key
        ? sub
          ? "Activadas en este dispositivo."
          : "Puedes desactivarlas cuando quieras."
        : "Falta configurar las claves de notificaciones en el servidor.";
    } catch {
      status.textContent = "No se pudo conectar con el servicio de avisos.";
    } finally {
      state();
    }
  }
  bell.onclick = () => {
    $("alerts").showModal();
    if (!key) init();
  };
  async function save(subscription, remove) {
    const res = await fetch(api + "/api/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...subscription.toJSON(), remove }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw Error();
  }
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = "Procesando…";
    try {
      if (sub) {
        const previous = sub;
        await previous.unsubscribe();
        sub = null;
        await save(previous, true);
        status.textContent = "Notificaciones desactivadas.";
      } else {
        if ((await Notification.requestPermission()) !== "granted") {
          status.textContent =
            "Permiso no concedido. Puedes cambiarlo en los ajustes del sitio.";
          return;
        }
        const bytes = Uint8Array.from(
          atob(key.replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        );
        const created = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: bytes,
        });
        try {
          await save(created, false);
        } catch (e) {
          await created.unsubscribe();
          throw e;
        }
        sub = created;
        status.textContent = "Notificaciones activadas en este dispositivo.";
      }
    } catch {
      status.textContent =
        "No se pudo completar la operación. Revisa los permisos y la conexión.";
    } finally {
      state();
    }
  };
  init();
})();
