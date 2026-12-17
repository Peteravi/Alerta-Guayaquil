(() => {
  const archive = $("archive"),
    list = $("past");
  let loaded = false;
  archive.ontoggle = async () => {
    if (!archive.open || loaded) return;
    loaded = true;
    list.textContent = "Cargando historial…";
    try {
      const res = await fetch(api + "/api/flood-history", {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw Error();
      const rows = await res.json();
      list.textContent = rows.length ? "" : "Sin registros históricos.";
      for (const row of rows) {
        const date = new Date(row.reported_at).toLocaleString("es-EC", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "America/Guayaquil",
        });
        const item = node("article", "");
        const button = node("button", row.intersection, "btn btn-link");
        button.onclick = () => {
          showList(false);
          const p = L.latLng(row.latitude, row.longitude);
          map.setView(p, 17);
          const panel = node("div", "");
          panel.append(
            node("strong", "Historial · " + date),
            node("p", row.intersection),
            node(
              "div",
              "Acumulación de agua reportada. Cruce aproximado. Estado actual sin verificar.",
            ),
          );
          L.popup().setLatLng(p).setContent(panel).openOn(map);
        };
        item.append(button, node("div", date + " · " + row.agency));
        for (const [label, url] of [
          ["Mediato", row.source_url],
          ["El Universo", row.corroboration_url],
        ]) {
          const parsed = URL.parse(url);
          if (!parsed || parsed.protocol !== "https:") continue;
          const a = node("a", label);
          a.href = parsed.href;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          item.append(a);
        }
        list.append(item);
      }
    } catch {
      loaded = false;
      list.textContent =
        "Historial no disponible. Cierra y vuelve a abrir para reintentar.";
    }
  };
})();
