self.addEventListener("push", (event) => {
  if (!event.data) return;
  const { id, reminder } = event.data.json();
  event.waitUntil(
    self.registration.showNotification("Guayaquil Alerta", {
      body: reminder
        ? "¿Sigue vigente tu reporte? Abre el mapa para actualizarlo."
        : "Nuevo reporte ciudadano de inundación grave. Información sin verificar. Abre el mapa para consultar.",
      tag: (reminder ? "reminder-" : "alert-") + id,
      data: { id },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL("./", self.registration.scope);
  url.searchParams.set("reporte", event.notification.data.id);
  event.waitUntil(self.clients.openWindow(url.href));
});
