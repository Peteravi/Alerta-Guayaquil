# Guayaquil Alerta — MVP

## 1. Supabase
Crea un proyecto en Supabase. Obtén la URL del proyecto, la clave service_role (secreta) y la conexión PostgreSQL del Session Pooler (puerto 5432, usuario postgres.PROJECT). Codifica caracteres especiales de la contraseña en la URL. Usa el certificado CA del panel si la validación TLS lo requiere. No desactives la validación TLS. El proyecto PostgreSQL debe existir previamente: init.sql crea las tablas, índice y bucket privado al arrancar, no crea la instancia de Supabase. Reejecutar no borra datos. Comprueba nombres de columnas; cambios de tipos o restricciones requieren migraciones explícitas. Usa el rol postgres para inicializar. No expongas las claves al frontend.

## 2. Local
Node 22+. En backend copia .env.example a .env, rellena valores y ejecuta npm ci y npm start. Abre http://localhost:3000. El servidor incluye el frontend cuando existe la carpeta hermana frontend. Opcionalmente puedes servir frontend por separado en localhost:8080. Prueba GET http://localhost:3000/health. El GPS requiere HTTPS o localhost.

## 3. Railway y Netlify

1. Conecta el repositorio a Netlify y reserva el dominio del sitio. Deja vacía la carpeta base. El primer build necesita la URL de Railway.
2. En Railway crea un servicio desde el mismo repositorio con raíz `/backend`. En la configuración del servicio indica `/backend/railway.json` como archivo de configuración. Usa una instancia para comenzar. El servidor mantiene WebSockets y ejecuta mantenimiento periódico.
3. Configura en Railway `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `FRONTEND_ORIGIN` (por ejemplo, `https://mi-sitio.netlify.app`, sin barra final). Consulta `backend/.env.example` para las opciones de TLS y notificaciones. Deja que Railway asigne `PORT`. Ajusta `TRUST_PROXY` según los saltos de confianza reales. Con `AUTO_MIGRATE=true` se aplican ambos esquemas SQL al arrancar.
4. Genera el dominio público del servicio y verifica que `/health` responda con `ok: true`. En Netlify define únicamente la variable de compilación `API_URL` con el origen HTTPS del servicio, sin rutas. Vuelve a desplegar. El archivo `netlify.toml` ejecuta `node build.mjs` y publica solo `dist/`. Cada cambio de API_URL requiere una nueva compilación.
5. Abre el mapa en Netlify y verifica la carga de reportes y la conexión WebSocket. Si cambias el dominio del sitio, actualiza `FRONTEND_ORIGIN` y reinicia el servicio. Mantén las credenciales de Supabase y las claves privadas fuera de Netlify y del repositorio.

## 4. Prueba
Selecciona un punto, pulsa Reportar, elige estado, envía. Abre otro navegador y verifica que aparece al recibir el evento WebSocket. Prueba foto, filtros, GPS, búsqueda, reinicio del backend y conservación de datos. Comprueba que coordenadas externas, imágenes inválidas y exceso de peticiones se rechazan. Para producción configura alertas de disponibilidad y presupuesto.

## Límites del MVP
Zona rectangular aproximada de Guayaquil urbano: incluye zonas vecinas y excluye partes del cantón; sustituir por polígono oficial antes de lanzamiento. La moderación es manual. No hay verificación oficial ni despacho de emergencias. Los reportes nuevos duran 45 minutos (calle libre), 2 horas (agua u oferta de ayuda), 3 horas (inundación grave) o 1 hora (solicitud de ayuda). Consulta la política de archivo al final. No publiques ubicaciones sensibles ni datos identificables. Las fotos se recodifican sin metadatos y se sirven con URLs temporales, pero cualquier visitante puede ver las fotos activas. El mapa carga todos los reportes activos por páginas de 1.000. Rate limit en memoria por instancia; añadir Redis y moderación antes de escalar. OpenStreetMap y Nominatim públicos tienen políticas de uso y no ofrecen SLA; búsqueda manual sin autocompletado, migrar a proveedor apropiado si aumenta tráfico. La pulsación larga depende del navegador; alternativa tocar y pulsar Reportar. El mapa no es navegación segura. Emergencias: ECU 911. El mapa consulta los avisos activos al recibir eventos y cada minuto mientras está visible (cada 20 segundos si se pierde el WebSocket). La lista muestra 30 coincidencias y permite cargar más. Las ubicaciones de ayuda se redondean a tres decimales y no se permiten nuevas fotos en esas categorías. Las fotos anteriores en estas categorías quedan ocultas hasta su eliminación.

## Moderación y pruebas
Al arrancar, init.sql añade report_feedback e índices sin borrar los reportes actuales. Desde backend ejecuta `node moderate.js` para listar denuncias activas y `node moderate.js retirar UUID` para caducar un aviso denunciado tras revisarlo. Limita el acceso a esta consola. Cada navegador guarda un identificador local. Confirmar, indicar despeje o denunciar sustituye la acción anterior del mismo identificador por reporte. Esto no verifica identidades y se puede evadir borrando el almacenamiento. Las denuncias no generan notificaciones automáticas.

Desde la raíz instala las herramientas con `npm ci --prefix .qa`, descarga el navegador con `node .qa/node_modules/playwright-core/cli.js install chromium --only-shell` y ejecuta `node .qa/check.mjs`. Usa PostgreSQL temporal en memoria y bloquea recursos HTTPS del navegador. No comprueba mapas externos, GPS ni Storage real. No hay garantía de reporte en 15 segundos ni disponibilidad permanente.

## WebSockets y notificaciones
El navegador escucha /live y vuelve a consultar la API cuando se publica un reporte o cambia una reacción. La conexión se recupera automáticamente. El servidor difunde eventos entre los clientes de una misma instancia. La moderación por consola, otras instancias y los vencimientos se reflejan en la sincronización periódica. Configura el proxy para aceptar Upgrade en /live y añade el origen HTTPS del frontend a FRONTEND_ORIGIN. Con DB_EVENTS=true se usa el canal compartido de PostgreSQL para transmitir cambios entre instancias y retiros por consola.

Desde backend ejecuta npm ci y, solo si faltan claves, node setup-push.js. Conserva VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY en el entorno del backend y sustituye VAPID_SUBJECT por una URL HTTPS pública de contacto o mailto con correo real antes de publicar. Apple rechaza el contacto localhost. Cambiar las claves requiere renovar las suscripciones. Usa npm start para aplicar init.sql. El frontend requiere localhost o HTTPS y debe servir sw.js en su raíz. Abre la campana, activa los avisos y concede permiso. En iPhone usa la app desde la pantalla de inicio.

Solo los nuevos reportes de inundación grave generan avisos a todos los dispositivos suscritos. El mensaje lleva el identificador, sin fotos, descripción ni coordenadas. Con VAPID configurado, los avisos graves y recordatorios se guardan en public.push_jobs. Se realizan hasta cinco intentos por destino con esperas crecientes mientras el reporte siga activo. Un fallo después del envío y antes de borrar el trabajo puede repetir la entrega. La aceptación por el proveedor no garantiza la recepción en el dispositivo. No sustituye los avisos oficiales. La prueba .qa/check.mjs genera claves temporales, firma y cifra el mensaje, simula el transporte y prueba el evento push del service worker en Chromium sin enviar avisos reales.


## Seguridad y diagnóstico del backend

Desde backend ejecuta npm test para comprobar la validación, las imágenes y las transacciones. Usa npm audit --omit=dev para revisar las dependencias de producción. La prueba de integración de .qa simula una desconexión de PostgreSQL y comprueba la recuperación. Es normal que registre ECONNRESET durante esa prueba.

Cada respuesta de la aplicación incluye X-Request-Id. Los errores HTTP de la API devuelven error y requestId en JSON. Para diagnosticar un fallo del servidor busca ese ID en los registros y evita compartir credenciales, descripciones, enlaces firmados o suscripciones. Un 400 indica datos inválidos, 403 un origen rechazado, 409 un reporte repetido, 413 exceso de tamaño, 415 un formato de solicitud incompatible y 429 un límite de frecuencia. Ante 503 espera el tiempo de Retry-After cuando esté presente. Si una publicación queda sin respuesta comprueba el mapa antes de reenviarla.

Se admiten fotos estáticas JPEG, PNG y WebP de hasta 5 MiB y 25 megapíxeles. Las categorías de ayuda ocultan también las fotos antiguas. Los límites por IP y la concurrencia se aplican por proceso. TRUST_PROXY debe coincidir con el número real de proxies de confianza. No habilites confianza en cabeceras reenviadas si se puede acceder directamente al servidor. FRONTEND_ORIGIN admite orígenes exactos separados por comas. El control de origen en el navegador no identifica a los usuarios.

### Separación de permisos en producción
AUTO_MIGRATE=true conserva el arranque original. Para usar un rol restringido, aplica primero backend/init.sql y backend/flood-history.sql con una cuenta administrativa en el proyecto correcto y después configura AUTO_MIGRATE=false y DATABASE_URL con el rol de ejecución. Este necesita USAGE del esquema public, SELECT, INSERT, UPDATE y DELETE en reports, push_jobs y report_feedback, SELECT, INSERT y DELETE en push_subscriptions y USAGE en la secuencia de esta última. Define políticas RLS específicas para ese rol y conserva las restricciones de anon y authenticated. Usa una cuenta separada con UPDATE sobre expires_at para la moderación. La comprobación de inicio valida lectura del esquema, no todas las políticas de escritura. Prueba los permisos en un entorno de ensayo antes de activar el cambio. Mantén la clave de Storage exclusivamente en el backend.


## Operación con tráfico alto

El primer GET /api/reports entrega hasta 1.000 reportes recientes. Si X-Truncated vale true, continúa con ?before=UUID del último registro hasta recibir false. Cuando hay varias páginas el navegador vuelve a consultar la lista completa en la siguiente actualización. Las páginas se leen en instantes distintos y el mapa incorpora los cambios concurrentes en la siguiente sincronización. El cliente conserva X-Map-Version y consulta ?since=VERSION. Cuando X-Map-Delta vale 1, aplica upsert por ID y elimina los ID en remove. Si la versión salió del historial de seis versiones o se cambió de réplica, el servidor devuelve la lista completa. Cada proceso agrupa consultas simultáneas, reutiliza datos durante 5 s y agrupa cambios durante 750 ms. Si falla PostgreSQL puede responder hasta 30 s desde la última copia con X-Map-Stale igual a 1. La interfaz muestra un aviso y filtra caducados. Una respuesta HTTP 201 confirma el guardado. No reenvíes automáticamente una publicación si se pierde la respuesta.

Con DB_POOL_MAX=5 se admiten 20 solicitudes POST activas y 80 JSON en espera por instancia durante un máximo de 2,5 s. Las fotos conservan un límite independiente de 4 formularios simultáneos dentro de esos 20. Un 503 por saturación incluye Retry-After. La cola es temporal en memoria. Si llegan alertas graves durante una ronda de notificaciones, se conserva la última para la siguiente ronda. Todas las publicaciones confirmadas permanecen en la base según su caducidad.

### Preparación de réplicas
1. Prueba backend/init.sql en un entorno de ensayo. Aplica los índices y triggers una vez antes de arrancar réplicas con AUTO_MIGRATE=false. La creación de índices puede bloquear escrituras en una tabla grande, programa la migración en una ventana de bajo tráfico.
2. En cada réplica configura DB_EVENTS=true con PostgreSQL directo o un pooler de sesión compatible con LISTEN. El modo de transacciones no conserva la sesión. Reserva hasta DB_POOL_MAX + 1 conexiones por réplica, más margen para operaciones administrativas. Con un único proceso DB_EVENTS=false es suficiente. Cada instancia admite hasta 1.000 WebSockets y 30 por IP. Los clientes sin WebSocket siguen consultando periódicamente.
3. Usa un balanceador con comprobación de /health y soporte para /live. Comprueba TRUST_PROXY, establece protección de frecuencia compartida en el perímetro y usa un proveedor de mapas dimensionado para el tráfico previsto. Los límites locales se multiplican por el número de réplicas. No almacenes fotos firmadas ni datos del mapa en cachés públicas.
4. Activa CAPACITY_LOG=true para ver cada minuto consultas del mapa, reutilizaciones, respuestas parciales, datos atrasados, conexiones, espera, rechazos y memoria por proceso. Observa también los tiempos p95, 429 y 503 desde el balanceador. Si se acumulan esperas, comprueba el límite real de conexiones de PostgreSQL antes de aumentar el pool o añadir réplicas.

### Prueba local
Desde la raíz, con dependencias de backend y .qa instaladas, ejecuta node .qa/load.mjs. Se enlaza exclusivamente a 127.0.0.1:38933 con una base PGlite en memoria y clientes simulados. Comprueba lecturas concurrentes, escrituras, compresión, actualizaciones incrementales, persistencia de los reportes aceptados y recuperación ante pérdida de lectura. No usa las credenciales del proyecto ni mide la red, fotos reales, varias réplicas o el rendimiento de Supabase. Antes de abrir al público valida la capacidad en un entorno de ensayo equivalente al despliegue, con tráfico sostenido y picos de fotos, WebSockets y notificaciones.

## Buscador de calles
La primera búsqueda descarga frontend/streets.bin, un índice local comprimido en gzip. El navegador lo consulta desde un Web Worker sin enviar el texto al servidor de geocodificación. Al pulsar «Buscar también en OpenStreetMap», se consulta Nominatim en línea y se transmite el texto introducido. Evita incluir datos personales. La consulta externa es manual y opcional.

Prueba con «9 de Octubre y Boyacá», «Vélez con Quito», «10 de Agosto 213», «Av. Víctor Emilio Estrada» o coordenadas decimales en orden latitud, longitud. Elige la sugerencia con el ratón o con las flechas y Enter. En el celular usa la lupa. Los cruces se calculan mediante nodos compartidos. Los sectores indicados como cercanos son referencias por proximidad, no límites administrativos. Una calle sin número registrado apunta a un tramo, no a una vivienda. Comprueba la ubicación y ajusta el punto antes de publicar.

Datos © colaboradores de OpenStreetMap, https://www.openstreetmap.org/copyright . Base de datos derivada distribuida bajo ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/ . Fuente de Ecuador en https://download.geofabrik.de/south-america/ecuador.html . El extracto incluido tiene fecha 2026-12-16 UTC. Contiene solo el rectángulo de cobertura de la aplicación, que incluye sectores vecinos.

Para actualizar, instala osmium en Python, descarga ecuador-latest.osm.pbf de Geofabrik y ejecuta desde la raíz python .qa/streets.py RUTA_DEL_PBF. Publica el nuevo frontend/streets.bin como binario, sin añadir Content-Encoding gzip al archivo ya comprimido. Su JSON contiene filas con tipo (0 tramo, 1 número, 2 sector, 3 cruce), nombre, número o segunda vía, latitud, longitud y referencia cercana. El navegador requiere soporte para Web Workers y DecompressionStream. La prueba node .qa/check.mjs incluye consultas con los recursos HTTPS externos bloqueados.


## Vigencia, recordatorios y mapa histórico

Al reiniciar con AUTO_MIGRATE=true (predeterminado) se aplica el esquema. Con AUTO_MIGRATE=false aplica primero backend/init.sql y backend/flood-history.sql desde una cuenta de migración. El rol de ejecución requiere además UPDATE en reports, DELETE en report_feedback, SELECT/INSERT/UPDATE/DELETE en flood_cells, SELECT/INSERT/UPDATE en report_totals y SELECT en flood_history. Revisa también las políticas RLS. No se acortan plazos de reportes previos. Las reacciones antiguas sin fecha siguen disponibles para moderación, pero no acreditan vigencia reciente.

| Categoría | Revisar después de | Duración inicial |
|---|---:|---:|
| Inundación grave | 60 min | 180 min |
| Agua en la calle | 30 min | 120 min |
| Calle libre | 15 min | 45 min |
| Necesito ayuda | 15 min | 60 min |
| Puedo ayudar | 30 min | 120 min |

Las dos primeras categorías admiten una única prórroga de 60 minutos tras tres confirmaciones recientes sin votos de despeje. Tres votos recientes de despeje sin confirmaciones contrarias retiran el aviso. Se evalúa al votar y se cuentan identificadores de navegador en los últimos 30 minutos. El último voto sustituye el anterior. Los identificadores son anónimos y sustituibles. No son prueba de identidad o seguridad vial.

Para recibir un recordatorio activa la campana y marca la casilla del formulario. El servicio intenta enviar una vez al vencer el primer plazo de revisión. Si revocas la suscripción se elimina el vínculo. El autor de un nuevo aviso de ayuda puede retirarlo desde el navegador original. Borrar los datos locales elimina esa capacidad. Una solicitud vencida no implica que haya sido atendida. Para emergencias llama al 911.

El mapa de calor admite plazos de 24 horas, 7 y 30 días, 365 y 730 días. Distingue los registros documentados de los avisos ciudadanos ya cerrados o vencidos. Agrupa los reportes ciudadanos de inundación por hora de creación y cuadrículas de 0,01 grados, con una resolución temporal de una hora. Cuenta avisos, no incidentes únicos. El color es relativo a los datos visibles para el periodo y la fuente. Si el historial ciudadano está vacío, prueba Fuentes documentadas.

El mantenimiento se ejecuta al arrancar y cada minuto. Elimina las solicitudes y ofertas de ayuda caducadas prioritariamente. Intenta borrar fotos normales 24 horas después del cierre y vuelve a intentar los fallos de Storage. Elimina originales normales a los 7 días y conserva registros descartados sin descripción para auditoría hasta 30 días, salvo archivos pendientes de borrado. La cuadrícula histórica se conserva dos años. Los totales diarios sin ubicación ni datos personales no caducan. La tabla documental permanece separada. Los reportes históricos ya eliminados antes de esta migración no se pueden recuperar.

Prueba de ciclo completo con datos temporales desde la raíz: node .qa/lifecycle.mjs. La integración en navegador se prueba con node .qa/check.mjs.

## Despliegue y prueba de la fase 1

Actualiza primero la base de datos y el backend, después el frontend. Con AUTO_MIGRATE=false aplica backend/init.sql antes de reiniciar la API y revisa los permisos y políticas RLS de push_jobs para el rol de ejecución. Con la migración automática habilitada, el servidor aplica el esquema al iniciar. Verifica /health y publica el frontend con API_URL apuntando al origen HTTPS del backend.

El botón Mi ubicación requiere HTTPS o localhost y permiso del dispositivo. El círculo muestra la precisión informada por el navegador. Con más de 100 m de incertidumbre se pide elegir el punto manualmente o esperar una lectura mejor. Mover el mapa pausa el centrado. Centrar lo reanuda. Tocar el mapa, abrir el formulario o volver a pulsar Mi ubicación detiene el seguimiento.

Las solicitudes y ofertas de ayuda llevan un UUID de envío por formulario. Un reintento con el mismo UUID recibe 409. La ubicación sigue redondeada a tres decimales. Los clientes anteriores sin UUID mantienen la validación de cercanía.

Con las dependencias de backend y .qa instaladas y Chromium disponible para Playwright, ejecuta node .qa/phase1.mjs desde la raíz. La prueba usa PostgreSQL en memoria y simula el GPS y el transporte push.

## Privacidad antes de publicar

Define PRIVACY_CONTACT en la compilaci?n de Netlify con nombre legal, domicilio, tel?fono, correo para ejercer derechos y contacto del delegado si corresponde. Para servir frontend directamente, define window.PRIVACY_CONTACT en frontend/config.js. Sin estos datos se muestra un aviso de pruebas que no bloquea los env?os. Verifica pa?ses, destinatarios, garant?as de transferencias, conservaci?n de registros y respaldos, y documenta la ponderaci?n del inter?s leg?timo con el responsable. Habilita atenci?n de retiros y denuncias antes de recibir datos reales.

Aplica backend/init.sql si AUTO_MIGRATE=false. Despliega interfaz y API juntas. El POST requiere terms y consent con la versi?n 2026-12-17 y photoConsent de esa versi?n solo con foto. Conserva cada texto en el historial y actualiza la versi?n en ambos componentes al modificarlo. La aceptaci?n se guarda con la fecha de creaci?n del reporte hasta su eliminaci?n.
