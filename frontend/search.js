(() => {
  const input = $("search"),
    results = $("results"),
    hint = $("hint");
  const types = [
    "Tramo de calle",
    "Dirección registrada",
    "Sector",
    "Intersección",
    "Lugar en línea",
    "Coordenadas",
  ];
  let timer,
    worker,
    version = 0,
    online,
    lastOnline = 0;
  $("mapSearch").onclick = () => {
    showList(true);
    $("panel").scrollTop = 0;
    input.focus();
    input.select();
  };
  function clear() {
    clearTimeout(timer);
    online?.abort();
    version++;
    results.replaceChildren();
    results.scrollTop = 0;
  }
  function chooseResult(r) {
    clear();
    showList(false);
    const point = L.latLng(r.lat, r.lng);
    if (!choose(point)) return;
    input.value = r.title.slice(0, 120);
    map.setView(point, [17, 19, 15, 18, 17, 18][r.kind]);
    hint.textContent =
      r.kind === 0
        ? "Tramo aproximado · Toca el punto exacto antes de reportar"
        : r.title + " · Comprueba el punto";
  }
  function button(r) {
    const b = node("button", "");
    b.type = "button";
    const icon = node(
      "i",
      "",
      "bi bi-" +
        [
          "signpost-2",
          "house-door",
          "geo-alt",
          "sign-intersection",
          "globe",
          "crosshair",
        ][r.kind],
    );
    const box = node("span", "");
    box.append(
      node("strong", r.title),
      node(
        "span",
        types[r.kind] +
          (r.alias ? " · También " + r.alias : "") +
          (r.zone ? " · Cerca de " + r.zone : ""),
      ),
    );
    b.append(icon, box);
    b.onclick = () => chooseResult(r);
    return b;
  }
  function display(rows, error = false) {
    results.replaceChildren();
    results.scrollTop = 0;
    if (error) results.append(node("p", "No se pudo abrir el índice local."));
    else if (!rows.length)
      results.append(
        node(
          "p",
          "Sin coincidencias locales. Prueba otra calle, agrega el sector o usa «calle y calle».",
        ),
      );
    for (const row of rows) results.append(button(row));
    const more = node("button", "Buscar también en OpenStreetMap", "more");
    more.type = "button";
    more.onclick = () => external(input.value.trim());
    results.append(more);
  }
  async function external(q) {
    if (Date.now() - lastOnline < 1500) {
      results.prepend(node("p", "Espera un momento antes de volver a buscar."));
      return;
    }
    lastOnline = Date.now();
    const id = ++version;
    online?.abort();
    online = new AbortController();
    const old = results.lastChild;
    old.disabled = true;
    old.textContent = "Consultando OpenStreetMap…";
    try {
      const params = new URLSearchParams({
        q: q + ", Guayaquil, Ecuador",
        format: "jsonv2",
        addressdetails: "1",
        limit: "10",
        bounded: "1",
        viewbox: "-80.15,-1.95,-79.80,-2.40",
        countrycodes: "ec",
        "accept-language": "es",
      });
      const response = await fetch(
        "https://nominatim.openstreetmap.org/search?" + params,
        { signal: AbortSignal.any([online.signal, AbortSignal.timeout(9000)]) },
      );
      if (!response.ok) throw Error();
      const rows = await response.json();
      if (id !== version) return;
      const places = rows
        .filter((r) => bounds.contains(L.latLng(+r.lat, +r.lon)))
        .map((r) =>
          button({
            kind: r.address?.house_number
              ? 1
              : r.category === "highway"
                ? 0
                : 4,
            title: r.display_name,
            lat: +r.lat,
            lng: +r.lon,
          }),
        );
      old.replaceWith(
        ...(places.length
          ? places
          : [node("p", "Sin resultados adicionales.")]),
      );
      results.lastChild?.scrollIntoView({ block: "nearest" });
    } catch {
      if (id === version) {
        old.disabled = false;
        old.textContent = "No se pudo consultar. Reintentar en línea";
      }
    }
  }
  function lookup() {
    const q = input.value.trim();
    if (q.length < 2) {
      results.textContent = "Escribe al menos dos caracteres.";
      return;
    }
    const coords = q.match(/^(-?\d{1,3}\.\d+)[,\s]+(-?\d{1,3}\.\d+)$/);
    if (coords) {
      const lat = Number(coords[1]),
        lng = Number(coords[2]);
      if (!bounds.contains(L.latLng(lat, lng)))
        results.textContent = "Coordenadas fuera del área cubierta.";
      else results.append(button({ title: q, kind: 5, lat, lng }));
      return;
    }
    results.textContent = "Buscando calles…";
    try {
      if (!worker) {
        worker = new Worker("streets.js");
        worker.onmessage = ({ data }) => {
          if (data.id === version) display(data.rows, data.error);
        };
        worker.onerror = () => {
          worker?.terminate();
          worker = null;
          display([], true);
        };
      }
      const { lat, lng } = map.getCenter();
      worker.postMessage({ id: version, input: q, lat, lng });
    } catch {
      display([], true);
    }
  }
  input.oninput = () => {
    clear();
    if (input.value.trim().length >= 2) timer = setTimeout(lookup, 250);
  };
  $("lookup").onsubmit = (e) => {
    e.preventDefault();
    clear();
    lookup();
  };
  $("panel").addEventListener("keydown", (e) => {
    if (e.target !== input && !results.contains(e.target)) return;
    const items = [input, ...results.querySelectorAll("button:not(:disabled)")];
    if (e.key === "Escape") {
      clear();
      input.focus();
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      items[
        (items.indexOf(e.target) +
          (e.key === "ArrowDown" ? 1 : -1) +
          items.length) %
          items.length
      ].focus();
    }
  });
})();
