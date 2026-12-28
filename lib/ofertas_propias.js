"use strict";
/* ============================================================================
   lib/ofertas_propias · SUS OFERTAS EN SECOP II Y CÓMO LE FUE (PLAN_X20, tanda 13, pieza 6.8, 12-nov-2026)
   ----------------------------------------------------------------------------
   Para aprender de cada resultado hace falta saber primero a qué se presentó. SECOP II lo publica, pero repartido: una
   oferta en consorcio va a nombre del consorcio, no de sus integrantes. Se reconoce en tres fuentes de datos.gov.co:
     1. `ceth-n4bn` (integrantes de grupos de proveedores): los consorcios y uniones temporales donde figura el NIT, con
        su participación; su `codigo_grupo` es el `c_digo_proveedor` del consorcio en las ofertas;
     2. `wi7w-2nvm` (ofertas por proceso): las ofertas con su NIT o con el código de uno de esos consorcios; una oferta es
        su `identificador_de_la_oferta` (la fila se repite), como en lib/ofertas;
     3. `wi7w-2nvm` otra vez, por proceso, para el puesto por precio entre las ofertas en rango (lib/ofertas.agruparOfertas:
        no se sabe cuáles quedaron hábiles), y `p6dx-8zbt` para el resultado publicado (a quién se adjudicó y por cuánto).
   MEDIDO el 12-nov-2026 con el NIT de Helder (9396710): 51 consorcios en el registro y 5 ofertas suyas en 5 procesos, todas
   de 2025, una adjudicada a él (E.S.E. Hospital San Antonio de Natagaima, CP-002-2025); las 2 de 2026 que trae la consulta
   por código son de Génesis (ver la regla de abajo). Las ofertas de
   Cali y de la Universidad Pedagógica que constan en el plan NO aparecen en `wi7w-2nvm`: la fuente está incompleta y se
   dice; lo que no aparece no es «no se presentó».
   CORREGIDO el 13-nov-2026: sí aparecen, pero sin NIT ni código; con la regla del nombre exacto de su consorcio (abajo) salen
   22 ofertas de Helder, no 5 (docs/MEMORIA.md, 13-nov-2026).
   Lo que no se sabe desde aquí (si quedó hábil, la causa de un rechazo, el puntaje) va «por confirmar».
   Nunca lanza: una fuente caída es `ok:false` con su motivo. PURA salvo `consultarOfertasPropias`.
   ============================================================================ */

const { crearCliente, escSoQL } = require("./socrata.js");
const { OFERTAS, vivoDesde } = require("./conjuntos_por_anio.js");

const DATASETS = { grupos: "ceth-n4bn", ofertas: OFERTAS.vivo, procesos: "p6dx-8zbt" };
const BASES = {
  grupos: () => process.env.GRUPOS_BASE_URL || `https://www.datos.gov.co/resource/${DATASETS.grupos}.json`,
  ofertas: () => process.env.OFERTAS_BASE_URL || `https://www.datos.gov.co/resource/${DATASETS.ofertas}.json`,
  procesos: () => process.env.SECOP_BASE_URL || `https://www.datos.gov.co/resource/${DATASETS.procesos}.json`,
};
const MAX_PROCESOS = 40;   // los procesos cuyo detalle se consulta (los más recientes); un contratista activo tiene decenas, no cientos
const TIEMPO_MS = 15000;   // por consulta. Medido el 12-nov-2026: la de las ofertas tardó de 3 a más de 9 s
const PLAZO_TOTAL_MS = 50000;   // de toda la consulta: la función de perfil tiene 60 s (vercel.json), y cuatro pasos de 15 s los pasaban
const LOTE_DETALLE = 8;   // procesos por consulta del detalle: los 40 juntos se vencían a los 15 s con un proveedor grande; de a 8, 1 a 4 s

/* EL TOPE Y SU SALIDA (28-dic-2026). La fuente repite cada oferta (por ítem y por código): con $limit 3000 y sin agrupar,
   un proveedor grande recibía 37 de sus 163 ofertas sin ningún aviso (medido en datos.gov.co con una empresa de la muestra de
   obra). Si una consulta llena el tope, se repite AGRUPADA y partida por semestres (la agrupada entera tardó 32 s y 90 s con
   empresas de 100.000 filas; partida, de 1 a 18 s). Si ni así se completa, la lista se declara incompleta: jamás se calla. */
const TOPE_CRUDO = 3000, TOPE_AGRUPADO = 20000, TOPE_GRUPOS = 1000, MAX_CODIGOS = 300, MAX_NOMBRES = 200;
function tramosDeFecha(hoy = new Date()) {
  const cortes = [];
  for (let a = 2025; a <= hoy.getUTCFullYear(); a++) cortes.push(`${a}-01-01T00:00:00`, `${a}-07-01T00:00:00`);
  const de = (c) => `fecha_de_registro >= '${c}'`, hasta = (c) => `fecha_de_registro < '${c}'`;
  return [hasta(cortes[0]), ...cortes.slice(1).map((c, i) => `${de(cortes[i])} AND ${hasta(c)}`), de(cortes[cortes.length - 1]), "fecha_de_registro IS NULL"];
}
const MARGEN_REGISTRO_DIAS = 90;   // cuánto puede ir la oferta ANTES del registro del consorcio en ceth-n4bn (medido: hasta 53 días)
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const sinDv = (nit) => { const d = String(nit == null ? "" : nit).split("-")[0].replace(/\D/g, ""); return d.length >= 6 ? d : null; };
const texto = (v) => { const t = String(v == null ? "" : v).trim(); return t && !/^no definido$/i.test(t) ? t : null; };
const numero = (v) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const normNombre = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

/* Lo publicado → la lista de sus ofertas con su puesto y su resultado, y el tablero por año. PURA.
   grupos: filas de ceth-n4bn · propias: filas de wi7w-2nvm (las suyas) · delProceso: { idPortafolio: filas de wi7w-2nvm }
   · procesos: filas de p6dx-8zbt de esos portafolios · nits: los NIT del perfil (sin DV) */
function ofertasPropiasDe({ grupos = [], propias = [], delProceso = {}, procesos = [], nits = [] } = {}) {
  const { agruparOfertas, lecturaDeFases } = require("./ofertas.js");
  const misNits = new Set(nits.map(sinDv).filter(Boolean));
  const grupoPorCodigo = new Map();
  for (const g of grupos) {
    const cod = texto(g.codigo_grupo);
    if (!cod || !misNits.has(sinDv(g.nit_participante))) continue;
    const p = numero(g.participacion);
    const creado = /^\d{4}-\d{2}-\d{2}/.test(String(g.fecha_creaci_n_grupo || "")) ? String(g.fecha_creaci_n_grupo).slice(0, 10) : null;
    grupoPorCodigo.set(cod, { nombre: texto(g.nombre_grupo), participacion_pct: p != null && p > 0 && p <= 100 ? p : null, creado });
  }
  /* UNA OFERTA ES SUYA si va con uno de sus NIT, o a nombre de uno de sus consorcios Y ese consorcio está entre los códigos de
     la oferta. El código solo NO basta (medido el 12-nov-2026): la fila de una oferta se repite una vez por cada código
     asociado a la cuenta que la presentó, así que la oferta de una socia trae también los códigos de los consorcios que
     comparte con usted (Génesis en MEN-115-2026, con el código de «CONSORCIO SEDES SOCIALES HGR»), y no es suya. */
  const porOferta = new Map();
  for (const f of propias) {
    const id = texto(f.identificador_de_la_oferta);
    if (!id || !texto(f.id_del_proceso_de_compra) || /^confidencial$/i.test(id)) continue;
    const o = porOferta.get(id) || { filas: [], codigos: new Set() };
    o.filas.push(f); const c = texto(f.c_digo_proveedor); if (c) o.codigos.add(c);
    porOferta.set(id, o);
  }
  const gruposPorNombre = new Map();
  for (const [cod, g] of grupoPorCodigo) { if (!g.nombre) continue; const k = normNombre(g.nombre); if (!gruposPorNombre.has(k)) gruposPorNombre.set(k, []); gruposPorNombre.get(k).push({ codigo: cod, ...g }); }
  const unicas = new Map();
  for (const [id, { filas, codigos }] of porOferta) {
    const f = filas[0];
    const nitOferta = sinDv(f.nit_del_proveedor), nombre = texto(f.nombre_proveedor);
    const suNit = nitOferta && misNits.has(nitOferta);
    const deSuConsorcio = nombre ? (gruposPorNombre.get(normNombre(nombre)) || []).filter((g) => codigos.has(g.codigo)) : [];
    /* …o, si la fila no trae NI NIT NI código («No definido» en las dos), a nombre EXACTO de uno de sus consorcios (13-nov-2026):
       así publica SECOP II las de régimen especial y algunas de menor cuantía (UPN-VAD-CP-011-2026, Cali 4151.010.32.1.1255-2026,
       UPN-VAD-CP-009-2025), y sin esto no salían. Con un NIT o un código ajenos en la fila, el nombre solo NO basta (la regla de
       arriba). Se marca `por_nombre`: un homónimo sin código de otra firma no se puede descartar desde aquí. */
    /* (revisión adversaria, 13-nov-2026) el NIT se mira en TODAS las filas de la oferta, no solo en la primera (una fila con
       «No Definido» y otra con un NIT ajeno no es suya), y cualquier NIT escrito cuenta aunque sea corto. Y la oferta no puede
       ser muy anterior al registro de su consorcio (`fecha_creaci_n_grupo` de ceth-n4bn): «CONSORCIO VIAL 2025» sin código está
       en 7 entidades, consorcios distintos. OJO: el registro del grupo en SECOP II llega DESPUÉS de la oferta, no antes (medido
       el 13-nov-2026 en las 17 de Helder sin código: de 9 días antes a 53 días después; ATENEA HGR, oferta el 19-ago y grupo el
       29-ago). Exigir «creado antes» las borraba: el margen es MARGEN_REGISTRO_DIAS. */
    const conNit = filas.some((x) => texto(x.nit_del_proveedor));
    const fechaOferta = texto(f.fecha_de_registro) ? String(f.fecha_de_registro).slice(0, 10) : null;
    const porNombre = !suNit && !deSuConsorcio.length && !conNit && !codigos.size && nombre
      ? (gruposPorNombre.get(normNombre(nombre)) || []).filter((g) => !g.creado || !fechaOferta || diasEntre(fechaOferta, g.creado) <= MARGEN_REGISTRO_DIAS) : [];
    if (!suNit && !deSuConsorcio.length && !porNombre.length) continue;
    const v = numero(f.valor_de_la_oferta);
    unicas.set(id, {
      identificador: id, id_portafolio: texto(f.id_del_proceso_de_compra), referencia: texto(f.referencia_del_proceso), entidad: texto(f.entidad_compradora), nit_entidad: sinDv(f.nit_entidad_compradora),
      fecha: texto(f.fecha_de_registro) ? String(f.fecha_de_registro).slice(0, 10) : null, modalidad: texto(f.modalidad),
      proponente: nombre, valor_cop: v != null && v > 0 ? Math.round(v) : null,
      // la participación solo si en el registro hay UN consorcio suyo con ese nombre (Helder tiene dos «CONSORCIO INFRAESTRUCTURA 1A», al 90 y al 60 %: no se elige)
      via: deSuConsorcio.length ? { tipo: "consorcio", nombre: deSuConsorcio[0].nombre, participacion_pct: (gruposPorNombre.get(normNombre(nombre)) || []).length === 1 ? deSuConsorcio[0].participacion_pct : null }
        : porNombre.length ? { tipo: "consorcio", nombre: porNombre[0].nombre, participacion_pct: porNombre.length === 1 ? porNombre[0].participacion_pct : null, por_nombre: true }
          : { tipo: "nit", nit: nitOferta },
    });
  }
  // el resultado publicado por portafolio: la fase adjudicada (puede haber otras fases sin adjudicar)
  const resultado = new Map(), fasesDe = new Map();
  for (const r of procesos) {
    const pid = texto(r.id_del_portafolio);
    if (!pid) continue;
    if (!fasesDe.has(pid)) fasesDe.set(pid, []);
    fasesDe.get(pid).push(r);
    const previo = resultado.get(pid);
    const adj = String(r.adjudicado || "").trim().toLowerCase() === "si";
    if (previo && previo.adjudicado && !adj) continue;
    resultado.set(pid, { adjudicado: adj, adjudicatario: adj ? texto(r.nombre_del_proveedor) : null, nit_adjudicatario: adj ? sinDv(r.nit_del_proveedor_adjudicado) : null,
      valor_adjudicado: adj ? numero(r.valor_total_adjudicacion) : null, presupuesto: numero(r.precio_base), estado: texto(r.estado_del_procedimiento) });
  }
  const lista = [...unicas.values()].map((o) => {
    const res = resultado.get(o.id_portafolio) || null;
    const ganadores = res && res.adjudicado && res.adjudicatario ? [{ nombre: res.adjudicatario, valor: res.valor_adjudicado }] : [];
    const filas = Array.isArray(delProceso[o.id_portafolio]) ? delProceso[o.id_portafolio] : null;
    /* la misma lectura y la misma regla de Mis procesos: con varios lotes, o sin saber si los hay (p6dx no trae el expediente,
       `varias: null`), no hay puesto; y las fuera de rango no cuentan para él (lib/ofertas.fueraDeRango) */
    const lectura = lecturaDeFases(fasesDe.get(o.id_portafolio), { presupuestoGuardado: res ? res.presupuesto : null });
    const g = filas ? agruparOfertas(filas, { presupuestoCop: lectura.presupuesto, ganadores, mezcla: lectura.varias !== false }) : null;
    const mia = g ? g.ofertas.find((x) => x.identificador === o.identificador) : null;
    const n = g ? g.comparables : null;
    const sinPuesto = !mia || mia.puesto != null || mia.valor_cop == null ? null
      : mia.fuera_de_rango ? "fuera_de_rango" : lectura.varias === true ? "varios_lotes" : lectura.varias === null ? "sin_lectura" : null;
    // ¿ganó? el adjudicatario es usted (NIT), el consorcio con que ofertó (nombre) o la oferta marcada como adjudicada
    let gano = null;
    if (res && res.adjudicado) {
      gano = !!((res.nit_adjudicatario && misNits.has(res.nit_adjudicatario)) || (mia && mia.adjudicada)
        || (res.adjudicatario && ((o.proponente && normNombre(res.adjudicatario) === normNombre(o.proponente)) || (o.via.nombre && normNombre(res.adjudicatario) === normNombre(o.via.nombre)))));
    }
    return {
      ...o, presupuesto: res ? res.presupuesto : null,
      ofertas_en_el_proceso: n, ofertas_con_valor: g ? g.con_valor : null, puesto_por_precio: mia && mia.puesto != null ? mia.puesto : null,
      ...(sinPuesto ? { sin_puesto: sinPuesto } : {}),
      resultado: !res ? "sin_dato" : res.adjudicado ? (gano ? "gano" : "otro") : "sin_adjudicar",
      adjudicatario: res && res.adjudicado ? res.adjudicatario : null, valor_adjudicado: res && res.adjudicado ? res.valor_adjudicado : null,
      estado: res ? res.estado : null,
    };
  }).sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  // el tablero por año (sección 8 del plan): ofertas, adjudicadas a usted, con resultado y el puesto por precio mediano
  const porAno = new Map();
  for (const o of lista) {
    const a = o.fecha ? o.fecha.slice(0, 4) : "sin fecha";
    const t = porAno.get(a) || { ano: a, ofertas: 0, ganadas: 0, con_resultado: 0, puestos: [] };
    t.ofertas++;
    if (o.resultado === "gano") t.ganadas++;
    if (o.resultado === "gano" || o.resultado === "otro") t.con_resultado++;
    if (o.puesto_por_precio != null && o.ofertas_en_el_proceso > 1) t.puestos.push(o.puesto_por_precio);
    porAno.set(a, t);
  }
  const mediana = (v) => { if (!v.length) return null; const s = v.slice().sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const tablero = [...porAno.values()].map((t) => ({ ano: t.ano, ofertas: t.ofertas, ganadas: t.ganadas, con_resultado: t.con_resultado, sin_resultado: t.ofertas - t.con_resultado, puesto_mediano: mediana(t.puestos) }))
    .sort((a, b) => b.ano.localeCompare(a.ano));
  return { ofertas: lista, tablero, consorcios_en_el_registro: grupoPorCodigo.size };
}

/* SUS OFERTAS EN ESTA ENTIDAD (PLAN_X20 tanda 13, 12-nov-2026): para Precios, junto al grupo de la entidad. Por cada oferta suya
   ahí: el puesto por precio y la distancia a lo adjudicado (su valor frente al valor adjudicado, en %). Un HECHO de su historia,
   no un precio sugerido. El NIT se compara sin dígito de verificación (algunas entidades lo publican con él, otras sin él). */
function suyasEnLaEntidad(r, nitEntidad) {
  const nit = sinDv(nitEntidad);
  if (!r || !r.ok || !Array.isArray(r.ofertas) || !nit) return null;
  const aqui = r.ofertas.filter((o) => o && sinDv(o.nit_entidad) === nit);
  if (!aqui.length) return { ofertas: [], frase: "SECOP II no publica ofertas suyas en esta entidad." };
  const pct = (n) => String(Math.round(n * 10) / 10).replace(".", ",");
  const una = (o) => {
    const ref = o.referencia ? String(o.referencia).replace(/\s*\(.*$/, "").trim() : o.id_portafolio;
    const partes = [`${ref}${o.fecha ? ` (${o.fecha.slice(0, 7)})` : ""}`];
    if (o.puesto_por_precio != null && o.ofertas_en_el_proceso > 1) partes.push(`${o.puesto_por_precio}.º de ${o.ofertas_en_el_proceso} por precio`);
    if (o.resultado === "gano") partes.push("adjudicada a usted");
    else if (o.resultado === "otro" && o.valor_cop > 0 && o.valor_adjudicado > 0) {
      const d = ((o.valor_cop - o.valor_adjudicado) / o.valor_adjudicado) * 100;
      partes.push(Math.abs(d) < 0.05 ? "al mismo valor de lo adjudicado" : `${pct(Math.abs(d))} % ${d > 0 ? "por encima" : "por debajo"} de lo adjudicado`);
    } else if (o.resultado === "sin_adjudicar") partes.push("sin adjudicar");
    return partes.join(", ");
  };
  return { ofertas: aqui.map((o) => ({ identificador: o.identificador, referencia: o.referencia, puesto_por_precio: o.puesto_por_precio, ofertas_en_el_proceso: o.ofertas_en_el_proceso, resultado: o.resultado })),
    frase: `Usted ya ofertó en esta entidad ${aqui.length === 1 ? "una vez" : `${aqui.length} veces`}: ${aqui.slice(0, 4).map(una).join("; ")}.` };
}

/* LA CAUSA DE UNA OFERTA (PLAN_X20 tanda 13, «guardar de cada una la causa», 12-nov-2026): de la captura VERIFICADA de su
   informe de evaluación (lib/evaluacion; la lee /evaluaciones desde la ventana de la entidad). Se busca su oferta por el
   nombre con que se presentó (la regla de oferentes de lib/evaluacion, que se LLAMA) y se dice el hecho:
   · rechazada, con el motivo que el informe sostiene;
   · hábil y otra ganó: si la captura está completa y trae los puntajes de las dos, cuánto perdió por precio y cuánto
     fuera del precio (total − precio), y en qué criterio, si el informe lo desglosa;
   · lo demás, «el informe no dice» o «no se encontró su oferta en el informe». Nunca una causa que la cita no sostiene. */
function causaDeLaOferta(oferta, registro) {
  const E = require("./evaluacion.js");
  const k = registro && registro.captura;
  if (!k || k.documento_util !== true || !Array.isArray(k.ofertas)) return null;
  const nombres = [oferta && oferta.proponente, oferta && oferta.via && oferta.via.nombre].filter(Boolean);
  const exacta = k.ofertas.filter((x) => nombres.some((n) => E.claveDeOferente(x.oferente) === E.claveDeOferente(n)));
  const mias = exacta.length ? exacta : k.ofertas.filter((x) => nombres.some((n) => E.parecido(x.oferente, n)));
  if (mias.length !== 1) return { tipo: "no_encontrada", frase: mias.length ? "El informe trae más de una oferta con un nombre como el suyo: no se sabe cuál es." : "Su oferta no aparece en lo que se leyó del informe de evaluación." };
  const m = mias[0];
  const dec = (n) => (Math.round(n * 100) / 100).toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (m.estado === "rechazada") return { tipo: "rechazada", motivo: m.motivo || null, frase: `Rechazada: ${m.motivo ? E.MOTIVO_TEXTO[m.motivo] || "otro motivo" : "el informe no dice el motivo"}${m.motivo_texto ? ` («${String(m.motivo_texto).slice(0, 160)}»)` : ""}.` };
  if (m.estado !== "habil") return { tipo: "sin_dato", frase: "El informe no dice si su oferta quedó hábil." };
  if (k.completa !== true || !k.adjudicatario) return { tipo: "habil", frase: "Quedó hábil; el informe leído no alcanza para decir por qué ganó otro." };
  const gan = k.ofertas.filter((x) => x.estado === "habil" && E.claveDeOferente(x.oferente) === E.claveDeOferente(k.adjudicatario.nombre));
  const g = gan.length === 1 ? gan[0] : null;
  if (!g || g === m) return { tipo: "habil", frase: "Quedó hábil; el informe leído no alcanza para decir por qué ganó otro." };
  const nums = [m.puntaje_precio, m.puntaje_total, g.puntaje_precio, g.puntaje_total];
  if (!nums.every((x) => typeof x === "number")) return { tipo: "habil", frase: `Quedó hábil y ganó ${g.oferente}; el informe leído no trae los puntajes de las dos.` };
  const dPrecio = Math.round((g.puntaje_precio - m.puntaje_precio) * 1e4) / 1e4, dTotal = Math.round((g.puntaje_total - m.puntaje_total) * 1e4) / 1e4, dFuera = Math.round((dTotal - dPrecio) * 1e4) / 1e4;
  const criterios = [];
  if (Array.isArray(m.otros_puntos) && Array.isArray(g.otros_puntos)) for (const x of g.otros_puntos) { const y = m.otros_puntos.find((z) => z.criterio === x.criterio); if (y && x.puntos - y.puntos > 0.01) criterios.push(E.CRITERIO_TEXTO[x.criterio] || x.criterio); }
  const partes = [];
  if (dPrecio > 0.01) partes.push(`${dec(dPrecio)} puntos por precio`);
  if (dFuera > 0.01) partes.push(`${dec(dFuera)} puntos fuera del precio${criterios.length ? ` (${criterios.join(", ")})` : ""}`);
  return { tipo: dFuera > 0.01 && dPrecio <= 0.01 ? "fuera_del_precio" : dPrecio > 0.01 && dFuera <= 0.01 ? "precio" : "puntos", diferencia_total: dTotal, diferencia_precio: dPrecio, diferencia_fuera: dFuera,
    frase: `Quedó hábil y ganó ${g.oferente}${partes.length ? `, que le sacó ${partes.join(" y ")}` : ""}.` };
}

/* Las frases para la pantalla. */
function frasesOfertasPropias(r) {
  if (!r || !r.ok) return [r && r.motivo ? r.motivo : "No se pudo consultar sus ofertas."];
  const out = [];
  const cortada = Array.isArray(r.cortada) && r.cortada.length > 0;
  const incompleta = cortada || !!r.faltaron;
  if (!r.ofertas.length) out.push(incompleta ? "Esta vez no se pudo saber si SECOP II publica ofertas suyas." : "SECOP II no publica ninguna oferta con su NIT ni con los consorcios donde usted figura.");
  else {
    /* «sin dato» ≠ 0: si no se pudo saber el resultado de una oferta, no cuenta como «no adjudicada a usted» */
    const t = r.tablero.map((x) => `${x.ano}: ${x.ofertas} ${x.ofertas === 1 ? "oferta" : "ofertas"}`
      + (x.con_resultado ? `, ${x.ganadas} ${x.ganadas === 1 ? "adjudicada" : "adjudicadas"} a usted${x.con_resultado - x.ganadas > 0 ? `, ${x.con_resultado - x.ganadas} a otro` : ""}` : "")
      + (x.sin_resultado ? `, ${x.sin_resultado} sin resultado conocido` : ""));
    out.push(`SECOP II publica ${incompleta ? "al menos " : ""}${r.ofertas.length} ${r.ofertas.length === 1 ? "oferta suya" : "ofertas suyas"} (a su nombre o de los consorcios donde figura). ${t.join(" · ")}.`);
  }
  /* (revisión adversaria, 13-nov-2026) las reconocidas solo por el nombre se dicen: un homónimo de otra firma no se descarta desde aquí */
  const nPorNombre = (r.ofertas || []).filter((o) => o && o.via && o.via.por_nombre).length;
  if (nPorNombre) out.push(`${nPorNombre} de ${nPorNombre === 1 ? "ellas se reconoce" : "ellas se reconocen"} solo por el nombre del consorcio, porque SECOP II no publica su código: si alguna no es suya, es de otra firma con el mismo nombre.`);
  if (cortada) out.push(`La lista está incompleta: SECOP II tiene demasiados registros de ${r.cortada.join(" y de ")} y no se alcanzaron a leer todos. Las que falten se ven en SECOP II.`);
  if (r.sin_detalle > 0) out.push(`El puesto y el resultado se consultan de los ${MAX_PROCESOS} procesos más recientes: ${r.sin_detalle === 1 ? "una oferta más antigua sale" : `${r.sin_detalle} ofertas más antiguas salen`} sin ellos.`);
  if (r.aviso) out.push(`Esta vez ${r.aviso}. Vuelva a consultar en un momento.`);
  out.push(`La fuente está incompleta y solo trae las ofertas registradas desde ${vivoDesde(OFERTAS)}: una oferta que no aparece aquí no quiere decir que no se presentó. El puesto es por precio y no cuenta las ofertas de menos de la mitad del presupuesto publicado ni de más que él (salvo la adjudicada por ese mismo valor): no se sabe cuáles quedaron hábiles.`);
  return out;
}

const conTiempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`la fuente no respondió en ${Math.round(ms / 1000)} s`)), ms))]);

/* La consulta: tres o cuatro pedidos a datos.gov.co. Nunca lanza. */
async function consultarOfertasPropias(nits, { fetchImpl, log = () => {}, tiempoMs = TIEMPO_MS, plazoTotalMs = PLAZO_TOTAL_MS } = {}) {
  const ids = [...new Set((Array.isArray(nits) ? nits : []).map(sinDv).filter(Boolean))];
  const base = { ok: false, fuentes: Object.values(DATASETS), consultado_el: new Date().toISOString(), ofertas: [], tablero: [], motivo: null };
  if (!ids.length) return { ...base, motivo: "El perfil no tiene NIT: no se pueden buscar sus ofertas en SECOP II." };
  const lista = (xs) => xs.map((x) => `'${escSoQL(x)}'`).join(",");
  const tArranque = Date.now();
  const queda = () => Math.max(1000, Math.min(tiempoMs, plazoTotalMs - (Date.now() - tArranque)));
  const pedir = (cliente, params, etiqueta) => { const ms = queda(); return conTiempo(cliente.pedir(params, etiqueta, { plazoMs: ms }), ms); };
  try {
    const cg = crearCliente({ baseUrl: BASES.grupos(), fetchImpl, log }), co = crearCliente({ baseUrl: BASES.ofertas(), fetchImpl, log }), cp = crearCliente({ baseUrl: BASES.procesos(), fetchImpl, log });
    const grupos = await pedir(cg, { "$select": "codigo_grupo,nombre_grupo,nit_participante,participacion,fecha_creaci_n_grupo", "$where": `nit_participante in (${lista(ids)})`, "$limit": String(TOPE_GRUPOS) }, "consorcios del perfil");
    const todosCodigos = [...new Set((grupos || []).map((g) => texto(g.codigo_grupo)).filter(Boolean))];
    const todosNombres = [...new Set((grupos || []).map((g) => texto(g.nombre_grupo)).filter(Boolean))];
    const codigos = todosCodigos.slice(0, MAX_CODIGOS), nombres = todosNombres.slice(0, MAX_NOMBRES);
    const consorciosCortados = (grupos || []).length >= TOPE_GRUPOS || todosCodigos.length > MAX_CODIGOS || todosNombres.length > MAX_NOMBRES;
    /* dos consultas en paralelo, una por columna: con «O» entre las dos columnas la fuente pasaba de 15 s (medido el 12-nov-2026 con
       Helder y Génesis, 140 consorcios); separadas, de 4 a 6 s cada una */
    const SEL = "identificador_de_la_oferta,id_del_proceso_de_compra,referencia_del_proceso,entidad_compradora,nit_entidad_compradora,fecha_de_registro,modalidad,nombre_proveedor,nit_del_proveedor,c_digo_proveedor,valor_de_la_oferta";
    /* si una falla, se sigue con las otras y se dice cuál faltó (la de los consorcios es la lenta: 140 códigos). La tercera
       (13-nov-2026): las ofertas SIN código a nombre de sus consorcios (medida: 1,2 s) */
    /* cada consulta, entera: si llena el tope, agrupada y por semestres; si tampoco, queda lo leído y se marca cortada */
    const todo = async (where, etiqueta) => {
      const crudas = (await pedir(co, { "$select": SEL, "$where": where, "$limit": String(TOPE_CRUDO) }, etiqueta)) || [];
      if (crudas.length < TOPE_CRUDO) return { filas: crudas, cortada: false };
      try {
        const partes = await Promise.all(tramosDeFecha().map((t) => pedir(co, { "$select": SEL, "$group": SEL, "$where": `(${where}) AND ${t}`, "$limit": String(TOPE_AGRUPADO) }, `${etiqueta} por semestre`)));
        const filas = partes.flatMap((p) => p || []);
        const llena = partes.some((p) => (p || []).length >= TOPE_AGRUPADO);
        return { filas: llena ? [...crudas, ...filas] : filas, cortada: llena };
      } catch (e) { log(`ofertas propias (${etiqueta}): ${e && e.message}`); return { filas: crudas, cortada: true }; }
    };
    const vacia = Promise.resolve({ filas: [], cortada: false });
    const [rNit, rCod, rNom] = await Promise.allSettled([
      todo(`nit_del_proveedor in (${lista(ids)})`, "ofertas con su NIT"),
      codigos.length ? todo(`c_digo_proveedor in (${lista(codigos)})`, "ofertas de sus consorcios") : vacia,
      nombres.length ? todo(`nombre_proveedor in (${lista(nombres)}) AND c_digo_proveedor in ('No definido','No Definido')`, "ofertas de sus consorcios sin código") : vacia,
    ]);
    if (rNit.status === "rejected" && rCod.status === "rejected" && rNom.status === "rejected") throw rNit.reason;
    const DE = ["las ofertas con su NIT", "las ofertas de sus consorcios", "las ofertas de sus consorcios sin código"];
    const faltaron = [rNit, rCod, rNom].map((r, i) => (r.status === "rejected" ? DE[i] : null)).filter(Boolean);
    const cortada = [rNit, rCod, rNom].map((r, i) => (r.status === "fulfilled" && r.value.cortada ? DE[i] : null)).filter(Boolean);
    if (consorciosCortados) cortada.push("sus consorcios");
    const [porNit, porCodigo, porNombreSinCodigo] = [rNit, rCod, rNom].map((r) => (r.status === "fulfilled" ? r.value.filas : []));
    const propias = [...(porNit || []), ...(porCodigo || []), ...(porNombreSinCodigo || [])].sort((a, b) => String(b.fecha_de_registro || "").localeCompare(String(a.fecha_de_registro || "")));
    /* los procesos de SUS ofertas (no de todas las filas que casaron: un código de consorcio trae también las de sus socias, y
       ocupaban puestos entre los 40 del detalle, 28-dic-2026). `ofertasPropiasDe` ya los devuelve del más reciente al más viejo */
    const todosPortafolios = [...new Set(ofertasPropiasDe({ grupos: grupos || [], propias, nits: ids }).ofertas.map((o) => o.id_portafolio).filter(Boolean))];
    const portafolios = todosPortafolios.slice(0, MAX_PROCESOS);
    let delProceso = {}, procesos = [], avisoDetalle = null;
    if (portafolios.length) {
      /* agrupadas en la fuente (13-nov-2026): la fila de una oferta se repite por cada ítem y cada código (46 filas una sola
         oferta en Cali, 93 en Ciudad Bolívar). Por lotes (28-dic-2026): un lote que no llega deja sus procesos sin puesto,
         no a todos. El resultado es una sola consulta, pequeña */
      const G = "identificador_de_la_oferta,id_del_proceso_de_compra,nombre_proveedor,nit_del_proveedor,valor_de_la_oferta,moneda";
      const lotes = [];
      for (let k = 0; k < portafolios.length; k += LOTE_DETALLE) lotes.push(portafolios.slice(k, k + LOTE_DETALLE));
      const [rRes, ...rLotes] = await Promise.allSettled([
        pedir(cp, { "$select": "id_del_portafolio,id_del_proceso,adjudicado,nombre_del_proveedor,nit_del_proveedor_adjudicado,valor_total_adjudicacion,precio_base,estado_del_procedimiento,respuestas_al_procedimiento,numero_de_lotes", "$where": `id_del_portafolio in (${lista(portafolios)})`, "$limit": "2000" }, "resultado de sus procesos"),
        ...lotes.map((l) => pedir(co, { "$select": G, "$where": `id_del_proceso_de_compra in (${lista(l)})`, "$group": G, "$limit": String(TOPE_AGRUPADO) }, "ofertas de sus procesos")),
      ]);
      /* en el tope viene cortada: un puesto o unos lotes leídos de un pedazo serían cifras creíbles y falsas */
      const entera = (r, tope) => (r.status === "fulfilled" && (r.value || []).length < tope ? r.value || [] : null);
      const motivo = (r) => String((r.reason && r.reason.message) || (r.status === "fulfilled" ? "devuelve más registros de los que se pueden leer" : "no respondió")).slice(0, 120);
      const res = entera(rRes, 2000);
      if (!res) avisoDetalle = `no se pudo traer el puesto ni el resultado (${motivo(rRes)})`;
      else {
        procesos = res;
        let sinOfertas = 0, porque = "";
        rLotes.forEach((r, k) => {
          const filas = entera(r, TOPE_AGRUPADO);
          if (!filas) { sinOfertas += lotes[k].length; porque = motivo(r); return; }
          for (const f of filas) { const p = texto(f.id_del_proceso_de_compra); if (p) (delProceso[p] || (delProceso[p] = [])).push(f); }
        });
        if (sinOfertas) avisoDetalle = `no se pudo traer el puesto de ${sinOfertas === portafolios.length ? "ninguno de sus procesos" : `${sinOfertas} de sus ${portafolios.length} procesos más recientes`} (${porque})`;
      }
    }
    const r = ofertasPropiasDe({ grupos: grupos || [], propias: propias || [], delProceso, procesos, nits: ids });
    const aviso = [faltaron.length ? `no se pudieron traer ${faltaron.join(" ni ")}: la lista puede estar corta` : null, avisoDetalle].filter(Boolean).join("; ") || null;
    const fuera = new Set(todosPortafolios.slice(MAX_PROCESOS));
    const sinDetalle = r.ofertas.filter((o) => fuera.has(o.id_portafolio)).length;
    return { ...base, ok: true, ...r, aviso, procesos_consultados: portafolios.length,
      ...(faltaron.length ? { faltaron } : {}), ...(cortada.length ? { cortada } : {}), ...(sinDetalle ? { sin_detalle: sinDetalle } : {}) };
  } catch (e) {
    return { ...base, motivo: `No se pudo consultar SECOP II: ${String((e && e.message) || e).slice(0, 160)}` };
  }
}

module.exports = { LOTE_DETALLE, TOPE_CRUDO, TOPE_AGRUPADO, tramosDeFecha, MARGEN_REGISTRO_DIAS, causaDeLaOferta, suyasEnLaEntidad, ofertasPropiasDe, frasesOfertasPropias, consultarOfertasPropias, DATASETS, MAX_PROCESOS };
