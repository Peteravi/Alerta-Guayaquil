import { pool } from "./config.js";
import { uuid } from "./reports.js";
try {
  const [command, id] = process.argv.slice(2);
  if (!command) {
    const { rows } = await pool.query(
      "SELECT r.id,r.kind,left(r.description,100) AS detalle,count(*)::int AS denuncias FROM public.reports r JOIN public.report_feedback f ON r.id=f.report_id WHERE f.action='flag' AND r.expires_at>now() GROUP BY r.id ORDER BY denuncias DESC LIMIT 100",
    );
    console.table(rows);
  } else if (command === "retirar" && uuid.test(id)) {
    const result = await pool.query(
      "UPDATE public.reports SET expires_at=now(),outcome='discarded',reminder_id=NULL WHERE id=$1 AND expires_at>now() AND EXISTS (SELECT 1 FROM public.report_feedback WHERE report_id=$1 AND action='flag')",
      [id],
    );
    console.log(
      result.rowCount
        ? "Reporte retirado"
        : "No hay un reporte activo denunciado con ese ID",
    );
  } else {
    console.error("Uso: node moderate.js [retirar UUID]");
    process.exitCode = 1;
  }
} catch (e) {
  console.error(
    "Error de moderación. Revisa la conexión y permisos.",
    e.code || e.name,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
