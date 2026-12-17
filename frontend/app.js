const $ = (id) => document.getElementById(id),
  api = window.API_URL.replace(/\/$/, "");
const states = {
  red: ["#d43349", "Inundación grave", "exclamation-triangle-fill"],
  yellow: ["#b67800", "Agua en la calle", "water"],
  green: ["#09835d", "Calle libre", "check-circle-fill"],
  blue: ["#2860ce", "Necesito ayuda", "life-preserver"],
  purple: ["#8642bf", "Puedo ayudar", "heart-fill"],
};
const bounds = L.latLngBounds([-2.4, -80.15], [-1.95, -79.8]);
const map = L.map("map", {
  maxBounds: bounds.pad(0.1),
  minZoom: 11,
  zoomControl: false,
}).setView([-2.17, -79.92], 13);
L.control.zoom({ position: "bottomright" }).addTo(map);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const layer = L.markerClusterGroup({
  maxClusterRadius: 44,
  showCoverageOnHover: false,
  iconCreateFunction: (c) =>
    L.divIcon({
      className: "cluster",
      html: String(c.getChildCount()),
      iconSize: [42, 42],
    }),
}).addTo(map);
const markers = new Map(),
  active = new Set(Object.keys(states)),
  filters = {};
let reports = [],
  pin,
  selected,
  busy = false,
  visibleLimit = 30,
  request = 0;
function theme(t) {
  document.body.dataset.bsTheme = t;
  $("theme").firstChild.className =
    "bi bi-" + (t === "dark" ? "sun" : "moon-stars");
}
try {
  theme(localStorage.theme || "light");
} catch {}
$("theme").onclick = () => {
  theme(document.body.dataset.bsTheme === "dark" ? "light" : "dark");
  try {
    localStorage.theme = document.body.dataset.bsTheme;
  } catch {}
};
function showList(open) {
  document.body.classList.toggle("list", open);
  $("toggle").innerHTML = open
    ? '<i class="bi bi-map"></i> Mapa'
    : '<i class="bi bi-list-ul"></i> Reportes';
}
$("toggle").onclick = () => showList(!document.body.classList.contains("list"));
function node(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function row(k) {
  const [color, name, icon] = states[k],
    btn = node("button", "", "rowbtn");
  btn.style.setProperty("--c", color);
  btn.append(node("i", "", "bi bi-" + icon), node("span", name));
  return btn;
}
for (const k of active) {
  const btn = row(k);
  btn.append(node("b", "0"));
  filters[k] = btn;
  btn.onclick = () => {
    if (!active.delete(k)) active.add(k);
    render();
  };
  $("filters").append(btn);
  $("kind").add(new Option(states[k][1], k));
}
$("all").onclick = () => {
  Object.keys(states).forEach((k) => active.add(k));
  render();
};
function choose(p, fromGps = false) {
  if (!fromGps) {
    stopGps();
    $("gpsMessage").textContent = "";
  }
  if (!bounds.contains(p)) {
    selected = null;
    pin?.remove();
    $("hint").textContent = "Punto fuera de la zona habilitada";
    return false;
  }
  if (fromGps && selected && pin) pin.setLatLng(p);
  else if (fromGps)
    pin = L.circleMarker(p, {
      radius: 8,
      color: "white",
      weight: 3,
      fillColor: "#175bc0",
      fillOpacity: 1,
      interactive: false,
    }).addTo(map);
  else {
    pin?.remove();
    pin = L.marker(p).addTo(map);
  }
  selected = p;
  if (!fromGps) $("hint").textContent = "Punto elegido · Pulsa Crear reporte";
  return true;
}
map.on("click", (e) => choose(e.latlng));
map.on("contextmenu", (e) => {
  if (choose(e.latlng)) openForm();
});
function openForm() {
  showList(false);
  if (!selected) {
    $("hint").textContent = "Primero toca el mapa o usa el botón de ubicación";
    return;
  }
  if (gpsSession && gpsSession.accuracy > 100) {
    $("gpsMessage").textContent =
      "Precisión baja. Toca el lugar exacto en el mapa antes de reportar.";
    return;
  }
  stopGps();
  $("coords").textContent =
    selected.lat.toFixed(5) + ", " + selected.lng.toFixed(5);
  $("message").textContent = "";
  delete $("form").dataset.submission;
  $("dialog").showModal();
}
$("report").onclick = openForm;
$("cancel").onclick = () => $("dialog").close();
let gpsSession = null;
function stopGps() {
  const session = gpsSession;
  if (!session) return;
  gpsSession = null;
  navigator.geolocation.clearWatch(session.id);
  session.circle?.remove();
  $("gpsMessage").textContent = "";
  $("recenter").hidden = true;
  $("gps").setAttribute("aria-pressed", "false");
  $("gps").title = "Mi ubicación";
  $("gps").setAttribute("aria-label", "Mi ubicación");
  if (session.accuracy > 100) {
    selected = null;
    pin?.remove();
  }
  $("hint").textContent = selected
    ? "Punto fijo · Pulsa Crear reporte"
    : "Toca el mapa para elegir un punto";
}
window.addEventListener("pagehide", stopGps);
map.on("dragstart", () => {
  if (gpsSession) gpsSession.follow = false;
});
$("recenter").onclick = () => {
  if (!gpsSession || !selected) return;
  gpsSession.follow = true;
  map.setView(selected, 16);
};
$("gps").onclick = () => {
  if (gpsSession) return stopGps();
  if (
    !confirm(
      "¿Permites usar tu ubicación para centrar el mapa y elegir un punto? El proveedor del mapa verá la zona consultada. Pulsa de nuevo el botón para detener el GPS. También puedes tocar el mapa sin activar el GPS.",
    )
  )
    return;
  const status = $("gpsMessage");
  if (!window.isSecureContext) {
    status.textContent = "Abre la página por HTTPS para usar tu ubicación.";
    return;
  }
  const geo = navigator.geolocation;
  if (!geo?.watchPosition) {
    status.textContent =
      "Este navegador no ofrece ubicación. Prueba con otro navegador.";
    return;
  }
  selected = null;
  pin?.remove();
  $("hint").textContent = "";
  status.textContent = "Buscando tu ubicación…";
  $("gps").setAttribute("aria-pressed", "true");
  $("gps").title = "Detener seguimiento";
  $("gps").setAttribute("aria-label", "Detener seguimiento");
  const session = (gpsSession = { follow: true });
  function update({ coords }, approximate = false) {
    if (gpsSession !== session || (approximate && selected)) return;
    const loc = L.latLng(coords.latitude, coords.longitude);
    const first = !selected;
    if (!bounds.contains(loc)) {
      clearPosition();
      status.textContent = "Tu ubicación está fuera de la zona habilitada.";
      return;
    }
    choose(loc, true);
    session.accuracy = coords.accuracy;
    if (!session.circle)
      session.circle = L.circle(loc, {
        color: "#175bc0",
        fillOpacity: 0.12,
        weight: 1,
        interactive: false,
      })
        .addTo(map)
        .bringToBack();
    session.circle.setLatLng(loc).setRadius(coords.accuracy);
    $("recenter").hidden = false;
    if (session.follow) first ? map.setView(loc, 16) : map.panTo(loc);
    status.textContent =
      (approximate ? "Ubicación aproximada" : "Ubicación en vivo") +
      " · ±" +
      Math.ceil(coords.accuracy) +
      " m" +
      (coords.accuracy > 100 ? " · Toca el punto exacto para reportar" : "");
  }
  function clearPosition() {
    selected = null;
    pin?.remove();
    session.circle?.remove();
    session.circle = null;
    $("recenter").hidden = true;
  }
  function failed({ code }) {
    if (gpsSession !== session) return;
    clearPosition();
    if (code === 1) {
      stopGps();
      status.textContent =
        "Permite la ubicación en el navegador y el dispositivo. Luego pulsa Mi ubicación.";
      return;
    }
    status.textContent =
      code === 3
        ? "La ubicación tarda en llegar. Seguimos buscando…"
        : "Activa la ubicación del dispositivo. Seguimos buscando…";
    if (!session.pending && geo.getCurrentPosition) {
      session.pending = true;
      geo.getCurrentPosition(
        (p) => {
          session.pending = false;
          update(p, true);
        },
        () => {
          session.pending = false;
        },
        { enableHighAccuracy: false, maximumAge: 0, timeout: 12000 },
      );
    }
  }
  session.id = geo.watchPosition(update, failed, {
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 20000,
  });
};
const review = { red: 60, yellow: 30, green: 15, blue: 15, purple: 30 },
  duration = { red: 180, yellow: 120, green: 45, blue: 60, purple: 120 };
function elapsed(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  return m < 1
    ? "menos de 1 min"
    : m < 60
      ? m + " min"
      : Math.floor(m / 60) + " h " + (m % 60) + " min";
}
function phase(r) {
  if (r.confirmations && r.clear_votes) return "En revisión";
  if (r.clear_votes) return "Posible despeje";
  if (r.confirmations >= 3) return "Corroborado por la comunidad";
  return Date.now() - Date.parse(r.last_confirmation || r.created_at) >=
    review[r.kind] * 60000
    ? "Por confirmar"
    : "Activo";
}
function updateTime(box, r) {
  const now = Date.now();
  box.textContent =
    phase(r) +
    " · Hace " +
    elapsed(now - Date.parse(r.created_at)) +
    "\nQuedan " +
    elapsed(Date.parse(r.expires_at) - now) +
    (r.extended ? " · Prorrogado" : "") +
    "\n" +
    r.confirmations +
    " confirmaciones en 30 min" +
    (r.clear_votes ? " · " + r.clear_votes + " avisos de despeje" : "") +
    (r.last_confirmation
      ? "\nÚltima confirmación hace " +
        elapsed(now - Date.parse(r.last_confirmation))
      : "") +
    "\nSin verificación oficial";
}
function ownNotices() {
  try {
    const stored = JSON.parse(localStorage.getItem("myNotices") || "{}");
    const active = Object.fromEntries(
      Object.entries(stored).filter(
        ([, v]) => Date.parse(v.until) > Date.now(),
      ),
    );
    localStorage.setItem("myNotices", JSON.stringify(active));
    return active;
  } catch {
    return {};
  }
}
let feedbackDevice;
function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
function deviceId() {
  if (feedbackDevice) return feedbackDevice;
  const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  try {
    const saved = localStorage.getItem("alertDevice");
    if (valid.test(saved)) return (feedbackDevice = saved);
  } catch {}
  feedbackDevice = newId();
  try {
    localStorage.setItem("alertDevice", feedbackDevice);
  } catch {}
  return feedbackDevice;
}
function popup(r) {
  const box = node("div", ""),
    status = node("div", "");
  box.append(
    node("strong", states[r.kind][1]),
    node("div", new Date(r.created_at).toLocaleString("es-EC")),
    node("p", r.description),
    node(
      "div",
      r.confirmations + " confirmaciones · Sin verificación oficial",
      "count",
    ),
  );
  updateTime(box.querySelector(".count"), r);
  if (["blue", "purple"].includes(r.kind))
    box.append(node("div", "Ubicación aproximada"));
  if (r.has_photo) {
    const img = node("img", "");
    img.alt = "Foto del reporte";
    img.src = api + "/api/reports/" + r.id + "/photo";
    box.append(img);
  }
  for (const [action, title] of [
    [
      "confirm",
      ["red", "yellow"].includes(r.kind) ? "Sigue inundado" : "Confirmar",
    ],
    ...(["red", "yellow"].includes(r.kind) && Number.isInteger(r.clear_votes)
      ? [["clear", "Ya está libre"]]
      : []),
    ["flag", "Denunciar"],
  ]) {
    const btn = node(
      "button",
      title,
      "btn btn-sm btn-outline-" + (action === "flag" ? "danger" : "success"),
    );
    btn.onclick = async () => {
      try {
        btn.disabled = true;
        const device = deviceId();
        const res = await fetch(api + "/api/reports/" + r.id + "/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, device }),
          signal: AbortSignal.timeout(10000),
        });
        const result = await res.json();
        if (!res.ok) {
          status.textContent =
            result.error || "No se pudo actualizar este reporte.";
          if (res.status === 404) refresh();
          return;
        }
        if (result.resolved) {
          reports = reports.filter((x) => x.id !== r.id);
          render();
          $("hint").textContent =
            "Retirado tras tres avisos de despeje. Verifica la vía.";
          return;
        }
        Object.assign(r, {
          confirmations: result.confirmations ?? r.confirmations,
          clear_votes: result.clear_votes ?? r.clear_votes,
          last_confirmation: result.last_confirmation ?? r.last_confirmation,
          extended: result.extended ?? r.extended,
        });
        updateTime(box.querySelector(".count"), r);
        status.textContent =
          action === "clear"
            ? "Aviso de despeje registrado"
            : action === "flag"
              ? "Denuncia registrada"
              : "Confirmación registrada";
        setTimeout(refresh, 850);
      } catch {
        status.textContent = "No se pudo registrar. Intenta de nuevo.";
      } finally {
        btn.disabled = false;
      }
    };
    box.append(btn);
  }
  const own = ownNotices()[r.id];
  if (own && ["blue", "purple"].includes(r.kind)) {
    const close = node(
      "button",
      r.kind === "blue" ? "Ya recibí ayuda" : "Retirar mi oferta",
      "btn btn-sm btn-primary",
    );
    close.onclick = async () => {
      close.disabled = true;
      try {
        const res = await fetch(api + "/api/reports/" + r.id + "/close", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: own.token }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw Error();
        reports = reports.filter((x) => x.id !== r.id);
        render();
        $("hint").textContent = "Tu aviso de ayuda se retiró del mapa.";
        const notices = ownNotices();
        delete notices[r.id];
        localStorage.setItem("myNotices", JSON.stringify(notices));
      } catch {
        status.textContent =
          "No se pudo comprobar el cierre. Actualiza el mapa.";
      } finally {
        close.disabled = false;
      }
    };
    box.append(close);
  }
  box.append(status);
  return box;
}
function nameForMarker(r, state) {
  return states[r.kind][1] + " · " + state;
}
function render() {
  reports = reports.filter(
    (r) => states[r.kind] && Date.parse(r.expires_at) > Date.now(),
  );
  for (const [k, btn] of Object.entries(filters)) {
    btn.setAttribute("aria-pressed", active.has(k));
    btn.lastChild.textContent = reports.filter((r) => r.kind === k).length;
  }
  const visible = reports.filter((r) => active.has(r.kind)),
    ids = new Set(visible.map((r) => r.id));
  for (const [id, m] of markers)
    if (!ids.has(id)) {
      layer.removeLayer(m);
      markers.delete(id);
    }
  $("feed").replaceChildren();
  $("total").textContent = String(visible.length);
  visible.forEach((r, i) => {
    const current = markers.get(r.id);
    if (current?.isPopupOpen()) {
      const label = current.getPopup().getElement()?.querySelector(".count");
      if (label) updateTime(label, r);
    }
    if (!markers.has(r.id)) {
      const [color, name, icon] = states[r.kind];
      const marker = L.marker([r.latitude, r.longitude], {
        title: name,
        icon: L.divIcon({
          className: "",
          html:
            '<i class="pin bi bi-' + icon + '" style="--c:' + color + '"></i>',
          iconSize: [38, 38],
          popupAnchor: [0, -18],
        }),
      });
      marker.bindPopup(() => popup(reports.find((x) => x.id === r.id) || r), {
        minWidth: 210,
      });
      markers.set(r.id, marker);
      layer.addLayer(marker);
    }
    const state = phase(r);
    markers.get(r.id).setOpacity(state === "Por confirmar" ? 0.58 : 1);
    const el = markers.get(r.id).getElement();
    if (el) {
      el.title = nameForMarker(r, state);
      el.classList.toggle(
        "corroborated",
        r.confirmations >= 3 && !r.clear_votes,
      );
      el.classList.toggle("disputed", !!r.clear_votes);
    }
    if (i >= visibleLimit) return;
    const item = row(r.kind);
    item.lastChild.append(
      node(
        "em",
        state +
          " · Hace " +
          elapsed(Date.now() - Date.parse(r.created_at)) +
          " · " +
          (r.description || r.confirmations + " confirmaciones"),
      ),
    );
    item.onclick = () => {
      showList(false);
      const m = markers.get(r.id);
      if (m) layer.zoomToShowLayer(m, () => m.openPopup());
    };
    $("feed").append(item);
  });
  if (visible.length > visibleLimit) {
    const more = node("button", "Mostrar más reportes", "btn");
    more.onclick = () => {
      visibleLimit += 30;
      render();
    };
    $("feed").append(more);
  }
  if (!visible.length)
    $("feed").textContent = reports.length
      ? "Sin coincidencias con estos filtros."
      : "Sin reportes para mostrar.";
}
let targetReport = new URLSearchParams(location.search).get("reporte");
let mapVersion = "";
async function refresh() {
  const n = ++request;
  try {
    const res = await fetch(
      api +
        "/api/reports" +
        (mapVersion ? "?since=" + encodeURIComponent(mapVersion) : ""),
      {
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!res.ok) throw Error();
    const rows = await res.json();
    if (n !== request || !navigator.onLine) return;
    let nextReports;
    if (res.headers.get("X-Map-Delta") === "1") {
      const byId = new Map(reports.map((r) => [r.id, r]));
      for (const id of rows.remove) byId.delete(id);
      for (const r of rows.upsert) byId.set(r.id, r);
      nextReports = [...byId.values()].sort(
        (a, b) =>
          b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
      );
    } else nextReports = rows;
    let more = res.headers.get("X-Truncated") === "true";
    const paginated = more;
    while (more) {
      const cursor = nextReports.at(-1)?.id;
      if (!cursor) throw Error();
      const page = await fetch(
        api + "/api/reports?before=" + encodeURIComponent(cursor),
        { signal: AbortSignal.timeout(10000) },
      );
      if (!page.ok) throw Error();
      const extra = await page.json();
      if (n !== request) return;
      if (!navigator.onLine) return;
      if (!extra.length) break;
      if (extra.at(-1).id === cursor) throw Error();
      nextReports.push(...extra);
      more = page.headers.get("X-Truncated") === "true";
    }
    reports = nextReports;
    mapVersion = paginated ? "" : res.headers.get("X-Map-Version") || "";
    render();
    if (res.headers.get("X-Map-Stale") === "1") {
      $("status").className = "";
      $("status").textContent =
        "Últimos datos disponibles · Actualización pendiente";
      $("networkMessage").textContent =
        "Sin conexión actualizada · Los datos pueden tener hasta 30 s de retraso";
      return;
    }
    $("networkMessage").textContent = "";
    if (targetReport) {
      const m = markers.get(targetReport);
      targetReport = null;
      if (m) layer.zoomToShowLayer(m, () => m.openPopup());
      else
        $("hint").textContent = "El reporte ya no está disponible en el mapa.";
    }
    $("status").className = "online";
    $("status").textContent =
      "Actualizado · " + new Date().toLocaleTimeString("es-EC");
  } catch {
    if (n !== request) return;
    $("status").className = "";
    $("status").textContent =
      "Sin conexión · Datos posiblemente desactualizados";
    render();
    if (!reports.length)
      $("feed").textContent = "No se pudieron cargar los reportes.";
    $("networkMessage").textContent =
      "Sin conexión · El mapa puede estar desactualizado";
  }
}
$("kind").onchange = () => {
  const help = ["blue", "purple"].includes($("kind").value);
  const k = $("kind").value;
  $("lifetime").textContent = k
    ? "Vigencia: " +
      duration[k] +
      " min · Revisión a los " +
      review[k] +
      " min." +
      (k === "blue"
        ? " Si vence, no significa que se haya recibido ayuda."
        : "")
    : "";
  $("upload").hidden = help;
  $("photo").disabled = help;
  $("privacy").textContent = help
    ? "Se publicará una ubicación aproximada, sin foto. Evita datos personales. Esta app no despacha ayuda. Emergencias: 911."
    : "El punto exacto y el contenido serán públicos. Omite nombres y teléfonos. Oculta rostros, placas, documentos y domicilios antes de subir una foto. No incluyas menores.";
};
$("dialog").oncancel = (e) => {
  if (busy) e.preventDefault();
};
let publicationTimer;
$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (busy || !selected) return;
  const data = new FormData(e.target);
  if (["blue", "purple"].includes(data.get("kind"))) {
    e.target.dataset.submission ||= newId();
    data.set("submission", e.target.dataset.submission);
  }
  if (data.get("photo")?.size > 5242880)
    return ($("message").textContent = "La foto supera los 5 MB");
  if (!data.get("photo")?.size) data.delete("photo");
  if ($("reminder").checked && window.reminderAuth?.())
    data.set("reminder", window.reminderAuth());
  data.set("latitude", selected.lat);
  data.set("longitude", selected.lng);
  const btn = e.target.querySelector("[type=submit]");
  busy = btn.disabled = $("cancel").disabled = true;
  $("message").textContent = "Enviando…";
  try {
    const res = await fetch(api + "/api/reports", {
      method: "POST",
      ...(data.has("photo")
        ? { body: data }
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(Object.fromEntries(data)),
          }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      $("message").textContent =
        res.status === 429
          ? "Demasiados intentos. Espera unos minutos."
          : (await res.json()).error;
      return;
    }
    const saved = await res.json();
    if (saved.closeToken) {
      try {
        const notices = ownNotices();
        notices[saved.id] = {
          token: saved.closeToken,
          until: saved.expires_at,
        };
        localStorage.setItem("myNotices", JSON.stringify(notices));
      } catch {}
    }
    active.add(data.get("kind"));
    e.target.reset();
    $("kind").onchange();
    $("dialog").close();
    pin.remove();
    selected = null;
    $("hint").textContent = "";
    clearTimeout(publicationTimer);
    publicationTimer = setTimeout(() => {
      $("published").textContent = "";
    }, 7000);
    $("published").textContent = saved.reminder
      ? "Publicado · Recordatorio programado"
      : data.has("reminder")
        ? "Publicado sin recordatorio. Revisa la campana."
        : "Reporte publicado";
    await refresh();
  } catch {
    $("message").textContent =
      "No se pudo comprobar el envío. Revisa el mapa antes de reenviar.";
  } finally {
    busy = btn.disabled = $("cancel").disabled = false;
  }
};

ownNotices();
refresh();
setInterval(() => {
  if (!document.hidden) render();
}, 30000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
