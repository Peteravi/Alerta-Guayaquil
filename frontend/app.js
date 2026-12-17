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
  truncated = false,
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
function choose(p) {
  if (!bounds.contains(p)) {
    selected = null;
    pin?.remove();
    $("hint").textContent = "Punto fuera de la zona habilitada";
    return false;
  }
  selected = p;
  pin?.remove();
  pin = L.marker(p).addTo(map);
  $("hint").textContent = "Punto elegido · Pulsa Crear reporte";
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
  $("coords").textContent =
    selected.lat.toFixed(5) + ", " + selected.lng.toFixed(5);
  $("message").textContent = "";
  $("dialog").showModal();
}
$("report").onclick = openForm;
$("cancel").onclick = () => $("dialog").close();
$("gps").onclick = () => {
  const fail = () =>
    ($("hint").textContent =
      "GPS no disponible. Selecciona un punto en el mapa.");
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition(
    (p) => {
      const loc = L.latLng(p.coords.latitude, p.coords.longitude);
      if (choose(loc)) map.setView(loc, 16);
    },
    fail,
    { timeout: 10000, enableHighAccuracy: true },
  );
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
function deviceId() {
  if (feedbackDevice) return feedbackDevice;
  const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  try {
    const saved = localStorage.getItem("alertDevice");
    if (valid.test(saved)) return (feedbackDevice = saved);
  } catch {}
  feedbackDevice = crypto.randomUUID();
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
  $("total").textContent = visible.length + (truncated ? "+" : "");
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
    if (i >= 30) return;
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
    if (n !== request) return;
    if ($("hint").textContent.startsWith("Sin conexión"))
      $("hint").textContent = selected
        ? "Punto elegido · Pulsa Crear reporte"
        : "Toca el mapa para elegir un punto";
    if (res.headers.get("X-Map-Delta") === "1") {
      const byId = new Map(reports.map((r) => [r.id, r]));
      for (const id of rows.remove) byId.delete(id);
      for (const r of rows.upsert) byId.set(r.id, r);
      reports = [...byId.values()].sort(
        (a, b) =>
          b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
      );
    } else reports = rows;
    mapVersion = res.headers.get("X-Map-Version") || "";
    truncated = res.headers.get("X-Truncated") === "true";
    render();
    if (res.headers.get("X-Map-Stale") === "1") {
      $("status").className = "";
      $("status").textContent =
        "Últimos datos disponibles · Actualización pendiente";
      $("hint").textContent =
        "Sin conexión actualizada · Los datos pueden tener hasta 30 s de retraso";
      return;
    }
    if (targetReport) {
      const m = markers.get(targetReport);
      targetReport = null;
      if (m) layer.zoomToShowLayer(m, () => m.openPopup());
      else
        $("hint").textContent = "El reporte ya no está disponible en el mapa.";
    }
    $("status").className = "online";
    $("status").textContent =
      (truncated ? "Últimos 1.000" : "Actualizado") +
      " · " +
      new Date().toLocaleTimeString("es-EC");
  } catch {
    if (n !== request) return;
    $("status").className = "";
    $("status").textContent =
      "Sin conexión · Datos posiblemente desactualizados";
    render();
    if (!reports.length)
      $("feed").textContent = "No se pudieron cargar los reportes.";
    $("hint").textContent = "Sin conexión · El mapa puede estar desactualizado";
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
    : "Evita rostros, matrículas y domicilios. El reporte será público.";
};
$("dialog").oncancel = (e) => {
  if (busy) e.preventDefault();
};
$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (busy || !selected) return;
  const data = new FormData(e.target);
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
    $("hint").textContent = saved.reminder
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
