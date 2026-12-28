"use strict";
/* ============================================================================
   tools/investigacion/evaluados_descargar.js · 600 obras adjudicadas al azar y los nombres de sus archivos
   ----------------------------------------------------------------------------
   Lo llama datos.js (conjunto «evaluados»), porque necesita dos pasos: la lista de licitaciones y menores cuantías
   de obra adjudicadas con tres o más ofertas en los últimos 24 meses (hasta hace 30 días, para darle tiempo a la
   entidad) y, solo de las sorteadas, los nombres de sus archivos en los conjuntos que la aplicación consulta. El
   sorteo lleva semilla fija: con la misma lista salen siempre las mismas. También los nombres de los archivos de las obras
   leídas a mano (anotados.json), que son siempre las mismas. Solo LEE datos.gov.co.
   ============================================================================ */
const fs = require("fs"), path = require("path");
const { parte } = require("./datos.js"), { azar } = require("./metricas.js"), { conjuntosDeArchivos } = require("../../lib/conjuntos_por_anio.js");
const CUANTAS = 600, POR_CONSULTA = 30;

(async () => {
  const dir = path.resolve(process.argv[2]), json = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")), dia = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  await parte(dir, ["lista.json", "p6dx-8zbt", { $select: "id_del_portafolio,entidad,nit_entidad,codigo_entidad,modalidad_de_contratacion,fecha_de_publicacion_del,fecha_de_recepcion_de,fecha_de_apertura_de_respuesta,fecha_adjudicacion,respuestas_al_procedimiento",
    $where: `tipo_de_contrato='Obra' and adjudicado='Si' and fecha_adjudicacion>='${dia(730)}T00:00:00' and fecha_adjudicacion<'${dia(30)}T00:00:00' and (modalidad_de_contratacion like '%Licitaci%' or modalidad_de_contratacion like '%Menor Cuant%')`, $order: "id_del_portafolio", $limit: 50000 }]);
  const uno = new Map(); for (const r of json("lista.json")) if (Number(r.respuestas_al_procedimiento) >= 3 && r.id_del_portafolio && !uno.has(r.id_del_portafolio)) uno.set(r.id_del_portafolio, r);
  const r = azar(20261227), obras = [...uno.values()].map((x) => [r(), x]).sort((a, b) => a[0] - b[0]).slice(0, CUANTAS).map((x) => x[1]);
  fs.writeFileSync(path.join(dir, "obras.json"), JSON.stringify(obras));
  const cola = [], pedir = (rotulo, L) => { // L: [proceso, fechas]
    const por = new Map(); for (const [id, fechas] of L) for (const c of conjuntosDeArchivos(fechas)) por.set(c, [...(por.get(c) || []), id]);
    for (const [c, ids] of por) for (let i = 0; i < ids.length; i += POR_CONSULTA) cola.push([`${rotulo}_${c}_${i}.json`, c, { $select: "proceso,id_documento,nombre_archivo,extensi_n,fecha_carga", $where: `proceso in (${ids.slice(i, i + POR_CONSULTA).map((x) => `'${x}'`).join(",")})`, $limit: 50000 }]);
  };
  pedir("archivos", obras.map((o) => [o.id_del_portafolio, [o.fecha_de_publicacion_del, o.fecha_de_recepcion_de, o.fecha_de_apertura_de_respuesta]]));
  const leidas = JSON.parse(fs.readFileSync(path.join(__dirname, "anotados.json"), "utf8")).obras; pedir("leidas", leidas.map((o) => [o.proceso, [o.publicado]]));
  await Promise.all([1, 2, 3, 4].map(async () => { while (cola.length) await parte(dir, cola.shift()); }));
  console.log(`   ${uno.size} obras adjudicadas con tres o más ofertas; sorteadas ${obras.length}, y ${leidas.length} leídas a mano`);
})().catch((e) => { console.error(e.message); process.exit(1); });
