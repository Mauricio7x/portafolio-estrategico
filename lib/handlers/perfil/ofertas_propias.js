/* ============================================================================
   /api/perfil?op=ofertas-propias · SUS OFERTAS EN SECOP II Y CÓMO LE FUE (PLAN_X20, tanda 13, 12-nov-2026)
   ----------------------------------------------------------------------------
   GET ?perfil=X[&refrescar=1] → { ok, perfil, ofertas:[…], tablero:[…], frases:[…], consultado_el, desde_cache }
   Con credencial SIEMPRE: es el historial de ofertas de la empresa. La consulta (lib/ofertas_propias) hace de tres a
   cuatro pedidos a datos.gov.co, de 4 a más de 15 s según el día (medido el 12-nov-2026): el resultado que salió bien se
   guarda 12 horas (`cache:ofertas_propias:v4:{perfil}`; Precios lo lee para «Usted ya ofertó en esta entidad»); uno que falló no se guarda, para que el siguiente intento
   consulte otra vez. «refrescar=1» consulta aunque haya guardado.
   ========================================================================== */
"use strict";

const { crearRedis, hayCredenciales } = require("../../redis.js");
const { autorizarToken } = require("../../auth.js");

const PERFIL_RE = /^[a-z0-9_-]{2,60}$/i;
const TTL_SEG = 12 * 3600;
const MAX_CAUSAS = 60;   // lecturas de la base por respuesta
const clave = (perfil) => `cache:ofertas_propias:v4:${perfil}`;   // v2 (12-nov-2026): cada oferta trae el NIT de la entidad, para Precios; v3 (13-nov-2026): también las de sus consorcios sin código; v4 (28-dic-2026): puesto sin ofertas fuera de rango ni lotes, y lista completa

module.exports = async function ofertasPropias(req, res, { consultar = null } = {}) {
  const q = req.query || {};
  const permiso = await autorizarToken(req, q);
  if (!permiso.ok) return res.status(permiso.status).json({ ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar });
  if (String(req.method || "GET").toUpperCase() !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ ok: false, error: "Use GET." }); }
  const perfil = String(q.perfil || "").trim();
  if (!PERFIL_RE.test(perfil)) return res.status(400).json({ ok: false, error: "Falta «perfil»." });
  const OP = require("../../ofertas_propias.js");
  const { nitsDelPerfil } = require("./seguimiento.js");
  const nits = nitsDelPerfil(perfil);
  const redis = hayCredenciales() ? crearRedis({}) : null;
  if (redis && String(q.refrescar || "") !== "1") {
    let j = null;
    try { const v = await redis.get(clave(perfil)); j = v ? (typeof v === "string" ? JSON.parse(v) : v) : null; }
    catch { j = null; /* sin caché: se consulta */ }
    if (j && j.ok && Array.isArray(j.ofertas)) return res.status(200).json({ ...(await conCausas(redis, j)), perfil, frases: OP.frasesOfertasPropias(j), desde_cache: true });
  }
  const r = await (consultar || OP.consultarOfertasPropias)(nits);
  if (redis && r.ok && !r.aviso && !r.cortada) { try { await redis.set(clave(perfil), JSON.stringify(r), { ex: TTL_SEG }); } catch { /* sin caché */ } }
  return res.status(200).json({ ...(await conCausas(redis, r)), perfil, frases: OP.frasesOfertasPropias(r), desde_cache: false });
};
/* LA CAUSA DE CADA OFERTA (PLAN_X20 tanda 13): de la captura verificada de su informe de evaluación, si se leyó. Se calcula en
   cada respuesta y NO se guarda con la consulta: un informe que se lee después aparece sin esperar las 12 horas. Una captura
   que no se puede leer deja la oferta sin causa (no es «sin causa»: es «no se sabe»). */
async function conCausas(redis, r) {
  if (!redis || !r || !r.ok || !Array.isArray(r.ofertas) || !r.ofertas.length) return r;
  const E = require("../../evaluacion.js"), OP = require("../../ofertas_propias.js");
  const { leerJSONComprimido } = require("../../almacen.js");
  /* una lectura por PROCESO, las perdidas primero (su línea dice si el informe se leyó) y hasta MAX_CAUSAS procesos; la que no
     se buscó queda sin el campo, y la pantalla no afirma nada de ella (28-dic-2026: con la lista completa, desde la oferta 61
     decía «no se ha leído» aunque sí) */
  const buscable = (o) => o && /^CO1\.BDOS\.\d+$/.test(String(o.id_portafolio || ""));
  const orden = [...r.ofertas.filter((o) => buscable(o) && o.resultado === "otro"), ...r.ofertas.filter((o) => buscable(o) && o.resultado !== "otro")];
  const procesos = [...new Set(orden.map((o) => o.id_portafolio))].slice(0, MAX_CAUSAS);
  const leidos = new Map(await Promise.all(procesos.map(async (p) => {
    try { return [p, { reg: await leerJSONComprimido(redis, E.claveCaptura(p)) }]; } catch { return [p, null]; }
  })));
  const ofertas = r.ofertas.map((o) => {
    const l = buscable(o) ? leidos.get(o.id_portafolio) : null;
    return l ? { ...o, causa: (l.reg && OP.causaDeLaOferta(o, l.reg)) || null } : o;
  });
  return { ...r, ofertas };
}
module.exports.clave = clave;
module.exports.conCausas = conCausas;
module.exports.TTL_SEG = TTL_SEG;
module.exports.MAX_CAUSAS = MAX_CAUSAS;
