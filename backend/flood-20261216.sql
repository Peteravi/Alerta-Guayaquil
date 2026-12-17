-- Horas de los partes de Segura EP recogidos por Mediato, no de inicio ni fin.
-- Ubicaciones aproximadas de los cruces en el índice OSM local del 16/12.
INSERT INTO public.flood_history
(reported_at,intersection,agency,latitude,longitude,source_url,corroboration_url)
SELECT (date '2026-12-16'+hora::time) AT TIME ZONE 'America/Guayaquil',cruce,'Segura EP',lat,lng,
 'https://mediato.digital/tormenta-guayaquil-calles-inundadas-clases-no-presenciales/',
 'https://www.eluniverso.com/comunidad/guayaquil/tormenta-en-guayaquil-causa-novedades-en-61-calles-e-inundaciones-en-tres-barrios-de-posorja-nota/'
FROM (VALUES
 ('06:00','9 de Octubre y Lizardo García',-2.186925,-79.896783),
 ('06:00','Víctor Emilio Estrada y Otto Arosemena Gómez',-2.176429,-79.904185),
 ('06:00','Pío Montúfar y Franco Dávila',-2.198096,-79.890420),
 ('07:00','Tungurahua y Quisquís',-2.185893,-79.895765),
 ('07:00','9 de Octubre y Lorenzo de Garaycoa',-2.190053,-79.886939),
 ('07:00','José de Antepara y Luis Urdaneta',-2.187136,-79.890077),
 ('07:00','José Mascote y Pedro Pablo Gómez',-2.195836,-79.894984),
 ('07:00','García Moreno y Manabí',-2.197377,-79.894013),
 ('07:30','Luis Urdaneta y José Mascote',-2.186540,-79.892125),
 ('07:30','Pío Montúfar y Colón',-2.195346,-79.889553),
 ('07:30','Ernesto Albán y García Moreno',-2.230243,-79.899823),
 ('07:30','Ernesto Albán y Mercedes Arzube',-2.229537,-79.905327),
 ('07:30','Lucía Porres y Mercedes Arzube',-2.232162,-79.905438),
 ('07:30','Víctor Emilio Estrada y Laureles',-2.161683,-79.915655),
 ('07:30','Jorge Pérez Concha y Víctor Emilio Estrada',-2.175691,-79.904759)
) AS points(hora,cruce,lat,lng)
ON CONFLICT (reported_at,intersection) DO NOTHING;
