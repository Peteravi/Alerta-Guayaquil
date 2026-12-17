(() => {
  const dialog = $("heat"),
    message = $("heatMessage");
  let chart,
    overlay,
    points = [],
    version = 0;
  function draw() {
    if (!dialog.open) return;
    const size = chart.getSize(),
      ctx = overlay.getContext("2d", { willReadFrequently: true });
    overlay.width = size.x;
    overlay.height = size.y;
    const peak = Math.max(1, ...points.map((p) => p.total));
    const radius = Math.min(
      96,
      Math.max(
        20,
        chart.latLngToContainerPoint([-2.17, -79.91]).x -
          chart.latLngToContainerPoint([-2.17, -79.92]).x,
      ),
    );
    for (const p of points) {
      const { x, y } = chart.latLngToContainerPoint([p.lat, p.lng]);
      if (
        x < -radius ||
        y < -radius ||
        x > size.x + radius ||
        y > size.y + radius
      )
        continue;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, "#000");
      gradient.addColorStop(1, "transparent");
      ctx.globalAlpha =
        peak === 1 ? 0.55 : 0.3 + 0.65 * Math.sqrt((p.total - 1) / (peak - 1));
      ctx.fillStyle = gradient;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    ctx.globalAlpha = 1;
    const image = ctx.getImageData(0, 0, size.x, size.y),
      pixels = image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3];
      if (!a) continue;
      pixels[i] = Math.min(255, 40 + a * 1.65);
      pixels[i + 1] = Math.min(203, 410 - a * 1.5);
      pixels[i + 2] = Math.max(20, 240 - a * 1.6);
      pixels[i + 3] = Math.min(225, a * 1.6);
    }
    ctx.putImageData(image, 0, 0);
  }
  async function load() {
    const id = ++version;
    points = [];
    draw();
    chart.closePopup();
    message.textContent = "Consultando historial…";
    try {
      const res = await fetch(
        api +
          "/api/heat?days=" +
          $("heatDays").value +
          "&source=" +
          $("heatSource").value,
        { signal: AbortSignal.timeout(10000) },
      );
      if (!res.ok) throw Error();
      const data = await res.json();
      if (id !== version || !dialog.open) return;
      points = data;
      message.textContent = points.length
        ? points.reduce((n, p) => n + p.total, 0) +
          " reportes · " +
          points.length +
          " zonas de aproximadamente 1 km². Toca una zona para consultar su total."
        : "Sin registros en este periodo. Puedes cambiar las fechas o la fuente.";
      if (points.length)
        chart.fitBounds(
          points.map((p) => [p.lat, p.lng]),
          { maxZoom: 14, padding: [30, 30], animate: false },
        );
      draw();
    } catch {
      if (id === version)
        message.textContent = "No se pudo cargar el historial.";
    }
  }
  $("openHeat").onclick = () => {
    dialog.showModal();
    if (!chart) {
      chart = L.map("heatMap", {
        minZoom: 10,
        maxZoom: 15,
        maxBounds: bounds.pad(0.25),
        zoomAnimation: false,
      }).setView([-2.17, -79.92], 12);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(chart);
      overlay = document.createElement("canvas");
      $("heatMap").append(overlay);
      chart.on("movestart", () => (overlay.hidden = true));
      chart.on("moveend resize", () => {
        overlay.hidden = false;
        draw();
      });
      chart.on("click", (e) => {
        const near = points.find(
          (p) =>
            Math.abs(p.lat - e.latlng.lat) <= 0.005 &&
            Math.abs(p.lng - e.latlng.lng) <= 0.005,
        );
        if (near)
          L.popup()
            .setLatLng([near.lat, near.lng])
            .setContent(
              node("strong", near.total + " reportes históricos en esta zona"),
            )
            .openOn(chart);
      });
    }
    chart.invalidateSize();
    load();
  };
  $("closeHeat").onclick = () => dialog.close();
  $("heatDays").onchange = $("heatSource").onchange = load;
})();
