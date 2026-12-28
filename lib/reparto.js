/* ============================================================================
   lib/reparto · ¿Con qué porcentaje se queda el dueño en ESTE consorcio?
   ----------------------------------------------------------------------------
   El encargo (25-sep-2026): recomendar, por proceso y por socia, la
   participación que deja a Helder con el MAYOR porcentaje posible cumpliendo
   lo que se puede medir, y decir dónde se rompe («a 72/28 cumple; a 73/27
   deja de cumplir X»). La investigación de ese día (docs/PROPONENTE_PLURAL.md,
   apartados 2 a 4) dice qué ATA el reparto y qué no:

     · los indicadores financieros del pliego tipo NO dependen del reparto
       (se suman los balances, lib/perfiles.derivarPlural);
     · la CAPACIDAD DE CONTRATACIÓN sí: la experiencia de cada integrante se
       mide contra el presupuesto × SU participación (Guía CCE-EICP-GI-22,
       num. 9.2; lib/capacidad);
     · la regla de EXPERIENCIA del pliego tipo (transporte v4, num. 3.5.3 D, y
       sus iguales): uno aporta ≥ 50 % de la experiencia exigida, los demás
       ≥ 5 %, y solo uno puede no aportar nada, con participación ≤ 10 %;
     · un porcentaje MÍNIMO de participación no lo fija ningún pliego tipo, pero
       sí 21 de 241 pliegos leídos: eso solo lo dice el pliego, y lo lee
       lib/participacion (26-sep-2026, encargo C; más abajo, «LA CLÁUSULA»);
     · y los indicadores financieros SÍ dependen del reparto cuando el pliego
       pondera por participación (46 de 241): se exige que el reparto cumpla con
       las tres fórmulas (más abajo, «LOS INDICADORES»).

   NO REESCRIBE NINGUNA REGLA: la K es `lib/capacidad.crp`, la carga del
   proceso es `lib/rup.cargaK` (el mismo umbral que la puerta P2, con la banda
   del anticipo sin publicar) y el presupuesto es `lib/rup.presupuestoDe`.

   LA EXPERIENCIA SE MIDE POR ARRIBA, Y POR ESO SOLO NIEGA. Cada perfil trae
   sus siete mayores contratos del segmento 72 × porcentaje (lib/perfiles,
   `expSeg72MayoresSMMLV`). El pliego pide códigos concretos dentro del 72, así
   que esos valores son una COTA SUPERIOR de lo que cada uno puede aportar: si
   ni con ellos se llega, es imposible (seguro); si se llega, es POSIBLE y hay
   que verificar en el pliego que los contratos sean de los códigos exigidos.
   Se usan hasta siete contratos —el máximo que admite el pliego tipo con las
   condiciones Mipyme y de mujeres— para que un «imposible» no dependa de una
   condición que no se conoce; seis cuando el RUP dice que ninguno es Mipyme
   (`maxContratos`, 27-sep-2026).

   Función PURA (sin Redis ni red): la llaman lib/socio_por_proceso (la tarjeta,
   sin pliego leído) y lib/consorcio.recomendarReparto (con el pliego). */
"use strict";

const { salariosDelProceso, presupuestoEnSalarios, conLosDosSalarios, fraseDosSalarios } = require("./salario_minimo.js");
const { crp } = require("./capacidad.js");
const { esMipyme, derivarPlural } = require("./perfiles.js");
const { fraseClausula } = require("./participacion.js");

/* Valor mínimo a certificar del pliego tipo, en proporción del presupuesto en
   SMMLV, según cuántos contratos se aporten (obra: transporte v4 num. 3.5.1 y
   sus iguales; interventoría y consultoría: 100 %). docs/PROPONENTE_PLURAL.md,
   apartado 3.1. */
function proporcionExigida(nContratos, tipoContrato) {
  const t = String(tipoContrato || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/interventor|consultor/.test(t)) return 1;
  if (/obra/.test(t)) return nContratos <= 2 ? 0.75 : nContratos <= 4 ? 1.2 : 1.5;
  return null; // otro tipo de contrato: el pliego tipo de obra no aplica y no se inventa una regla
}

const MAX_CONTRATOS = 7;
const EN_LETRAS = { 5: "cinco", 6: "seis", 7: "siete" };
/* CUÁNTOS CONTRATOS ADMITE EL PLIEGO TIPO (27-sep-2026, documento base de menor cuantía,
   CO1.REQ.11042743): cinco; uno más si el proponente es Mipyme (en un plural basta un
   integrante Mipyme con al menos el 10 %) y otro más si es empresa de mujeres; siete
   como mucho. Estas cuentas son COTA SUPERIOR (solo niegan), así que lo que no se sabe
   se da por posible: el tamaño sin dato en el registro, el 10 % (siempre se puede
   repartir así) y la condición de mujeres, que el RUP no dice. Con eso Helder (Mipyme)
   sigue en siete; PRODIAC (gran empresa) sola, en seis. */
function maxContratos(perfiles, tipoContrato = "obra") {
  /* solo la obra del pliego tipo: la interventoría y la consultoría tienen otras bases
     (la ANI admite seis, y hasta ocho: CO1.REQ.10463268) y ahí no se baja la cota */
  if (!/obra/.test(String(tipoContrato || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase())) return MAX_CONTRATOS;
  const mipyme = (perfiles || []).filter(Boolean).some((p) => esMipyme(p) !== false);
  return Math.min(MAX_CONTRATOS, 5 + (mipyme ? 1 : 0) + 1);
}
const suma = (xs, n) => xs.slice(0, n).reduce((a, x) => a + x, 0);
const lista = (p) => (Array.isArray(p && p.expSeg72MayoresSMMLV) ? p.expSeg72MayoresSMMLV.filter((v) => Number.isFinite(Number(v))).map(Number).sort((a, b) => b - a).slice(0, MAX_CONTRATOS) : null);
/* EL MAYOR CONTRATO QUE SE PUEDE MOSTRAR (28-sep-2026). `expSMMLV` es el mayor contrato
   INSCRITO por su valor total: el de Helder (6.768,87 SMMLV) fue un consorcio al 40 % y lo que
   acredita es 2.707,55; la guía decía «Su contrato acreditado más grande ($11.851.648.327)».
   Con la lista de contratos por su porcentaje (la que ya usa experienciaSola), el mayor de
   ella; en un consorcio, el mayor de las listas de sus integrantes. Sin lista, el inscrito con
   `por_porcentaje: false`, para que quien lo muestre diga que puede ser el valor total. */
function mayorContratoPorSuPorcentaje(perfil) {
  const n = (x) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
  const integrantes = perfil && Array.isArray(perfil.integrantes) && perfil.integrantes.length ? perfil.integrantes.map((i) => i && i.perfil).filter(Boolean) : null;
  const listas = integrantes ? integrantes.map(lista) : [lista(perfil)];
  if (listas.length && listas.every((l) => l && l.length)) return { smmlv: Math.max(...listas.map((l) => l[0])), por_porcentaje: true };
  const inscrito = integrantes ? n(perfil.mayorContratoSMMLV) : n(perfil && perfil.expSMMLV);
  return inscrito == null ? null : { smmlv: inscrito, por_porcentaje: false };
}

/* ── LOS CÓDIGOS QUE PIDE EL PLIEGO (26-sep-2026, tarea 2) ──
   Con los códigos leídos (lib/codigos_experiencia, unidos por
   documentos_proceso.codigosDe) la cota ya no es el segmento 72 entero: son los
   siete mayores contratos de cada uno que tienen ALGUNO de esos códigos. Sigue
   siendo una cota superior (un contrato sin ninguno no sirve, sea «alguno»,
   «al menos seis» o «todos» la regla), así que sigue negando y nada más.
   Los contratos por código están en data/contratos_rup.json, SIN nombres (el
   repositorio es público): por empresa, el valor de cada contrato × su
   porcentaje (como `expSeg72MayoresSMMLV`) y, por clase, los siete mayores que
   la tienen. Se usa SOLO si es el mismo certificado que el perfil: los siete
   mayores del 72 que salen del índice tienen que ser los del perfil (un RUP
   nuevo subido por el dueño cambia el perfil y no el índice). Se carga aquí,
   diferido, y no en lib/perfiles: la lista de procesos no lo necesita. */
let INDICE_CONTRATOS;
function indiceDe(p) {
  if (INDICE_CONTRATOS === undefined) { try { INDICE_CONTRATOS = require("../data/contratos_rup.json"); } catch { INDICE_CONTRATOS = null; } }
  const x = INDICE_CONTRATOS && p && p.id ? INDICE_CONTRATOS[p.id] : null;
  if (!x || !Array.isArray(x.valores_smmlv) || !x.clases) return null;
  /* el mismo número de contratos, además de los siete mayores del 72: un RUP
     renovado con un contrato nuevo menor que el séptimo pasaría solo con lo
     segundo (revisión adversaria, 26-sep-2026) */
  if (p.contratosRup !== x.contratos) return null;
  const propia = lista(p);
  const del72 = mayoresCon(x, ["72"]);
  if (!propia || propia.length !== del72.length || propia.some((v, i) => Math.abs(v - del72[i]) > 0.005)) return null;
  return x;
}
/* ¿La lista leída trae una clase que no tiene NINGUNA de las empresas? Medido
   contra la verdad de 241 pliegos (26-sep-2026): las lecturas a las que les
   faltaba un código lo habían cambiado por basura («857215» donde el pliego
   decía 72 15 15, «407214» con el número de página pegado), y esa basura no es
   una clase de nadie. Una clase de verdad que nadie tiene no mueve la cota; una
   basura puede haberse comido la que sí la movía: con una desconocida la lista
   no estrecha la experiencia (se mide con el 72 y se dice). Cuesta 14 de 134
   lecturas útiles, y se llevó las cuatro que quedaban peligrosas. */
function clasesDesconocidas(prefijos) {
  if (INDICE_CONTRATOS === undefined) indiceDe(null);
  if (!INDICE_CONTRATOS) return [];
  const conocidas = new Set(Object.values(INDICE_CONTRATOS).flatMap((x) => Object.keys(x.clases || {})));
  return prefijos.filter((p) => String(p).length === 6 && !conocidas.has(p));
}
/* Las que además se leyeron CORTAS (seis cifras, o una clase de dos en dos:
   «857215», «40 72 14»), que es de donde salía la basura: solo de esas se dice
   «no parece bien leído». Un código de ocho cifras seguidas que nadie tiene está
   bien leído (Rionegro, CO1.REQ.10968059: 73151701, impermeabilización). La
   guarda NO se afloja con esto: medido, limitarla a las cortas dejaba pasar una
   lectura peligrosa (CO1.REQ.10437291, un pliego con dos listas del que se leyó
   una sola, sin nada corto): toda clase que nadie tiene sigue impidiendo
   estrechar; lo que cambia es la frase. Sin lecturas con sus crudos, se mira todo. */
function clasesSospechosas(codigos) {
  const ls = codigos && Array.isArray(codigos.lecturas) && codigos.lecturas.length && codigos.lecturas.every((l) => Array.isArray(l.crudos)) ? codigos.lecturas : null;
  if (!ls) return clasesDesconocidas((codigos && codigos.codigos) || []);
  const { prefijoDe } = require("./codigos_experiencia.js");
  const cortos = [...new Set(ls.flatMap((l) => l.crudos.filter((c) => String(c).replace(/\D/g, "").length === 6).map(prefijoDe)).filter(Boolean))];
  return clasesDesconocidas(cortos);
}
/* Los siete mayores contratos con ALGUNO de los prefijos. Cada clase guarda sus
   siete mayores: el k-ésimo mayor de la unión está entre los siete mayores de
   alguna de sus clases, así que la unión de esas listas basta. Los índices van
   por valor (el 0 es el mayor). */
function mayoresCon(x, prefijos) {
  const { casa } = require("./codigos_experiencia.js");
  const ids = new Set();
  for (const [clase, idx] of Object.entries(x.clases)) if (prefijos.some((p) => casa(clase, p))) for (const i of idx) ids.add(i);
  return [...ids].sort((a, b) => a - b).slice(0, MAX_CONTRATOS).map((i) => x.valores_smmlv[i]);
}

/* ── LA REGLA EXACTA: «AL MENOS N CÓDIGOS» O «TODOS», EN CADA CONTRATO ──
   (26-sep-2026, visto bueno del dueño: «dale la lectura estricta»). Medido
   sobre la verdad de 241 pliegos: en 48 la regla es por contrato, y con ella la
   experiencia de Helder baja en 47 y queda en CERO en 22 — con «alguno» la app
   le dejaba aportar contratos que el pliego no le acepta, que es quedar
   inhabilitado. Se aplica la lectura MÁS EXIGENTE de la unión
   (`codigos.exigente`), con SU lista; si el pliego no dice si es en cada
   contrato o entre todos, se toma en cada contrato (lo estricto, decisión del
   dueño) y se dice. «Entre todos» (alcance «conjunto») no se puede medir por
   contrato y sigue como «alguno». Una N mayor que la lista es una mala lectura:
   no se aplica. Los códigos de cada contrato están en
   data/contratos_rup_codigos.json (sin nombres, mismo orden que el índice),
   cargado solo aquí y solo cuando hace falta. */
function reglaExacta(codigos) {
  /* TODAS las lecturas con regla por contrato, no solo `exigente` (revisión
     adversaria: el «al menos 3 en cada contrato» del pliego se perdía si los
     estudios previos traían un «todos entre todos»); se exigen todas a la vez */
  const reglas = [];
  for (const l of (codigos && codigos.lecturas) || []) {
    if (!l || l.alcance === "conjunto" || (l.regla !== "todos" && l.regla !== "al_menos_n") || !Array.isArray(l.codigos) || !l.codigos.length) continue;
    const u = [...new Set(l.codigos)];
    /* una tabla escalonada (72 · 7210 · 721015) nombra el MISMO código tres veces:
       cuentan las hojas, o un contrato con una sola clase sumaba tres */
    const prefijos = u.filter((p) => !u.some((q) => q !== p && q.startsWith(p)));
    const minimo = l.regla === "todos" ? prefijos.length : Number(l.n);
    if (!(minimo >= 2) || minimo > prefijos.length) continue;
    reglas.push({ prefijos, minimo, todos: l.regla === "todos", alcance_supuesto: l.alcance == null, lectura: l });
  }
  if (!reglas.length) return null;
  reglas.sort((a, b) => b.minimo - a.minimo);
  return { ...reglas[0], reglas, alcance_supuesto: reglas.some((r) => r.alcance_supuesto) };
}
let CODIGOS_POR_CONTRATO;
const HUELLAS = new WeakMap();
function huellaCodigos(id, y) {
  if (!HUELLAS.has(y)) HUELLAS.set(y, require("crypto").createHash("sha256").update(JSON.stringify({ clases: y.clases, conjuntos: y.conjuntos, conjunto_de_cada_contrato: y.conjunto_de_cada_contrato })).digest("hex").slice(0, 32));
  return HUELLAS.get(y);
}
function mayoresConExacta(p, exacta) {
  if (CODIGOS_POR_CONTRATO === undefined) { try { CODIGOS_POR_CONTRATO = require("../data/contratos_rup_codigos.json"); } catch { CODIGOS_POR_CONTRATO = null; } }
  const x = indiceDe(p);
  const y = x && CODIGOS_POR_CONTRATO ? CODIGOS_POR_CONTRATO[p.id] : null;
  /* el mismo certificado que el índice (que ya se comparó con el perfil): mismos
     contratos, en el mismo orden, y la HUELLA de los códigos que el índice guarda
     (revisión adversaria: cambiar las clases de un contrato más allá del séptimo
     de cada clase no lo notaba nadie) */
  if (!y || y.contratos !== x.contratos || !Array.isArray(y.conjunto_de_cada_contrato) || y.conjunto_de_cada_contrato.length !== x.valores_smmlv.length) return null;
  if (!x.huella_codigos || huellaCodigos(p.id, y) !== x.huella_codigos) return null;
  const { casa } = require("./codigos_experiencia.js");
  const reglas = exacta.reglas || [exacta];
  const cuenta = new Map();
  const cumple = (k) => {
    if (!cuenta.has(k)) {
      const clases = (y.conjuntos[k] || []).map((i) => y.clases[i]);
      cuenta.set(k, reglas.every((r) => r.prefijos.filter((pr) => clases.some((c) => casa(c, pr))).length >= r.minimo));
    }
    return cuenta.get(k);
  };
  const out = [];
  for (let i = 0; i < x.valores_smmlv.length && out.length < MAX_CONTRATOS; i++) if (cumple(y.conjunto_de_cada_contrato[i])) out.push(x.valores_smmlv[i]);
  return out;
}

/* La regla 50/5/10 para DOS integrantes. `exigidaSMMLV` es la cifra del pliego
   si se leyó (un dato publicado gana a uno calculado); si no, la del pliego tipo
   según el número de contratos. Devuelve qué repartos permite:
     sin_limite       → los dos pueden aportar (uno ≥ 50 %, el otro ≥ 5 %)
     socio_hasta_10   → solo funciona si la socia no aporta: su parte ≤ 10 %
     dueno_hasta_10   → solo funciona si el dueño no aporta: su parte ≤ 10 %
     imposible        → ni con los siete mayores de cada uno se llega
     sin_dato         → falta la lista de contratos o la regla no aplica */
function reglaExperiencia({ dueno, socio, presupuestoSMMLV, exigidaSMMLV = null, tipoContrato = null, codigos = null, tabla = null }) {
  /* `tabla` (27-sep-2026): la tabla «número de contratos → % del presupuesto» LEÍDA del
     pliego (lib/tabla_experiencia). Publicada, manda sobre la del pliego tipo: si el pliego
     trae otros porcentajes, el reparto se mide con los suyos (revisión adversaria). */
  const conTabla = Array.isArray(tabla) && tabla.length > 0;
  const prop = (n) => (conTabla ? require("./tabla_experiencia.js").proporcionDeTabla(tabla, n) : proporcionExigida(n, tipoContrato));
  const origen = exigidaSMMLV != null ? "pliego" : conTabla ? "pliego_tabla" : "pliego_tipo";
  /* `codigos` (opcional): documentos_proceso.codigosDe — {codigos: [prefijos],
     lecturas, solo_segmento, exigente}. Con ellos y el índice de los dos, la
     lista es la de esos códigos; si no, la del segmento 72 entero, como antes. */
  const leidos = codigos && Array.isArray(codigos.codigos) && codigos.codigos.length ? codigos : null;
  const ia = leidos ? indiceDe(dueno) : null, ib = leidos ? indiceDe(socio) : null;
  const desconocidas = leidos ? clasesDesconocidas(leidos.codigos) : [];
  const sospechosas = leidos ? clasesSospechosas(leidos) : [];
  const porCodigos = !!(leidos && ia && ib && !desconocidas.length);
  /* la regla exacta, si el pliego la trae y hay códigos por contrato de los dos */
  const exacta = porCodigos ? reglaExacta(leidos) : null;
  const ea = exacta ? mayoresConExacta(dueno, exacta) : null, eb = exacta ? mayoresConExacta(socio, exacta) : null;
  const conExacta = !!(exacta && ea && eb);
  const medida = { medida: porCodigos ? "codigos" : "segmento72", codigos: codigos || null, desconocidas, sospechosas,
    exacta: conExacta ? { minimo: exacta.minimo, todos: exacta.todos, alcance_supuesto: exacta.alcance_supuesto, prefijos: exacta.prefijos, lectura: exacta.lectura, reglas: exacta.reglas.length } : null,
    sin_indice: leidos && (!ia || !ib) ? [ia ? null : dueno, ib ? null : socio].filter(Boolean).map((p) => p.nombre) : [] };
  const a = conExacta ? ea : porCodigos ? mayoresCon(ia, leidos.codigos) : lista(dueno), b = conExacta ? eb : porCodigos ? mayoresCon(ib, leidos.codigos) : lista(socio);
  if (!a || !b) return { estado: "sin_dato", motivo: "falta la lista de los mayores contratos de alguno de los dos", ...medida };
  /* La lista del segmento 72 (construcción) no trae la interventoría ni la
     consultoría, que se acreditan con otros códigos (80-81,
     docs/PROPONENTE_PLURAL.md, apartado 4): ahí la «cota superior» sería falsa
     y un «imposible» un falso negativo (revisión adversaria del 25-sep-2026).
     Con los códigos del pliego leídos sí se miden. */
  const tipo = String(tipoContrato || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/interventor|consultor/.test(tipo) && !porCodigos) return { estado: "sin_dato", motivo: "la experiencia de interventoría y consultoría se acredita con otros códigos, que aquí no están medidos", ...medida };
  if (!tipo.trim()) return { estado: "sin_dato", motivo: "el proceso no dice qué tipo de contrato es", ...medida };
  if (!/obra|interventor|consultor/.test(tipo)) return { estado: "sin_dato", motivo: "el proceso no es de obra, y la regla del pliego tipo de obra no aplica", ...medida };
  if (!(presupuestoSMMLV > 0)) return { estado: "sin_dato", motivo: "el proceso no publica presupuesto", ...medida };
  let sinLimite = null, socioHasta10 = null, duenoHasta10 = null;
  const tope = maxContratos([dueno, socio], tipoContrato);
  for (let i = 0; i <= Math.min(tope, a.length); i++) {
    for (let j = 0; j <= Math.min(tope - i, b.length); j++) {
      const n = i + j;
      if (!n) continue;
      /* La cifra LEÍDA del pliego no dice con cuántos contratos se exige (el
         lector toma la primera línea con «experiencia» y salarios mínimos, que
         puede ser la fila de cinco contratos): para NEGAR se usa la menor entre
         ella y la del pliego tipo con n contratos. Así una cifra leída nunca
         produce un «imposible» que la tabla del propio pliego no produciría. */
      const deTabla = prop(n) * presupuestoSMMLV;
      const req = exigidaSMMLV != null ? Math.min(exigidaSMMLV, deTabla) : deTabla;
      const sa = suma(a, i), sb = suma(b, j);
      if (sa + sb < req) continue;
      const caso = { contratos_dueno: i, contratos_socio: j, aporta_dueno: sa, aporta_socio: sb, exigida: req };
      if (i && j && sa >= 0.05 * req && sb >= 0.05 * req && (sa >= 0.5 * req || sb >= 0.5 * req)) sinLimite = sinLimite || caso;
      if (!j && sa >= req) socioHasta10 = socioHasta10 || caso;
      if (!i && sb >= req) duenoHasta10 = duenoHasta10 || caso;
    }
  }
  /* las TRES maneras de aportar la experiencia, cada una por separado: la
     cláusula de participación de un pliego puede descartar una y dejar otra */
  const posibles = { ambos: !!sinLimite, solo_dueno: !!socioHasta10, solo_socio: !!duenoHasta10 };
  const exigidaRef = exigidaSMMLV != null ? Math.min(exigidaSMMLV, prop(1) * presupuestoSMMLV) : prop(1) * presupuestoSMMLV;
  if (sinLimite) return { estado: "sin_limite", caso: sinLimite, posibles, exigida_de: origen, ...medida };
  if (socioHasta10) return { estado: "socio_hasta_10", caso: socioHasta10, posibles, exigida_de: origen, ...medida };
  if (duenoHasta10) return { estado: "dueno_hasta_10", caso: duenoHasta10, posibles, exigida_de: origen, ...medida };
  // lo más que llegan juntos: los siete mayores de los DOS, no siete de cada uno
  const maximoJuntos = suma([...a, ...b].sort((x, y) => y - x), tope);
  return { estado: "imposible", exigida: exigidaRef, maximo_juntos: maximoJuntos, tope_contratos: tope, exigida_de: origen, ...medida };
}
/* LA MISMA REGLA CON LOS DOS SALARIOS (26-dic-2026). El pliego tipo exige la experiencia como
   % del presupuesto y no dice con el salario mínimo de qué año se convierte; si el proceso
   cruza el 1 de enero, son dos exigencias (lib/salario_minimo). `exigente`, la que más pide:
   lo que permite vale también con la otra, porque todos sus umbrales son un % de la exigida.
   `regla`, la que menos pide: solo con ella un «no» es seguro. Son la misma si no cruza. Aquí
   no se dice si el año importa: eso se sabe comparando lo que se contesta con cada una
   (clausulasConLosDosAnios), no las reglas. `enSalarios` es el {alto, bajo} de presupuestoEnSalarios. */
function reglaConLosDosAnios(datos, enSalarios) {
  const { menosPide, masPide } = conLosDosSalarios(enSalarios, (v) => reglaExperiencia({ ...datos, presupuestoSMMLV: v }));
  return { regla: menosPide, exigente: masPide };
}
/* ¿Le alcanza la experiencia SOLO, con los contratos que tienen alguno de los
   códigos que pide el pliego? true | false | null (no se pudo medir por
   códigos: el índice, una clase desconocida, un tipo que no es de obra). Con
   hasta siete contratos y la menor entre la cifra leída y la tabla del pliego
   tipo, como `reglaExperiencia`: un «no» es seguro, un «sí» no lo es. */
function experienciaSoloPorCodigos({ perfil, presupuestoSMMLV, exigidaSMMLV = null, tipoContrato = null, codigos = null }) {
  const leidos = codigos && Array.isArray(codigos.codigos) && codigos.codigos.length ? codigos : null;
  const x = leidos ? indiceDe(perfil) : null;
  if (!x || clasesDesconocidas(leidos.codigos).length || !(presupuestoSMMLV > 0)) return null;
  if (proporcionExigida(1, tipoContrato) == null) return null;
  const exacta = reglaExacta(leidos);
  const ex = exacta ? mayoresConExacta(perfil, exacta) : null;
  const a = (ex || mayoresCon(x, leidos.codigos)).slice(0, maxContratos([perfil], tipoContrato));
  for (let i = 1; i <= a.length; i++) {
    const tabla = proporcionExigida(i, tipoContrato) * presupuestoSMMLV;
    if (suma(a, i) >= (exigidaSMMLV != null ? Math.min(exigidaSMMLV, tabla) : tabla)) return { alcanza: true, aporta: suma(a, a.length), contratos: a.length, exacta: ex ? exacta : null };
  }
  return { alcanza: false, aporta: suma(a, a.length), contratos: a.length, exacta: ex ? exacta : null, exigida: exigidaSMMLV != null ? Math.min(exigidaSMMLV, proporcionExigida(1, tipoContrato) * presupuestoSMMLV) : proporcionExigida(1, tipoContrato) * presupuestoSMMLV };
}

/* ¿SUS CONTRATOS TIENEN LOS CÓDIGOS QUE EL PLIEGO PIDE PARA LA EXPERIENCIA? (8-nov-2026, decisión del dueño: «sí, por
   experiencia»). En los 12 pliegos tipo de obra del Drive del dueño la tabla de códigos solo describe el objeto y la regla con
   códigos es la de EXPERIENCIA (3.5.4: «Los contratos aportados… deben estar clasificados en alguno de los siguientes
   códigos»), no la de inscripción del proponente. Con el pliego leído, la puerta del registro de la guía pregunta esto.
   Las piezas del reparto, LLAMADAS (indiceDe del mismo certificado, clasesDesconocidas, reglaExacta, mayoresConExacta,
   mayoresCon), pero con una diferencia que dos revisiones adversarias hicieron explícita: allí son una cota que solo NIEGA, y
   aquí la puerta también AFIRMA. Por eso:
     · «no_cumple» solo si la frase habla de los CONTRATOS y, o NINGÚN contrato tiene NINGUNO de los códigos de la unión de las
       listas (con cualquier regla hace falta al menos uno, y la unión solo ensancha), o la regla por contrato no la reúne
       ninguno, siendo explícita («cada contrato»), con una sola lista, una sola regla y una lectura que el lector no marca dudosa;
     · «cumple» solo sin ninguna duda, contando con las HOJAS de la lista: una tabla escalonada («Segmento 72 · Familia 7214 ·
       Clase 721412») nombra UNA clase, y contar con el segmento hacía valer cualquier contrato de obra civil;
     · lo demás, «revisar» con el motivo (`dudas`).
   null (la puerta de antes) sin lista, con solo el segmento, otro certificado, una clase desconocida, una frase cuyo sujeto es
   el PROPONENTE inscrito («el proponente deberá estar inscrito… en los siguientes códigos», como los términos de la Universidad
   Pedagógica Nacional, 4.2.1: esa regla la responde la puerta de la inscripción), o la experiencia de una PERSONA del equipo
   («el director de obra deberá acreditar…»), que no es la del proponente.
   Un consorcio (`perfil.integrantes`): lo que acredita cualquiera de sus integrantes, con la misma vara para cada uno; si a
   uno no se le puede medir, null. */
/* El sujeto de «inscrito/clasificado»: el sustantivo más cercano antes del verbo, en la misma frase. «por el proponente»,
   «del proponente» son complementos («los contratos aportados por el proponente deben estar clasificados» es de los
   contratos). Con dos verbos, basta uno cuyo sujeto sea el proponente para que la frase hable de la inscripción. Las frases
   de la revisión adversaria del 8-nov: «Respecto de los contratos de experiencia, el proponente deberá encontrarse inscrito»
   es de la inscripción; «el proponente acreditará la experiencia con contratos inscritos en el RUP» es de los contratos. */
const SUJETO_RE = /\b(?:(?:por|de|del|al|a)\s+(?:el|la|los|las)?\s*)?(proponentes?|oferentes?|interesados?|integrantes?|contratos?|experiencia)\b/g;
const DE_CONTRATOS = /^(?:contrato|experiencia)/; // «la experiencia… clasificada» es la de los contratos, como «los contratos… clasificados»
const PERSONAL_RE = /\b(?:director(?:a|es)? de (?:la )?obra|residentes? de (?:la )?obra|ingenier[oa]s? residentes?|profesional(?:es)? (?:propuest|requerid|clave)|personal (?:minimo|clave|profesional)|especialistas?)\b/;
function sujetoDeLaRegla(t) {
  const frase = (i) => { const a = t.slice(0, i); return a.slice(Math.max(a.lastIndexOf(". "), a.lastIndexOf("; ")) + 1); };
  const verbos = [...t.matchAll(/\b(?:inscrit|clasificad)/g)];
  let personal = false;
  for (const v of verbos) {
    const antes = frase(v.index);
    if (PERSONAL_RE.test(antes)) personal = true;
    let ultimo = null;
    for (const m of antes.matchAll(SUJETO_RE)) if (!/^(?:por|de|del|al|a)\s/.test(m[0]) || DE_CONTRATOS.test(m[1])) ultimo = m[1];
    if (ultimo && !DE_CONTRATOS.test(ultimo)) return "proponente";
  }
  return personal ? "personal" : "contratos";
}
/* Las dudas posibles, en un catálogo: la guía tiene una frase para cada una (lib/guia_proceso.TEXTO_DUDA_CONTRATOS, con su
   censo en la suite), y una duda fuera de él es un error, no un «revisar» sin motivo */
const DUDAS_CONTRATOS = Object.freeze(["listas_distintas", "reglas_distintas", "no_dice_contratos", "escalonada", "regla_sin_leer", "entre_todos",
  "regla_sin_medir", "alcance_supuesto", "regla_dudosa", "contratos_sin_codigos", "frase_cortada"]);
/* el lector guarda la cita con sus primeros CITA_MAX caracteres (lib/codigos_experiencia): en una frase más larga el recorte se
   come el FINAL, que es donde van «cada uno con los siguientes códigos» y el verbo del sujeto */
const hojasDe = (cods) => { const u = [...new Set(cods)]; return u.filter((p) => !u.some((q) => q !== p && q.startsWith(p))); };
function contratosConCodigosDelPliego(perfil, codigos) {
  if (perfil && Array.isArray(perfil.integrantes) && perfil.integrantes.length) {
    const partes = perfil.integrantes.map((i) => contratosConCodigosDelPliego(i && i.perfil, codigos));
    if (partes.some((x) => !x)) return null;
    const estado = partes.some((x) => x.estado === "cumple") ? "cumple" : partes.every((x) => x.estado === "no_cumple") ? "no_cumple" : "revisar";
    // si la regla por contrato se midió en unos y en otros no, la cuenta es solo la de los medidos: sumar las otras afirmaría de más
    const mixta = partes.some((x) => x.exacta) && partes.some((x) => !x.exacta);
    const sumar = (k) => partes.filter((x) => k !== "contratos" || !mixta || x.exacta).reduce((a, x) => a + x[k], 0);
    return { ...partes[0], estado, contratos: sumar("contratos"), o_mas: partes.some((x) => x.o_mas), con_alguno: sumar("con_alguno"),
      con_alguno_o_mas: partes.some((x) => x.con_alguno_o_mas), exacta: (partes.find((x) => x.exacta) || partes[0]).exacta,
      dudas: [...new Set(partes.flatMap((x) => x.dudas))], integrantes: partes.length };
  }
  const leidos = codigos && Array.isArray(codigos.codigos) && codigos.codigos.length && !codigos.solo_segmento ? codigos : null;
  const lecturas = leidos ? (leidos.lecturas || []).filter((l) => l && Array.isArray(l.codigos) && l.codigos.length) : [];
  if (!lecturas.length) return null;
  const { norm: normT } = require("./semantica.js");
  if (lecturas.some((l) => sujetoDeLaRegla(normT(l.cita || "")) !== "contratos")) return null;
  const x = indiceDe(perfil);
  if (!x || clasesDesconocidas(leidos.codigos).length) return null;
  const { reglaDeCita } = require("./codigos_experiencia.js");
  const listas = new Set(lecturas.map((l) => [...new Set(l.codigos)].sort().join(",")));
  const exacta = reglaExacta(leidos);
  const ex = exacta ? mayoresConExacta(perfil, exacta) : null;
  const alguno = mayoresCon(x, leidos.codigos); // la unión entera: para NEGAR (ensancha)
  const algunoH = mayoresCon(x, [...new Set(lecturas.flatMap((l) => hojasDe(l.codigos)))]); // las hojas: para AFIRMAR y contar
  const dudas = new Set();
  const anotar = dudas.add.bind(dudas);
  dudas.add = (d) => { if (!DUDAS_CONTRATOS.includes(d)) throw new Error(`duda desconocida: ${d}`); return anotar(d); };
  if (listas.size > 1) dudas.add("listas_distintas");
  if (!lecturas.every((l) => /\bcontratos?\b/.test(normT(l.cita || "")))) dudas.add("no_dice_contratos");
  if (algunoH.length === 0 && alguno.length > 0) dudas.add("escalonada");
  const { CITA_MAX } = require("./codigos_experiencia.js");
  if (lecturas.some((l) => String(l.cita || "").length >= CITA_MAX)) dudas.add("frase_cortada");
  const reglaDeLista = new Map(); // la misma lista con reglas distintas (el pliego «todos en cada contrato» y la adenda «alguno»)
  for (const l of lecturas) {
    const lista = [...new Set(l.codigos)].sort().join(",");
    const unoSolo = hojasDe(l.codigos).length <= 1;
    const regla = l.regla === "alguno" || (l.regla === "todos" && unoSolo) ? "alguno" : `${l.regla}|${l.alcance}|${l.n}`;
    if (reglaDeLista.has(lista) && reglaDeLista.get(lista) !== regla) dudas.add("reglas_distintas");
    reglaDeLista.set(lista, regla);
    if (regla === "alguno") continue;
    if (l.regla !== "todos" && l.regla !== "al_menos_n") { dudas.add("regla_sin_leer"); continue; }
    if (l.alcance === "conjunto") { dudas.add("entre_todos"); continue; }
    if (l.regla === "al_menos_n" && !(Number(l.n) >= 2 && Number(l.n) <= hojasDe(l.codigos).length)) { dudas.add("regla_sin_leer"); continue; }
    if (!ex) dudas.add("regla_sin_medir");
    if (l.alcance == null) dudas.add("alcance_supuesto");
    if (l.regla === "todos" && reglaDeCita(l.cita).dudosa) dudas.add("regla_dudosa");
  }
  const lista = ex || algunoH;
  const deContratos = !dudas.has("no_dice_contratos");
  const reglaFirme = listas.size === 1 && !["reglas_distintas", "alcance_supuesto", "regla_sin_leer", "regla_dudosa", "frase_cortada"].some((d) => dudas.has(d));
  const negable = deContratos && (alguno.length === 0 || (!!ex && ex.length === 0 && reglaFirme));
  /* un contrato sin sus códigos en el índice (hoy ninguno: `sin_codigos` es 0 en los cuatro) podría ser el que los tiene */
  if (negable && Number(x.sin_codigos) > 0) dudas.add("contratos_sin_codigos");
  const estado = negable && !(Number(x.sin_codigos) > 0) ? "no_cumple" : dudas.size ? "revisar" : "cumple";
  const crudos = [...new Set(lecturas.flatMap((l) => (Array.isArray(l.crudos) && l.crudos.length ? l.crudos : l.codigos)))];
  const { prefijoDe } = require("./codigos_experiencia.js");
  const hojas = new Set(lecturas.flatMap((l) => hojasDe(l.codigos)));
  return { estado, contratos: lista.length, o_mas: lista.length >= MAX_CONTRATOS, con_alguno: algunoH.length, con_alguno_o_mas: algunoH.length >= MAX_CONTRATOS,
    tope: MAX_CONTRATOS, codigos: leidos.codigos, crudos, crudos_hojas: crudos.filter((c) => hojas.has(prefijoDe(c))), crudos_otros: crudos.filter((c) => !hojas.has(prefijoDe(c))), dudas: [...dudas],
    exacta: ex ? { minimo: exacta.minimo, todos: exacta.todos, alcance_supuesto: exacta.alcance_supuesto, crudos: exacta.lectura && exacta.lectura.crudos ? exacta.lectura.crudos : exacta.prefijos } : null };
}

/* ¿LE ALCANZA LA EXPERIENCIA A ÉL SOLO? (27-sep-2026, R-02). La ficha del
   pliego, el dictamen y el vigía comparaban el MAYOR contrato con la cifra
   exigida y decían «no cumple» —y el dictamen, «no presentarse»— cuando el
   pliego deja sumar varios contratos y con dos o tres sí se llega. Aquí se
   juzga con la misma cota que el reparto (sus siete mayores del segmento 72,
   cada uno por su porcentaje) y la misma exigida (la menor entre la cifra
   leída y la tabla del pliego tipo con i contratos):
     si        → un solo contrato, por su porcentaje, llega a la cifra leída;
     revisar   → sumando contratos PODRÍA llegar (o no hay con qué negarlo):
                 el pliego dice cuántos se suman y de qué códigos;
     no        → ni con los siete mayores se llega: seguro;
     sin_dato  → el perfil no trae ni la lista ni el mayor contrato.
   Sin la lista, la cota es i veces el mayor contrato inscrito (vale para
   cualquier código: ningún contrato supera al mayor). Para NEGAR hacen falta
   el presupuesto y un tipo al que aplique la tabla (obra, interventoría,
   consultoría); la lista del 72 solo acota la obra (la interventoría y la
   consultoría se acreditan con otros códigos). Sin eso, nunca «no». */
/* CON LA TABLA LEÍDA DEL PLIEGO (`tabla`, lib/tabla_experiencia, 27-sep-2026): la
   exigida con i contratos es EXACTAMENTE la fila de la tabla por el presupuesto, no
   «la menor entre la cifra leída y la tabla del pliego tipo»: con la cifra de uno o
   dos contratos como `exigidaSMMLV`, el mínimo daría 75 % también con tres, y el
   pliego pide 120 %. */
function experienciaSola({ perfil, exigidaSMMLV, presupuestoSMMLV = null, tipoContrato = null, tabla = null }) {
  const exigida = exigidaSMMLV == null ? null : Number(exigidaSMMLV);
  const numero = (x) => { if (x == null || x === "") return null; const n = Number(x); return Number.isFinite(n) ? n : null; };
  /* UN CONSORCIO (revisión adversaria, 27-sep-2026): su `expSMMLV` es la SUMA de
     los mayores de cada integrante, no un contrato. Su lista es la unión de las
     listas de los integrantes (los siete mayores de todos) y su mayor contrato, el
     mayor de ellos; si a alguno le falta la lista, nunca «sí». */
  const integrantes = perfil && Array.isArray(perfil.integrantes) && perfil.integrantes.length ? perfil.integrantes.map((i) => i && i.perfil).filter(Boolean) : null;
  let a, mayorInscrito, listaCompleta = true;
  if (integrantes) {
    const listas = integrantes.map(lista);
    listaCompleta = listas.every((l) => l && l.length);
    a = listaCompleta ? listas.flat().sort((x, y) => y - x).slice(0, maxContratos([perfil], tipoContrato)) : null;
    const mayores = integrantes.map((x) => numero(x.expSMMLV)).filter((x) => x != null);
    mayorInscrito = numero(perfil.mayorContratoSMMLV) != null ? numero(perfil.mayorContratoSMMLV) : mayores.length ? Math.max(...mayores) : null;
  } else {
    a = lista(perfil);
    mayorInscrito = numero(perfil && perfil.expSMMLV);
  }
  const conLista = !!(a && a.length);
  if (!conLista && mayorInscrito == null) return { estado: "sin_dato", medida: null };
  if (exigida == null || !Number.isFinite(exigida)) return { estado: "si", medida: null };
  const t = String(tipoContrato || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const porLista = conLista && /obra/.test(t) && !/interventor|consultor/.test(t);
  const mayor = Math.max(mayorInscrito == null ? 0 : mayorInscrito, conLista ? a[0] : 0);
  const rup = perfil && Number.isInteger(perfil.contratosRup) && perfil.contratosRup > 0 ? perfil.contratosRup : null;
  /* el tope del pliego tipo según el RUP (cinco, seis con Mipyme, siete con mujeres: maxContratos) */
  const maxPT = maxContratos([perfil], tipoContrato);
  const tope = porLista ? Math.min(maxPT, a.length) : Math.min(maxPT, rup == null ? maxPT : rup);
  const cota = (i) => (porLista ? suma(a, i) : i * mayor);
  const medida = porLista ? "segmento72" : "mayor_inscrito";
  /* `uno` es el mayor contrato por su porcentaje si hay lista; si no, el inscrito
     tal cual. `cota` es siempre la de TODOS los contratos que se miran (una
     sola cifra, la que se muestra); `alcanza_con`, con cuántos se llega. */
  const uno = conLista ? a[0] : mayorInscrito;
  const base = { uno, uno_por_porcentaje: conLista, cota: Math.round(cota(tope) * 100) / 100, contratos: tope, medida };
  if (listaCompleta && uno >= exigida) return { estado: "si", ...base };
  const { proporcionDeTabla } = require("./tabla_experiencia.js");
  const conTabla = Array.isArray(tabla) && tabla.length > 0 && presupuestoSMMLV > 0;
  const puedeNegar = presupuestoSMMLV > 0 && (conTabla || proporcionExigida(1, tipoContrato) != null);
  const exigidaCon = (i) => (conTabla ? proporcionDeTabla(tabla, i) * presupuestoSMMLV : Math.min(exigida, proporcionExigida(i, tipoContrato) * presupuestoSMMLV));
  if (!puedeNegar) return { estado: "revisar", ...base, alcanza_con: null, motivo: "sin_tabla" };
  /* CUÁLES (5-nov-2026, plan «Detekta a otro nivel», proceso 3, opción a): con la lista, los que llegan con menos contratos
     son los i mayores (la lista va de mayor a menor). Solo se proponen: son cota superior —el pliego pide códigos que aquí
     no se miran— y no mueven el veredicto */
  for (let i = 1; i <= tope; i++) if (cota(i) >= exigidaCon(i)) return { estado: "revisar", ...base, alcanza_con: i, exigida: exigidaCon(i), motivo: "sumando", ...(porLista ? { cuales: a.slice(0, i) } : {}) };
  return { estado: "no", ...base, alcanza_con: null, exigida: exigidaCon(tope) };
}

/* EL CONSEJO CONGELADO FRENTE AL PLIEGO LEÍDO (revisión adversaria, 26-sep-2026).
   El consejo de socio del expediente se congela al guardar (sin pliego, con el
   segmento 72 entero) y no se reescribe: es sobre lo que el dueño decidió. Pero
   si DESPUÉS se leen los códigos del pliego y con ellos ese consejo no vale
   —«puede ir solo» cuando sus contratos con esos códigos no llegan, o un
   reparto que la regla de experiencia ya no permite—, se dice al lado, con la
   cifra, y se manda al recomendador con el pliego. Solo niega: si con los
   códigos no se puede medir, no dice nada. */
function consejoFrenteAlPliego({ recomendacion, dueno, socio = null, presupuestoSMMLV, exigidaSMMLV = null, tipoContrato = null, codigos = null }) {
  if (!recomendacion || !codigos || !Array.isArray(codigos.codigos) || !codigos.codigos.length) return null;
  const { listaLegible } = require("./codigos_experiencia.js");
  /* el texto dice la regla que DE VERDAD se aplicó (la exacta solo si hubo códigos
     por contrato para medirla; revisión adversaria) y, si se supuso el alcance, lo dice */
  const cualesDe = (ex) => (ex
    ? `los códigos que pide ${dondeDe(ex.lectura)} (${ex.todos ? "todos" : `al menos ${ex.minimo}`} en cada contrato: ${listaLegible(ex.lectura.crudos || ex.prefijos)})`
    : `los códigos que ${piden(codigos, "pide", "piden")} ${dondeCodigos(codigos)} (${listaLegible((codigos.lecturas || []).flatMap((x) => x.crudos || []))})`);
  const supuesto = (ex) => (ex && ex.alcance_supuesto ? ` ${SUPUESTO_CADA_CONTRATO}` : "");
  if (recomendacion.tipo === "solo") {
    const r = experienciaSoloPorCodigos({ perfil: dueno, presupuestoSMMLV, exigidaSMMLV, tipoContrato, codigos });
    if (!r || r.alcanza) return null;
    return { frase: `Ojo: con ${cualesDe(r.exacta)}, sus contratos suman como mucho ${salarios(r.aporta)} y se piden al menos ${salarios(r.exigida)}: solo, la experiencia no le alcanza.${supuesto(r.exacta)} Pida el reparto con el pliego leído en «¿Y con un socio?».`, tipo: "solo_sin_experiencia" };
  }
  const suya = recomendacion.reparto && Number.isFinite(Number(recomendacion.reparto.suya)) ? Number(recomendacion.reparto.suya) : null;
  if (!socio || suya == null) return null;
  const regla = reglaExperiencia({ dueno, socio, presupuestoSMMLV, exigidaSMMLV, tipoContrato, codigos });
  if (regla.medida !== "codigos" || experienciaPermite(regla, suya)) return null;
  const porque = regla.estado === "imposible" ? `ni con los ${EN_LETRAS[regla.tope_contratos] || "siete"} mayores contratos de los dos juntos se llega (${salarios(regla.maximo_juntos)} de ${salarios(regla.exigida)})`
    : regla.estado === "dueno_hasta_10" ? "usted no llega al 5 % de la experiencia exigida, y quien no aporta experiencia no puede pasar del 10 %"
      : `${socio.nombre} no llega al 5 % de la experiencia exigida, y quien no aporta experiencia no puede pasar del 10 %`;
  return { frase: `Ojo: con ${cualesDe(regla.exacta)}, el reparto sugerido (${suya} % usted) ya no cumple la regla de experiencia: ${porque}.${supuesto(regla.exacta)} Pida el reparto con el pliego leído en «¿Y con un socio?».`, tipo: "reparto_sin_experiencia", estado: regla.estado };
}

const experienciaPermite = (regla, suya) => {
  if (regla.estado === "sin_limite" || regla.estado === "sin_dato") return true;
  if (regla.estado === "socio_hasta_10") return 100 - suya <= 10;
  if (regla.estado === "dueno_hasta_10") return suya <= 10;
  return false;
};

/* ── LA CLÁUSULA DE PARTICIPACIÓN DEL PLIEGO (26-sep-2026, encargo C) ──
   Las lee lib/participacion y las junta lib/documentos_proceso.participacionDe.
   Encargo del dueño: «lo importante es no quedar inhabilitado por error tuyo,
   eso jamás debería ocurrir». Aquí el error caro es el FALSO POSITIVO (recomendar
   un reparto que el pliego rechaza), así que cada duda se resuelve hacia el lado
   estricto y se dice:
     · quién aporta la experiencia sale de la regla 50/5/10 (`posibles`): los dos,
       solo el dueño (la socia ≤ 10 %) o solo la socia (el dueño ≤ 10 %). Un
       reparto vale si ALGUNA de esas maneras cumple TODAS las cláusulas;
     · si no se sabe quién puede aportar (regla sin dato), la cláusula se exige a
       LOS DOS, que es lo que la cumple con cualquier manera de aportar;
     · «quien aporte la mayor experiencia»: con los dos aportando no se sabe cuál
       aporta más, así que se exige a los dos;
     · «el de mayor participación acredita la experiencia»: ese la tiene que
       cubrir SOLO (con los dos aportando, ninguno la acredita entera);
     · «mayoritaria» sin cifra es MÁS de la mitad: 50/50 no la cumple;
     · «otro» (una sucursal en Cali, una regla que no encaja) no se aplica: va
       como aviso con su cita, y la recomendación queda por verificar. */
const umbralOk = (c, v) => (c.mayoritaria ? v > 50 : c.porcentaje == null ? true : c.estricto ? v > Number(c.porcentaje) : v >= Number(c.porcentaje));
function clausulaCumple(c, suya, conf) {
  const d = suya, so = 100 - suya;
  // conf: {dueno, socio} = aporta experiencia (true/false) o null si no se sabe
  const aportan = [conf.dueno !== false ? d : null, conf.socio !== false ? so : null].filter((x) => x != null);
  const conocido = conf.dueno != null && conf.socio != null;
  switch (c.forma) {
    case "cada_integrante": return umbralOk(c, d) && umbralOk(c, so);
    case "uno_al_menos": return umbralOk(c, Math.max(d, so));
    // «el líder con al menos el 60 %» trae cifra y manda la cifra (revisión adversaria); sin ella, más de la mitad
    case "lider_mayoria": return c.porcentaje != null && !c.mayoritaria ? umbralOk(c, Math.max(d, so)) : Math.max(d, so) > 50;
    case "aporta_experiencia": return aportan.every((v) => umbralOk(c, v));
    case "unico_aportante": return conocido && aportan.length === 2 ? true : aportan.every((v) => umbralOk(c, v));
    case "mayor_experiencia": return aportan.every((v) => umbralOk(c, v));
    case "mayor_participacion": {
      if (d === so) return false; // con 50/50 no hay «el de mayor participación»
      const mayorEsDueno = d > so;
      const cubreSolo = conocido && (mayorEsDueno ? conf.dueno && !conf.socio : conf.socio && !conf.dueno);
      return cubreSolo && umbralOk(c, Math.max(d, so));
    }
    default: return true; // «otro»: aviso con cita, no se aplica
  }
}
/* las maneras de aportar la experiencia que la regla 50/5/10 deja en ESTE reparto */
function manerasDeAportar(regla, suya) {
  const p = regla && regla.posibles;
  if (!p) return [{ dueno: null, socio: null }];
  const m = [];
  if (p.ambos) m.push({ dueno: true, socio: true });
  if (p.solo_dueno && 100 - suya <= 10) m.push({ dueno: true, socio: false });
  if (p.solo_socio && suya <= 10) m.push({ dueno: false, socio: true });
  return m;
}
/* las maneras que la experiencia permite, SIN el tope del 10 % para quien no aporta */
function manerasSinTope(regla) {
  const p = regla && regla.posibles;
  if (!p) return [{ dueno: null, socio: null }];
  return [p.ambos && { dueno: true, socio: true }, p.solo_dueno && { dueno: true, socio: false }, p.solo_socio && { dueno: false, socio: true }].filter(Boolean);
}
/* las maneras de aportar que cumplen TODAS las cláusulas en este reparto */
function manerasValidas(clausulas, regla, suya) {
  const aplicables = (clausulas || []).filter((c) => c.forma !== "otro");
  return manerasDeAportar(regla, suya).filter((conf) => aplicables.every((c) => clausulaCumple(c, suya, conf)));
}
/** La primera cláusula que ningún modo de aportar cumple con este reparto, o null. */
function clausulaQueFalla(clausulas, regla, suya) {
  const aplicables = (clausulas || []).filter((c) => c.forma !== "otro");
  if (!aplicables.length) return null;
  const maneras = manerasDeAportar(regla, suya);
  if (maneras.some((conf) => aplicables.every((c) => clausulaCumple(c, suya, conf)))) return null;
  // para el mensaje: la que falla con la manera más favorable (la primera que falla en todas)
  return aplicables.find((c) => maneras.every((conf) => !clausulaCumple(c, suya, conf))) || aplicables[0];
}

/* ── EL SIMULACRO: CADA CLÁUSULA CONTRA UN REPARTO DADO (PLAN_X20, tanda 4, 11-nov-2026) ──
   La frontera dice el MEJOR reparto; el simulacro juzga EL QUE USTED VA A FIRMAR (o el que ya firmó: un
   consorcio fijo). El caso que lo pidió: «Consorcio Infraestructura Atenea HGR» a la Universidad Pedagógica,
   Helder 65 % y Génesis 35 %, con la experiencia acreditada solo por Génesis; los términos pedían «el (los)
   integrante(s) que acredite(n) la experiencia debe(n) contar con una participación mínima del cuarenta (40)%»
   (numeral 4.2.2.2, pág. 27) y la oferta quedó NO HABILITADA. Las MISMAS `clausulaCumple` y `manerasDeAportar`
   de la frontera: ninguna regla nueva. Por cláusula: «no_cumple» si ninguna manera de aportar la experiencia que
   el reparto deja la cumple, «cumple» si todas, «depende» si solo algunas (y se dice cuáles). */
const NOMBRES_SIN_DECIR = ["el primer integrante", "el segundo integrante"];
/* el juicio, sin redactar: con cuáles de las maneras de aportar la experiencia que el reparto deja se cumple cada cláusula */
function juzgarClausulas(clausulas, regla, s) {
  const maneras = manerasDeAportar(regla, s);
  return (clausulas || []).filter((c) => c && c.forma && c.forma !== "otro").map((c) => {
    const ok = maneras.filter((conf) => clausulaCumple(c, s, conf));
    return { c, ok, estado: !maneras.length ? "sin_manera" : !ok.length ? "no_cumple" : ok.length === maneras.length ? "cumple" : "depende" };
  });
}
const repartoLegible = (s) => `${numPct(s)}/${numPct(100 - s)}`;
const loQuePide = (c) => { const t = fraseClausula(c).replace(/\.$/, ""); return `${t.charAt(0).toLowerCase()}${t.slice(1)}`; };
const enSuFicha = (c) => ({ cita: c.cita || null, pagina: c.pagina ?? null, documento: c.documento || null });
/* «cumple solo si la experiencia la aporta solo Helder». Un reparto deja a lo sumo dos maneras de aportarla (los dos, o el que
   tiene el 90 % o más): si unas la cumplen y otras no, la que la cumple es una */
const soloSiLaAporta = ([{ dueno, socio }], nombres) => `cumple solo si la experiencia la ${dueno && socio ? "aportan los dos" : `aporta solo ${nombres[dueno ? 0 : 1]}`}`;
function clausulasEnReparto({ clausulas, regla = null, suya, nombres = NOMBRES_SIN_DECIR } = {}) {
  const s = Number(suya);
  if (!Number.isFinite(s) || s <= 0 || s >= 100) return [];
  const juicios = juzgarClausulas(clausulas, regla, s);
  const reparto = repartoLegible(s);
  /* SIN NINGUNA MANERA DE APORTAR LA EXPERIENCIA (revisión adversaria del 11-nov-2026): con la regla «solo X aporta»
     y quien no aporta por encima del 10 %, el reparto falla por la REGLA DE EXPERIENCIA del pliego tipo, no por cada
     cláusula; marcarlas todas «no cumple» daba razones falsas en rojo. Se dice una vez, como «revisar» (la regla
     50/5/10 es del pliego tipo, y este pliego puede no serlo), y las cláusulas no se juzgan. */
  if (juicios.some((j) => j.estado === "sin_manera")) {
    return [{ forma: "regla_experiencia", porcentaje: null, estado: "revisar", cita: null, pagina: null, documento: null,
      frase: `Con ${reparto}, si el pliego reparte la experiencia como el pliego tipo, no hay forma de cumplir: quien no aporta experiencia puede tener a lo sumo el 10 %. Revise cómo reparte la experiencia este pliego antes de fijar el reparto.` }];
  }
  return juicios.map(({ c, ok, estado }) => {
    const pide = loQuePide(c);
    const frase = estado === "no_cumple"
      ? `Con ${reparto} no cumple: ${pide}${c.forma === "aporta_experiencia" || c.forma === "unico_aportante" || c.forma === "mayor_experiencia"
        ? ` (${nombres[0]} tendría el ${numPct(s)} % y ${nombres[1]} el ${numPct(100 - s)} %)` : ""}. Así la oferta queda no habilitada.`
      : estado === "cumple" ? `Con ${reparto} cumple: ${pide}.` : `Con ${reparto} ${soloSiLaAporta(ok, nombres)}: ${pide}.`;
    return { forma: c.forma, porcentaje: c.porcentaje ?? null, estado, frase, ...enSuFicha(c) };
  });
}
/* CADA CLÁUSULA CON LOS DOS SALARIOS (27-dic-2026). Si el proceso cruza el 1 de enero, quién puede aportar la experiencia
   puede depender de cuál use la entidad, y con eso la respuesta de una cláusula. Se juzga con cada uno y se compara LO QUE SE
   CONTESTA, cláusula por cláusula: comparar la regla avisaba de cláusulas que se cumplen con los dos y callaba en las que no.
   Contestan lo mismo si «no cumple» con el que menos pide (con el otro, tampoco); o si con el que más pide también queda una
   manera de cumplirla: lo que vale con él vale con el otro, así que es la misma («solo si la aporta X» sigue siendo verdad
   cuando X es la única que queda). Si no, la cláusula ni se afirma ni se niega: «revisar», con lo que contesta cada salario.
   `regla` y `exigente`, de reglaConLosDosAnios. */
function clausulasConLosDosAnios({ exigente = null, salarios = null, ...datos }) {
  const con = clausulasEnReparto(datos), { regla, clausulas, nombres = NOMBRES_SIN_DECIR } = datos, s = Number(datos.suya);
  if (!con.length || !exigente) return con;
  // con el que más pide la experiencia de los dos puede no alcanzar de ninguna manera, y eso la cláusula sola no lo dice
  const noAlcanza = exigente.estado === "imposible" && regla.estado !== "imposible";
  const mas = juzgarClausulas(clausulas, exigente, s);
  const corto = ({ estado, ok }) => (estado === "cumple" ? "cumple" : estado === "depende" ? soloSiLaAporta(ok, nombres) : estado === "no_cumple" ? "no cumple"
    : "no hay cómo repartir la experiencia (quien no la aporta puede tener a lo sumo el 10 %)");
  return juzgarClausulas(clausulas, regla, s).map((a, i) => {
    const b = mas[i];
    if (!a.ok.length || (!noAlcanza && b.ok.length)) return con[i];
    return { forma: a.c.forma, porcentaje: a.c.porcentaje ?? null, estado: "revisar", cambia_con_el_anio: true, ...enSuFicha(a.c),
      frase: `Con ${repartoLegible(s)} depende del salario mínimo con que la entidad pase el presupuesto: con el de ${salarios.cierre.anio_usado}, ${corto(a)}; con el de ${salarios.publicacion.anio_usado}, ${noAlcanza ? "la experiencia de los dos no alcanza" : corto(b)}. Lo que pide: ${loQuePide(a.c)}.` };
  }).filter(Boolean);
}
const numPct = (x) => String(Math.round(Number(x) * 100) / 100).replace(".", ",");

/* ── LOS INDICADORES FINANCIEROS CON LAS TRES FÓRMULAS (26-sep-2026) ──
   El pliego tipo suma los balances y ahí el reparto no mueve nada; pero 38 de
   241 pliegos ponderan los componentes y 8 los índices, y el lector acierta la
   fórmula en 131 de 140 pliegos donde afirma una (medido contra la cosecha del
   25-sep; 130 de 141 antes de la revisión adversaria): un 6 % de error que el dueño no acepta («jamás»). Por eso un reparto
   se recomienda solo si cumple con LAS TRES fórmulas, y si la del pliego tipo
   dejaría quedarse con más, se dice aparte, con la cita de lo que se leyó. Las
   cifras las calcula `lib/perfiles.derivarPlural` (la misma que el simulador) y
   las compara `lib/diff.cumpleRequisito` (la misma que la ficha del pliego). */
const METODOS_TODOS = ["suma_componentes", "componentes_ponderados", "indices_ponderados"];
/* `integrantes`: [{perfil, perfilId, participacion (fracción)}], la forma de derivarPlural */
function financieroDe(integrantes, metodo) {
  return derivarPlural(integrantes, { metodoIndicadores: metodo });
}
function financieroCon(dueno, socio, suya, metodo) {
  return financieroDe([
    { perfil: dueno, perfilId: dueno.id, participacion: suya / 100 },
    { perfil: socio, perfilId: socio.id, participacion: (100 - suya) / 100 },
  ], metodo);
}
/* requisitos: [{clave, titulo, campo, sentido, exige_valor}] ya con cifra del pliego;
   un requisito puede traer `juzgar(valor)` propio (el capital de trabajo cuya fórmula
   depende del anticipo lo juzga lib/capital_trabajo) en vez de la comparación simple */
/* `cumpleRequisito` llega de quien llama (lib/consorcio, con el de lib/diff):
   este módulo está en la cadena de lib/filtros y lib/diff arrastra apu/, que
   esa cadena no carga (la cerca de tests/e2e.js, «NO HAY CICLO DE REQUIRES») */
/* Una razón SIN DIVISOR (nadie debe intereses, nadie tiene pasivo corriente) no
   es «sin dato» ni «cumple»: la decide lib/perfiles.veredictoIndeterminado con la
   utilidad operacional de la MISMA fórmula (Documento Tipo LP v4, num. 3.6). */
function juicioFinancieroDe(requisitos, integrantes, metodos, cumpleRequisito) {
  const fallas = [], sinDato = [], resultados = [];
  for (const metodo of metodos) {
    const plural = financieroDe(integrantes, metodo);
    for (const r of requisitos) {
      const valor = plural[r.campo];
      const sinDivisor = valor == null && plural.habilitadoSinDivisor ? plural.habilitadoSinDivisor[r.campo] || null : null;
      const v = sinDivisor || (typeof r.juzgar === "function" ? r.juzgar(valor) : cumpleRequisito({ sentido: r.sentido }, valor, r.exige_valor));
      resultados.push({ ...r, metodo, valor, estado: v, indeterminado: !!sinDivisor, faltaBalanceDe: plural.indicadoresFaltaBalanceDe || [] });
      if (v === "no") fallas.push({ ...r, metodo, valor });
      else if (v === "sin_dato") sinDato.push({ ...r, metodo });
    }
  }
  return { fallas, sinDato, resultados };
}
function juicioFinanciero(requisitos, dueno, socio, suya, metodos, cumpleRequisito) {
  return juicioFinancieroDe(requisitos, [
    { perfil: dueno, perfilId: dueno.id, participacion: suya / 100 },
    { perfil: socio, perfilId: socio.id, participacion: (100 - suya) / 100 },
  ], metodos, cumpleRequisito);
}

/* ══════════ LA CASILLA DEL CONSORCIO CON LA FÓRMULA DEL PLIEGO (27-sep-2026, N21) ══════════
   La ficha «Lo que fija el pliego» de Mis procesos juzgaba los indicadores del
   consorcio con la cifra del perfil plural, que se calcula SUMANDO los balances
   (el pliego tipo). Con Helder + Génesis al 50/50 el capital de trabajo salía
   «cumple» con 936.199.572 frente a 600 millones en un pliego que DICE que
   pondera por la participación, donde son 468.099.786 (reproducido). Regla, la
   misma que el dueño fijó para el reparto (arriba, «LOS INDICADORES»):
     · si el pliego leído DECLARA la fórmula del plural (una sola, sin
       contradicción), la casilla juzga con ESA, con la participación declarada;
     · si no la declara, no se leyó o se contradice, «cumple» solo si cumple con
       LAS TRES; si con alguna no llega, «revisar» diciendo con cuál; «no cumple»
       solo si no llega con ninguna;
     · jamás «cumple» sumando sin más.
   No compara nada por su cuenta: el juicio es `juicioFinancieroDe` (el del
   reparto) con el juez que llega de quien llama (lib/diff.cumpleRequisito) o la
   `juzgar` del requisito. `perfil` es el plural (lib/perfiles.derivarPlural, con
   sus `integrantes`); `fmt(valor)` pinta la cifra. Devuelve null si el perfil no
   es un plural con integrantes (una empresa sola se juzga como siempre). */
const ESTADO_METODO = Object.freeze({ si: "cumple", no: "no llega", revisar: "queda por confirmar", sin_dato: "sin cifra" });
/* las cláusulas de participación que se pueden aplicar a un reparto SIN saber quién aporta la
   experiencia: «cada integrante con al menos el X %», «uno al menos con el X %» y la del líder.
   Las que dependen de quién acredita la experiencia no descartan repartos aquí: se miran en
   «¿Y con un socio?», que sí conoce la experiencia de cada uno. */
const FORMAS_REPARTO_FIJO = new Set(["cada_integrante", "uno_al_menos", "lider_mayoria"]);
function casillaFinancieraPlural({ perfil, campo, sentido = "min", exige = null, juzgar = null, metodoLeido = null, cumpleRequisito = null, fmt = (v) => String(v), clausulas = null }) {
  if (!perfil || !perfil.plural || !Array.isArray(perfil.integrantes) || perfil.integrantes.length < 2 || !campo) return null;
  const leido = metodoLeido && METODOS_TODOS.includes(metodoLeido.metodo) ? metodoLeido : null;
  const metodos = leido ? [leido.metodo] : METODOS_TODOS;
  const juez = typeof cumpleRequisito === "function" ? cumpleRequisito : null;
  if (!juez && typeof juzgar !== "function") return null;
  const { resultados } = juicioFinancieroDe([{ campo, sentido, exige_valor: exige, ...(typeof juzgar === "function" ? { juzgar } : {}) }], perfil.integrantes, metodos, juez || (() => "sin_dato"));
  const estados = resultados.map((x) => x.estado);
  let estado = estados.every((e) => e === "si") ? "si" : estados.every((e) => e === "no") ? "no" : estados.every((e) => e === "sin_dato") ? "sin_dato" : "revisar";
  /* LA PARTICIPACIÓN SUPUESTA NO NIEGA (revisión adversaria, 28-sep-2026). El consorcio fijo
     Helder + Génesis va al 50/50 porque la aplicación lo ASUME, no porque ustedes lo hayan
     pactado: con un pliego que pondera, «no llega al 50/50» dicho en rojo escondía un
     proceso que con otro reparto sí se alcanza —en la guía cuesta el falso negativo—. Se
     barre la parte del primero de 1 a 99 con la MISMA fórmula: si algún reparto llega,
     «queda por confirmar» diciendo con cuáles; «no llega» solo si no llega con ninguno.
     Sin fórmula leída se barre con las dos que ponderan (la suma no depende del reparto):
     con MENOS información no puede salir un juicio más negativo (segunda revisión, 28-sep).
     El barrido viaja también cuando cumple (`barrido_reparto`, solo con la fórmula leída):
     cada casilla tiene su rango y la guía los CRUZA, porque un reparto tiene que servir
     para todas a la vez (lib/guia_proceso.repartoComunDe). */
  const suponeReparto = perfil.participacionAsumida === true && perfil.integrantes.length === 2;
  /* LA PARTICIPACIÓN MÍNIMA DEL PLIEGO (30-sep-2026, encargo del dueño): un reparto que el
     pliego prohíbe («cada integrante con al menos el 30 %») no «llega», aunque las cifras sí */
  /* Dos protecciones de la segunda revisión (30-sep-2026): (a) de cada forma manda la del documento
     de mayor prioridad —quien llama las pasa en ese orden (documentos_proceso.participacionDe)—: el
     proyecto de pliego con el 40 % no se suma al definitivo con el 30 %; (b) una cláusula que NINGÚN
     reparto cumple está mal leída (un tope máximo leído como mínimo) y no descarta nada: si no, la
     casilla quedaba en rojo por una lectura. */
  const formasVistas = new Set();
  const fijas = (Array.isArray(clausulas) ? clausulas : [])
    .filter((c) => c && FORMAS_REPARTO_FIJO.has(c.forma))
    .filter((c) => { if (formasVistas.has(c.forma)) return false; formasVistas.add(c.forma); return true; })
    .filter((c) => { for (let k = 1; k <= 99; k++) if (clausulaCumple(c, k, { dueno: null, socio: null })) return true; return false; });
  const permitido = (k) => fijas.every((c) => clausulaCumple(c, k, { dueno: null, socio: null }));
  const prohibidos = [];
  let barrido = null;
  if (suponeReparto && (!leido || leido.metodo !== "suma_componentes") && estado !== "sin_dato") {
    const metBarrido = leido ? metodos : METODOS_TODOS.filter((m) => m !== "suma_componentes");
    barrido = [];
    for (let k = 1; k <= 99; k++) {
      const otros = perfil.integrantes.map((x, i) => ({ ...x, participacion: (i === 0 ? k : 100 - k) / 100 }));
      const rs = juicioFinancieroDe([{ campo, sentido, exige_valor: exige, ...(typeof juzgar === "function" ? { juzgar } : {}) }], otros, metBarrido, juez || (() => "sin_dato")).resultados;
      if (rs.some((r) => r.estado === "si")) { if (permitido(k)) barrido.push(k); else prohibidos.push(k); }
    }
  }
  const lePide = fijas.length ? fijas.map((c) => fraseClausula(c).replace(/\.$/, "").toLowerCase()).join("; ") : "";
  /* el reparto que SUPONE la aplicación puede ser justo el que el pliego prohíbe («el líder con
     más de la mitad» descarta el 50/50): entonces «cumple» al 50/50 no vale, y se dice con qué
     repartos permitidos llega (o que con ninguno) */
  const supuestoK = suponeReparto ? Math.round(perfil.integrantes[0].participacion * 100) : null;
  const supuestoProhibido = !!(barrido && fijas.length && supuestoK != null && !permitido(supuestoK));
  const nombrePrimero = suponeReparto ? perfil.integrantes[0].perfil.nombre || "el primer integrante" : "";
  const notaPliego = supuestoProhibido && estado === "si"
    ? (barrido.length
      ? ` Pero el pliego no permite el ${supuestoK}/${100 - supuestoK} que supone la aplicación (${lePide}); si ${nombrePrimero} tuviera ${tramos(barrido)} de participación, sí llegaría.`
      : ` Pero el pliego no permite ese reparto (${lePide}), y con los repartos que permite no llega.`)
    : estado === "si" || !prohibidos.length ? ""
      : barrido && barrido.length ? ` Los demás repartos con los que llegaría no los permite el pliego (${lePide}).`
        : ` Llegaría si ${nombrePrimero} tuviera ${tramos(prohibidos)}, pero el pliego no lo permite (${lePide}).`;
  const estadoFinal = supuestoProhibido && estado === "si" ? (barrido.length ? "revisar" : "no") : null;
  const repartosQueLlegan = estado === "no" && barrido && barrido.length ? barrido : null;
  if (repartosQueLlegan) estado = "revisar";
  const primero = suponeReparto ? perfil.integrantes[0].perfil.nombre || "el primer integrante" : "";
  const cifra = (x) => (x.indeterminado ? "no se puede calcular" : x.valor == null ? "sin cifra" : fmt(x.valor));
  const laCifra = (x) => (x.indeterminado ? "la cifra del consorcio no se puede calcular" : x.valor == null ? "la aplicación no tiene la cifra del consorcio" : `la cifra del consorcio es ${fmt(x.valor)}`);
  /* la cifra que se enseña: la de la fórmula del pliego, o la del pliego tipo (suma) */
  const principal = resultados[0];
  const sinDivisor = resultados.find((x) => x.indeterminado);
  // el balance que falta solo se nombra donde dejó una cifra sin calcular (el capital de trabajo no sale del balance)
  const falta = [...new Set(resultados.filter((x) => x.valor == null && !x.indeterminado).flatMap((x) => x.faltaBalanceDe))];
  const notaDivisor = !sinDivisor ? ""
    : campo === "coberturaIntereses" ? ` El consorcio no tiene gastos de intereses: la cobertura no se puede calcular, y el pliego tipo la da por cumplida solo si la utilidad operacional del consorcio es igual o mayor a cero (${require("./perfiles.js").HABILITADO_SIN_DIVISOR_FUENTE}); ${sinDivisor.estado === "si" ? "lo es" : sinDivisor.estado === "no" ? "es negativa" : "la aplicación no la tiene"}.`
      : campo === "liquidez" ? ` El consorcio no tiene pasivo corriente: la liquidez no se puede calcular, y el pliego tipo lo da por habilitado (${require("./perfiles.js").HABILITADO_SIN_DIVISOR_FUENTE}).`
        : " Esta cifra no se puede calcular (habría que dividir por cero) y ningún pliego tipo dice cómo se juzga: confírmelo en el pliego.";
  /* la regla del pliego tipo para la razón sin divisor se cita como del PLIEGO TIPO: si este
     pliego trae otra fórmula para el consorcio, se manda a confirmar allí */
  const notaDivisorLeido = sinDivisor && leido && leido.metodo !== "suma_componentes" && (campo === "coberturaIntereses" || campo === "liquidez")
    ? " Este pliego calcula las cifras del consorcio con otra fórmula: confirme en él cómo juzga ese caso." : "";
  const notaFalta = falta.length ? ` Falta el balance de ${falta.join(" y ")} en el registro: sin él no se puede calcular.` : "";
  let texto;
  if (leido) {
    const como = `Con la fórmula que trae el pliego para un consorcio (${METODO_LLANO[leido.metodo]}, ${dondeDe(leido)})`;
    const cambia = leido.metodo !== "suma_componentes" ? " Con esta fórmula la parte que pone cada integrante sí cambia la cifra: pruebe otro reparto en «¿Y con un socio?»." : "";
    const alSupuesto = suponeReparto && leido.metodo !== "suma_componentes"
      ? ` al ${perfil.integrantes.map((x) => Math.round(x.participacion * 100)).join("/")} que supone la aplicación` : "";
    texto = repartosQueLlegan && repartosQueLlegan.length
      ? `${como},${alSupuesto} ${laCifra(principal)} y no llega; si ${primero} tuviera ${tramos(repartosQueLlegan)} de participación, sí llegaría. La participación la pactan ustedes: pruebe el reparto en «¿Y con un socio?»${fijas.length ? "" : " y confirme que el pliego lo permita"} antes de decidir.`
      : estado === "si" ? `${como},${alSupuesto} ${laCifra(principal)} y cumple.`
      : estado === "no" ? `${como},${alSupuesto} ${laCifra(principal)} y no llega${suponeReparto ? (prohibidos.length ? ", ni con ningún otro reparto que permita el pliego." : ", ni con ningún otro reparto entre los dos.") : `.${cambia}`}`
        : estado === "sin_dato" ? `${como}, la aplicación no puede calcular la cifra del consorcio.`
          : `${como}, ${laCifra(principal)} y ${ESTADO_METODO[principal.estado] || "queda por confirmar"}.`;
  } else {
    // las fórmulas que dan la MISMA cifra y el mismo juicio se dicen juntas
    const grupos = [];
    for (const x of resultados) {
      const g = grupos.find((y) => y.estado === x.estado && y.valor === x.valor && y.indeterminado === x.indeterminado);
      if (g) g.metodos.push(x.metodo); else grupos.push({ ...x, metodos: [x.metodo] });
    }
    // las dos que ponderan, si dan lo mismo (el capital de trabajo, el patrimonio), se nombran como una
    const nombre = (g) => (g.metodos.length === 2 && !g.metodos.includes("suma_componentes") ? "ponderando por la participación" : g.metodos.map((m) => METODO_LLANO[m]).join(" o "));
    const lista = grupos.map((g) => (g.valor == null && !g.indeterminado ? `${nombre(g)}, sin cifra` : `${nombre(g)}, ${cifra(g)}, ${ESTADO_METODO[g.estado] || "sin cifra"}`)).join("; ");
    const suma = `sumando los balances, como el pliego tipo, ${principal.indeterminado ? "no se puede calcular" : `es ${cifra(principal)}`}`;
    texto = repartosQueLlegan
      ? `En lo leído no está cómo calcula el pliego las cifras de un consorcio. Al ${perfil.integrantes.map((x) => Math.round(x.participacion * 100)).join("/")} que supone la aplicación no llega con ninguna de las fórmulas que usan los pliegos (${suma}); si ${primero} tuviera ${tramos(repartosQueLlegan)} de participación, con alguna de las que ponderan por la participación sí llegaría. Busque la fórmula en el capítulo financiero del pliego y pruebe el reparto en «¿Y con un socio?» antes de decidir.`
      : estado === "si" ? `Cumple con las tres fórmulas que usan los pliegos para un consorcio: ${suma}.`
      : estado === "no" ? `No llega con ninguna de las fórmulas que usan los pliegos para un consorcio: ${suma}.`
        : estado === "sin_dato" ? "La aplicación no puede calcular la cifra del consorcio con ninguna de las fórmulas que usan los pliegos."
          : `En lo leído no está cómo calcula el pliego las cifras de un consorcio, y el resultado depende de eso: ${lista}. Busque la fórmula en el capítulo financiero del pliego antes de decidir.`;
  }
  if (estadoFinal) estado = estadoFinal;
  /* TRES O MÁS INTEGRANTES CON REPARTO SUPUESTO (30-sep-2026, encargo del dueño). Hoy no existe
     ninguno —los consorcios a la medida llevan la participación que el usuario escribe, y el único
     supuesto es el fijo de dos—, pero si llega a existir, el barrido de arriba no lo cubre (solo
     barre dos). Entonces «no llega» al reparto supuesto no niega con un pliego que pondera o sin
     fórmula leída: queda en «queda por confirmar» y lo dice. En la guía cuesta el falso negativo. */
  const supuestoSinBarrer = perfil.participacionAsumida === true && perfil.integrantes.length > 2
    && (!leido || leido.metodo !== "suma_componentes") && estado === "no";
  if (supuestoSinBarrer) {
    estado = "revisar";
    texto = `${texto} El reparto entre los ${perfil.integrantes.length} integrantes lo supuso la aplicación, y con otro podría llegar: `
      + "la aplicación todavía no calcula qué repartos llegan en un consorcio de más de dos integrantes. Confírmelo con el reparto que pacten antes de decidir.";
  }
  return { estado, valor: principal.valor, metodo_leido: leido ? leido.metodo : null, metodos, ...(repartosQueLlegan || (estadoFinal === "revisar" && barrido.length) ? { repartos_que_llegan: repartosQueLlegan || barrido } : {}),
    ...(barrido && leido ? { barrido_reparto: barrido, integrante_barrido: primero } : {}), por_metodo: resultados.map((x) => ({ metodo: x.metodo, valor: x.valor, estado: x.estado, indeterminado: x.indeterminado })), texto: `${texto}${notaPliego}${notaDivisor}${notaDivisorLeido}${notaFalta}` };
}

const NOMBRE_FALLA = Object.freeze({ capacidad: "la capacidad de contratación", experiencia: "la regla de experiencia", participacion: "la participación mínima del pliego", financiero: "los indicadores financieros" });
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString("es-CO")}`;
const salarios = (n) => `${(Math.trunc(Number(n) * 100) / 100).toLocaleString("es-CO")} salarios mínimos`;

/* La FRONTERA. Barre la parte del dueño de 99 a 1 y se queda con la mayor que
   cumple lo que se puede medir; dice qué deja de cumplirse un punto más arriba.

   `crpc` es la CARGA REAL del proceso (sin anticipo supuesto). Un reparto se fija
   antes del cierre y no se puede cambiar después (C-695 de 2026), así que no se
   recomienda con el anticipo que el proceso NO publica: el umbral generoso de la
   puerta P2 (`crpcMinimo`, que supone el anticipo máximo para no esconder un
   proceso) solo da un aviso de «si el pliego trae anticipo, podría quedarse
   con más» (revisión adversaria del 25-sep-2026: con él recomendaba 99/1 donde
   la carga real pide 58/42). */
/* CON LOS DOS SALARIOS (27-dic-2026). `salarios`: los del proceso (lib/salario_minimo.salariosDelProceso);
   sin él, los de hoy. Si el proceso cruza el 1 de enero se busca la frontera con cada uno y se compara lo que
   el dueño leería. Se recomienda con el que más pide: ese reparto vale también con el otro. Solo si con ese no
   hay ninguno y con el otro sí, se recomienda con el otro, y la frase lo dice: ni un reparto que la entidad
   rechace sin avisar, ni un «ninguno» que depende del año (la revisión adversaria encontró ese «ninguno» donde
   el simulador de la misma pantalla decía «cumple»: se decidía mirando si la experiencia era imposible, y la
   que lo impedía era una cláusula del pliego). Sin reparto con ninguno de los dos se contesta con el que menos
   pide, que es con el que un «no» es seguro. */
function fronteraReparto({ salarios: delProceso = null, ...datos }) {
  const sal = delProceso || salariosDelProceso(null);
  const kCon = capacidadPorReparto({ ...datos, smmlv: sal.publicacion.salario }); // la misma para los dos: la capacidad va con el del pliego
  const { menosPide, masPide, cambia } = conLosDosSalarios(presupuestoEnSalarios(datos.presupuestoCOP, sal),
    (v) => fronteraCon({ ...datos, presupuestoSMMLV: v, kCon }), (f) => [f.suya_maxima, f.frase, f.avisos]);
  if (!cambia) return menosPide;
  const { publicacion: { anio_usado: masAnio }, cierre: { anio_usado: menosAnio } } = sal;
  const conElAnio = (f, aviso, { ojo = "", preguntar = true } = {}) => ({ ...f, frase: `${f.frase}${ojo}`, avisos: [...f.avisos, `${fraseDosSalarios(sal, { preguntar })} ${aviso}`], cambia_con_el_anio: true });
  if (masPide.suya_maxima != null) {
    return conElAnio(masPide, `Este reparto se midió con el de ${masAnio}, que pide más, y sirve también con el de ${menosAnio}${menosPide.suya_maxima > masPide.suya_maxima ? `; con ese podría quedarse hasta con el ${menosPide.suya_maxima} %` : ""}.`);
  }
  /* `solo_con_el_que_menos_pide`: hay reparto, pero depende de una respuesta de la entidad que todavía no se tiene. Quien lo lea no
     puede decir «con este socio, sí» (la lista lo decía sin la condición: lo encontró la segunda revisión adversaria). Y sin reparto con
     ninguno de los dos no se manda a preguntar: la respuesta no cambia nada. */
  return menosPide.suya_maxima != null
    ? conElAnio({ ...menosPide, solo_con_el_que_menos_pide: true }, `Este reparto se midió con el de ${menosAnio}, que pide menos.`, { ojo: ` Ojo: solo sirve si la entidad pasa el presupuesto con el salario mínimo de ${menosAnio}; con el de ${masAnio} no sirve ningún reparto.` })
    : conElAnio(menosPide, `Las cifras de aquí son con el de ${menosAnio}; con ninguno de los dos hay un reparto que sirva.`, { preguntar: false });
}
/* LA CAPACIDAD DE CADA REPARTO SE CALCULA UNA VEZ (28-dic-2026). La frontera prueba 99 repartos y vuelve sobre
   ellos varias veces, y al cruzar el 1 de enero lo hace con los dos salarios: era una quinta parte del tiempo de la
   suite (medido con el perfilador). Vive lo que dura una respuesta: nada se guarda entre dos preguntas. */
function capacidadPorReparto({ dueno, socio, presupuestoCOP, smmlv }) {
  const hechas = new Map();
  return (suya) => {
    if (!hechas.has(suya)) {
      hechas.set(suya, crp({ integrantes: [
        { perfil: dueno, perfilId: dueno.id, participacion: suya / 100 },
        { perfil: socio, perfilId: socio.id, participacion: (100 - suya) / 100 },
      ] }, presupuestoCOP, smmlv));
    }
    return hechas.get(suya);
  };
}
function fronteraCon({ dueno, socio, presupuestoCOP, presupuestoSMMLV, kCon, crpc = null, crpcMinimo = null, exigidaSMMLV = null, tipoContrato = null, pliego = null, capacidadNoExigida = null, tablaExperiencia = null }) {
  /* `capacidadNoExigida` (27-sep-2026, N19): la nota de lib/requisitos_ley cuando la
     ley NO pide capacidad de contratación a este proceso (interventoría,
     consultoría). Entonces la capacidad no ata el reparto: no se mide, y el aviso
     dice por qué en vez de «el proceso no publica presupuesto». La deciden los
     llamadores con la misma regla que la puerta P2. */
  /* `pliego` (opcional, solo con documentos leídos): {leidos, documentos,
     clausulas, metodo} de documentos_proceso.participacionDe, más
     `financieros`: los requisitos con cifra ([{clave, titulo, campo, sentido,
     exige_valor, documento, pagina, cita}]). Sin él, la recomendación es
     PROVISIONAL y lo dice. */
  /* una cláusula sin cifra que no es «mayoritaria» ni de líder no se puede aplicar:
     va como «otro» (aviso con su cita), jamás como «al menos el null %» cumplido */
  const clausulas = pliego && Array.isArray(pliego.clausulas)
    ? pliego.clausulas.map((c) => (c.forma !== "otro" && c.forma !== "lider_mayoria" && c.porcentaje == null && !c.mayoritaria ? { ...c, forma: "otro" } : c)) : null;
  /* documentos leídos con reglas viejas que faltan por volver a leer: lo leído
     se aplica, pero la recomendación sigue PROVISIONAL (revisión adversaria: un
     pliego viejo con «ninguno < 45 %» y un estudio previo nuevo sin cláusula
     daban «no se encontró» y 99/1) */
  const sinReleer = pliego && Number(pliego.sin_releer) > 0 ? Number(pliego.sin_releer) : 0;
  const completa = clausulas != null && !sinReleer;
  const financieros = pliego && Array.isArray(pliego.financieros) ? pliego.financieros : [];
  const regla = reglaExperiencia({ dueno, socio, presupuestoSMMLV, exigidaSMMLV, tipoContrato, codigos: pliego && pliego.codigos ? pliego.codigos : null, tabla: tablaExperiencia });
  const midenK = !capacidadNoExigida && crpc != null && presupuestoCOP > 0;
  const kSinDato = midenK && kCon(50) == null;
  const kOk = (s, umbral) => !midenK || kSinDato || kCon(s) >= umbral;
  /* un requisito financiero que falla con TODO reparto (con alguna fórmula) no
     es una restricción del reparto: ningún porcentaje lo arregla, y va aparte */
  const juez = pliego && typeof pliego.cumpleRequisito === "function" ? pliego.cumpleRequisito : null;
  // sin el juez de lib/diff no se juzga nada financiero (jamás una comparación propia)
  const reqFin = juez ? financieros.filter((r) => r && r.campo && Number.isFinite(Number(r.exige_valor))) : [];
  const finEn = (s, metodos = METODOS_TODOS) => juicioFinanciero(reqFin, dueno, socio, s, metodos, juez);
  const siempreEnRojo = [];
  for (const r of reqFin) for (const metodo of METODOS_TODOS) {
    let alguno = false;
    for (let s = 1; s <= 99 && !alguno; s++) alguno = !juicioFinanciero([r], dueno, socio, s, [metodo], juez).fallas.length;
    if (!alguno) siempreEnRojo.push({ ...r, metodo });
  }
  const esSiempre = (x) => siempreEnRojo.some((y) => y.clave === x.clave && y.metodo === x.metodo);
  /* la fórmula que el pliego DICE (una sola, sin contradicción): si con ella un
     requisito falla con todo reparto, eso no es hipotético — el consorcio no
     queda habilitado, y se dice con su cita (revisión adversaria) */
  const metodoLeido = pliego && pliego.metodo && pliego.metodo.metodo ? pliego.metodo.metodo : null;
  const rojoLeido = metodoLeido ? siempreEnRojo.filter((r) => r.metodo === metodoLeido) : [];
  const fallasEn = (s, umbral = crpc, metodos = METODOS_TODOS) => {
    const f = [];
    if (!kOk(s, umbral)) f.push({ clave: "capacidad", k: kCon(s), crpc: umbral });
    if (!experienciaPermite(regla, s)) f.push({ clave: "experiencia", regla: regla.estado });
    const c = clausulaQueFalla(clausulas, regla, s);
    if (c) {
      // ¿la cumpliría alguna manera de aportar si no existiera el tope del 10 % a quien no aporta?
      const aplicables = clausulas.filter((x) => x.forma !== "otro");
      const por10 = !!(regla && regla.posibles) && manerasSinTope(regla).some((conf) => aplicables.every((x) => clausulaCumple(x, s, conf)));
      f.push({ clave: "participacion", clausula: c, por10 });
    }
    const fin = reqFin.length ? finEn(s, metodos).fallas.filter((x) => !esSiempre(x)) : [];
    if (fin.length) f.push({ clave: "financiero", fallas: fin });
    return f;
  };
  const validos = [];
  for (let s = 99; s >= 1; s--) if (!fallasEn(s).length) validos.push(s);
  const nadaMedido = (!midenK || kSinDato) && (regla.estado === "sin_dato" || regla.estado === "sin_limite") && !(clausulas && clausulas.some((c) => c.forma !== "otro")) && !reqFin.length;
  let suya = validos.length && !(nadaMedido && regla.estado === "sin_dato") ? validos[0] : null;
  const kEnSuya = suya != null && midenK && !kSinDato ? kCon(suya) : null;
  /* ¿qué manera de aportar la experiencia supone el reparto recomendado? Si los
     dos podrían aportar pero con este reparto solo vale que aporte uno, se dice:
     a 99/1, «quien aporte experiencia ≥ 40 %» solo se cumple si la socia NO pone
     contratos (revisión adversaria) */
  let soloAporta = null;
  if (suya != null && regla.posibles && regla.posibles.ambos && clausulas && clausulas.some((c) => c.forma !== "otro")) {
    const v = manerasValidas(clausulas, regla, suya);
    if (v.length && !v.some((x) => x.dueno && x.socio)) soloAporta = v.every((x) => x.dueno && !x.socio) ? "dueno" : v.every((x) => x.socio && !x.dueno) ? "socio" : null;
  }
  const deja = suya != null && suya < 99 ? fallasEn(suya + 1) : [];
  // ¿el conjunto válido tiene huecos por debajo de la recomendada? (la K no es monótona en el reparto)
  const hueco = [];
  if (suya != null) for (let s = suya - 1; s >= 1; s--) if (fallasEn(s).length) hueco.push(s);
  // con el anticipo supuesto por la puerta P2, ¿cuánto se podría quedar?
  let suyaConAnticipo = null;
  if (midenK && !kSinDato && crpcMinimo != null && crpcMinimo < crpc) {
    for (let s = 99; s >= 1; s--) if (!fallasEn(s, crpcMinimo).length) { suyaConAnticipo = s; break; }
  }
  /* con la fórmula del pliego tipo (sin ponderar), ¿cuánto se podría quedar? */
  let suyaSinPonderar = null;
  if (reqFin.length) for (let s = 99; s >= 1; s--) if (!fallasEn(s, crpc, ["suma_componentes"]).length) { suyaSinPonderar = s; break; }
  const unos = [...Array(99).keys()].map((x) => x + 1);
  /* ¿qué familia de reglas NO se cumple con NINGÚN reparto, por sí sola? */
  const familiaImposible = suya != null ? null
    : clausulas && unos.every((x) => clausulaQueFalla(clausulas, regla, x)) && regla.estado !== "imposible" ? "participacion"
      : reqFin.length && unos.every((x) => finEn(x).fallas.some((y) => !esSiempre(y))) ? "financiero" : null;
  const familias = suya == null ? [...new Set(unos.flatMap((x) => fallasEn(x).map((y) => y.clave)))] : [];
  const choque = suya == null && validos.length === 0 && regla.estado !== "imposible" && !familiaImposible
    && unos.some((x) => kOk(x, crpc)) && unos.some((x) => experienciaPermite(regla, x));
  return {
    suya_maxima: suya,
    del_socio: suya == null ? null : 100 - suya,
    capacidad: midenK ? { crpc, crpc_con_anticipo_supuesto: crpcMinimo, k_en_la_recomendada: kEnSuya, k_sin_dato: kSinDato }
      : { crpc: null, no_exigida: !!capacidadNoExigida, motivo: capacidadNoExigida || "sin presupuesto no hay capacidad que medir" },
    experiencia: regla,
    deja_en: suya != null && suya < 99 ? { suya: suya + 1, del_socio: 99 - suya, por: deja } : null,
    participacion: clausulas == null ? { leida: false } : { leida: completa, documentos_leidos: pliego.leidos || 0, sin_releer: sinReleer, clausulas, solo_aporta: soloAporta },
    financiero: reqFin.length ? { metodos: METODOS_TODOS, metodo_leido: pliego && pliego.metodo ? pliego.metodo : null, en_rojo_con_cualquier_reparto: siempreEnRojo, en_rojo_con_la_formula_del_pliego: rojoLeido, suya_sin_ponderar: suyaSinPonderar } : null,
    frase: fraseFrontera({ suya, deja, regla, socio, kEnSuya, crpc, midenK, choque, nadaMedido, validos, familiaImposible, clausulas, primeraFallaCon: (x) => fallasEn(x), familias, rojoLeido, metodoLeido: pliego ? pliego.metodo : null }),
    avisos: avisosDe({ regla, midenK, kSinDato, capacidadNoExigida, hueco, suya, suyaConAnticipo, pliego, clausulas, suyaSinPonderar, completa, sinReleer, soloAporta, socio,
      sinDatoFin: suya != null && reqFin.length ? finEn(suya).sinDato : [],
      financiero: reqFin.length ? { metodo_leido: pliego && pliego.metodo ? pliego.metodo : null, en_rojo_con_cualquier_reparto: siempreEnRojo, rojoLeido } : null }),
  };
}

/* Lo que la frontera NO puede medir, dicho siempre junto a ella: un reparto
   recomendado sin estas dos frases sería un «sí cumple» que nadie verificó. */
const AVISO_MINIMO = "El pliego tipo no fija un porcentaje mínimo de participación, pero algunos pliegos sí (21 de 241 leídos, del 10 % al 70 %; el más común, 30 %): léalo antes de acordar el reparto.";
const AVISO_CODIGOS = "La experiencia se midió con los siete mayores contratos de construcción de cada uno: verifique en el pliego que los que aporte cada uno sean de los códigos que pide.";
/* De dónde salen los códigos: un documento con su página, o «los documentos
   del proceso» si la unión junta varios (revisión adversaria: el aviso atribuía
   al pliego la regla de un estudio previo). */
function dondeCodigos(c) {
  const ls = (c && c.lecturas) || [];
  const docs = [...new Set(ls.map((l) => l.documento || "el pliego"))];
  return docs.length > 1 ? "los documentos del proceso" : dondeDe(ls[0] || {});
}
/* el verbo concuerda con quien pide: «el documento … pide», «los documentos … piden» */
const piden = (c, uno, varios) => (dondeCodigos(c) === "los documentos del proceso" ? varios : uno);
/* «que tienen alguno de los códigos que pide X» o, con la regla exacta, «que tienen al
   menos 4 de los códigos que pide Y» (la lista y el documento de ESA lectura) */
function queTienen(regla) {
  const ex = regla && regla.exacta;
  if (ex) return `que tienen ${ex.todos ? "todos" : `al menos ${ex.minimo} de`} los códigos que pide ${dondeDe(ex.lectura)}`;
  return `que tienen alguno de los códigos que ${piden(regla.codigos, "pide", "piden")} ${dondeCodigos(regla.codigos)}`;
}
/* lo que hay que verificar, con la regla que PIDE el pliego aunque no se haya podido
   medir (revisión adversaria: con «al menos 3 en cada contrato» decía «alguno») */
function reglaParaVerificar(c) {
  const ex = reglaExacta(c);
  if (!ex) return { cuantos: "alguno de", cada: "" };
  return { cuantos: ex.todos ? "todos" : `al menos ${ex.minimo} de`, cada: " en cada contrato" };
}
/* lo que se supuso sobre el alcance, dicho (decisión del dueño: ante la duda, lo estricto) */
const SUPUESTO_CADA_CONTRATO = "El pliego no aclara si es en cada contrato o entre todos los contratos: se tomó en cada contrato, que es lo más exigente; si es entre todos, cada uno podría aportar más.";
/* El aviso de los códigos cuando el pliego los trae y se midieron con ellos, o
   cuando los trae y no se pudieron medir (el índice no es del mismo certificado). */
function avisoCodigos(regla) {
  const c = regla && regla.codigos;
  if (!c || !c.lecturas || !c.lecturas.length) return AVISO_CODIGOS;
  const { listaLegible } = require("./codigos_experiencia.js");
  const donde = dondeCodigos(c);
  const leidas = listaLegible(c.lecturas.flatMap((x) => x.crudos));
  if (regla.medida !== "codigos" && (c.incompleta || (regla.desconocidas && regla.desconocidas.length))) {
    const sosp = regla.sospechosas || [];
    const porque = c.incompleta ? "la tabla pudo quedar cortada (un salto de página o una errata en medio)"
      : sosp.length ? `${sosp.length === 1 ? "un código no parece bien leído" : "algunos códigos no parecen bien leídos"} (${sosp.join(", ")}: ninguna de las empresas los tiene)`
        : `${regla.desconocidas.length === 1 ? "uno de sus códigos no lo tiene" : "algunos de sus códigos no los tiene"} ninguna de las empresas (${regla.desconocidas.join(", ")}), y con eso la aplicación no puede asegurar que leyó la tabla entera: por prudencia no la usa para medir`;
    return `${mayus(donde)} ${piden(c, "trae", "traen")} una tabla de códigos para la experiencia (la aplicación leyó ${leidas}), pero ${porque}. Por eso la experiencia se midió con los siete mayores contratos de construcción de cada uno: verifique en esa tabla que los que aporte cada uno tengan ${reglaParaVerificar(c).cuantos} esos códigos${reglaParaVerificar(c).cada}.`;
  }
  if (regla.medida !== "codigos") {
    return `${mayus(donde)} ${piden(c, "pide", "piden")} ${c.solo_segmento ? `experiencia en el segmento ${c.codigos.join(", ")}` : `contratos con ${reglaParaVerificar(c).cuantos} estos códigos${reglaParaVerificar(c).cada}: ${listaLegible(c.lecturas.flatMap((x) => x.crudos))}`}, pero la aplicación no tiene por contrato el registro de proponente que está cargado para ${regla.sin_indice.join(" y ")} (es otro certificado). La experiencia se midió con los siete mayores contratos de construcción de cada uno: verifique que los que aporte cada uno tengan esos códigos.`;
  }
  const base = c.solo_segmento
    ? `La experiencia se midió con los siete mayores contratos de cada uno en el segmento ${c.codigos.join(", ")}, que es lo que ${piden(c, "pide", "piden")} ${donde}.`
    : regla.exacta
      ? `La experiencia se midió con los siete mayores contratos de cada uno ${queTienen(regla)} (${listaLegible(regla.exacta.lectura.crudos || regla.exacta.prefijos)}), en cada contrato.${regla.exacta.alcance_supuesto ? ` ${SUPUESTO_CADA_CONTRATO}` : ""}${regla.exacta.reglas > 1 ? " Los documentos del proceso piden más de una regla por contrato: se exigieron todas a la vez." : new Set(c.lecturas.map((l) => `${l.regla}|${l.n}|${[...(l.codigos || [])].sort().join(",")}`)).size > 1 ? " Los documentos del proceso no piden lo mismo: se tomó lo más exigente." : ""}`
      : `La experiencia se midió con los siete mayores contratos de cada uno que tienen alguno de los códigos que ${piden(c, "pide", "piden")} ${donde} (${listaLegible(c.lecturas.flatMap((x) => x.crudos))}).`;
  const e = c.exigente;
  const mas = !e || regla.exacta ? "" : ` ${mayus(dondeDe(e))} pide además que ${e.alcance === "conjunto" ? "entre todos los contratos reúnan" : e.alcance === "cada_contrato" ? "cada contrato tenga" : "los contratos tengan"} ${e.regla === "todos" ? "todos esos códigos" : `al menos ${e.n} de esos códigos`}: la aplicación solo comprobó que tengan uno, así que confírmelo antes de acordar el reparto.`;
  return `${base}${mas} Verifique también que el objeto de cada contrato sea el que pide el pliego.`;
}
const AVISO_PROVISIONAL = "Recomendación provisional: la aplicación todavía no ha leído en los documentos de este proceso lo que dicen del consorcio (un mínimo de participación, la fórmula de los indicadores), y eso puede cambiar el reparto.";
const METODO_LLANO = Object.freeze({ suma_componentes: "sumando los balances de los dos", componentes_ponderados: "ponderando cada componente por la participación", indices_ponderados: "ponderando los índices por la participación" });
const dondeDe = (x) => `${x.documento ? `el documento «${x.documento}»` : "el pliego"}${x.pagina != null ? `, pág. ${x.pagina}` : ""}`;
const mayus = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const minus = (t) => t.charAt(0).toLowerCase() + t.slice(1).replace(/\.$/, "");
const citaCorta = (t) => { const c = String(t || "").replace(/\s+/g, " ").trim(); return c.length > 220 ? `${c.slice(0, 220).replace(/\s+\S*$/, "")}…` : c; };
/* [95, 94, …, 81, 60, …, 49] → «49 a 60 % y 81 a 95 %» */
function tramos(lista) {
  const xs = [...lista].sort((a, b) => a - b);
  const t = [];
  for (const x of xs) { const u = t[t.length - 1]; if (u && x === u[1] + 1) u[1] = x; else t.push([x, x]); }
  const f = t.map(([a, b]) => (a === b ? `${a} %` : `${a} a ${b} %`));
  return f.length > 1 ? `${f.slice(0, -1).join(", ")} y ${f[f.length - 1]}` : f[0];
}
function avisosDe({ regla, midenK = true, kSinDato = false, capacidadNoExigida = null, hueco = [], suya = null, suyaConAnticipo = null, pliego = null, clausulas = null, suyaSinPonderar = null, financiero = null, completa = false, sinReleer = 0, soloAporta = null, socio = null, sinDatoFin = [] }) {
  const a = [];
  if (clausulas == null) a.push(AVISO_PROVISIONAL, AVISO_MINIMO);
  else if (!completa) a.push(`Recomendación provisional: ${sinReleer === 1 ? "falta volver a leer 1 documento" : `faltan por volver a leer ${sinReleer} documentos`} del proceso con las reglas nuevas, y puede traer un mínimo de participación; mientras tanto se aplica lo que ya se leyó.`);
  if (clausulas == null) { /* ya dicho */ }
  else if (!clausulas.length) {
    if (!completa) { /* no se puede decir «no se encontró»: falta leer */ } else {
    const n = pliego.leidos || 0;
    a.push(`La aplicación leyó ${n} ${n === 1 ? "documento" : "documentos"} del proceso y no encontró un porcentaje mínimo de participación. Si el pliego lo trae en una tabla o en una imagen, la aplicación no lo ve: confírmelo en el capítulo del proponente plural antes de firmar el acuerdo.`);
    }
  } else {
    for (const c of clausulas) {
      a.push(c.forma === "otro"
        ? `${mayus(dondeDe(c))} trae una condición sobre la participación que la aplicación no sabe aplicar, y este reparto NO la tuvo en cuenta: léala antes de acordarlo («${citaCorta(c.cita)}»).`
        : suya != null ? `Esta recomendación ya cumple lo que exige ${dondeDe(c)}: ${minus(fraseClausula(c))}.` : `Lo que exige ${dondeDe(c)}: ${minus(fraseClausula(c))}.`);
    }
  }
  if (soloAporta && socio) {
    a.push(soloAporta === "dueno"
      ? `Ojo: con este reparto la experiencia la tiene que aportar usted solo. Si ${socio.nombre} pone contratos de experiencia, deja de cumplir lo que exige el pliego sobre la participación; si ella tiene que aportar, su parte tiene que subir.`
      : `Ojo: con este reparto la experiencia la tiene que aportar ${socio.nombre} sola. Si usted pone contratos de experiencia, deja de cumplir lo que exige el pliego sobre la participación.`);
  }
  if (financiero) {
    const leido = financiero.metodo_leido;
    const leidoPondera = !!(leido && leido.metodo && leido.metodo !== "suma_componentes");
    // si el pliego DICE que pondera, no se invita a subir con la fórmula del pliego tipo
    const conPliegoTipo = !leidoPondera && suyaSinPonderar != null && (suya == null || suyaSinPonderar > suya);
    if (conPliegoTipo) {
      const donde = leido && leido.metodo === "suma_componentes" ? ` Lo leído en ${dondeDe(leido)} parece sumar los balances: si lo confirma en el capítulo financiero del pliego, puede subir hasta el ${suyaSinPonderar} %.` : " Confirme en el capítulo financiero del pliego qué fórmula usa antes de subir.";
      a.push(`Con la fórmula del pliego tipo (${METODO_LLANO.suma_componentes}) podría quedarse hasta con el ${suyaSinPonderar} %. Se recomienda ${suya == null ? "no ir" : "menos"} porque con las fórmulas que ponderan por la participación no se cumplen los indicadores del pliego, y cuando la aplicación cree leer la fórmula de un pliego se equivoca en 9 de cada 140.${donde}`);
    }
    const ponderadasRojas = financiero.en_rojo_con_cualquier_reparto.filter((r) => r.metodo !== "suma_componentes" && !financiero.en_rojo_con_cualquier_reparto.some((y) => y.clave === r.clave && y.metodo === "suma_componentes"));
    const titulos = [...new Set(ponderadasRojas.map((r) => minus(r.titulo)))];
    if (titulos.length && !leidoPondera) a.push(`Si el pliego pondera por la participación, ${titulos.join(" y ")} no ${titulos.length > 1 ? "se cumplen" : "se cumple"} con ningún reparto: confirme en el capítulo financiero del pliego qué fórmula usa.`);
  }
  // sin dato ≠ cumple: lo que no se pudo verificar se dice
  const sinVerificar = [...new Set((sinDatoFin || []).map((r) => minus(r.titulo)))];
  if (sinVerificar.length) a.push(`No se pudo verificar ${sinVerificar.join(" ni ")} con todas las fórmulas: a alguno de los dos le falta el balance en el registro. Verifíquelo antes de acordar el reparto.`);
  if (regla.estado === "sin_limite" || regla.estado === "socio_hasta_10" || regla.estado === "dueno_hasta_10") a.push(avisoCodigos(regla));
  if (regla.estado === "sin_dato") a.push(`La regla de experiencia del pliego tipo no se pudo medir: ${regla.motivo}.`);
  if (capacidadNoExigida) a.push(capacidadNoExigida);
  else if (!midenK) a.push("La capacidad de contratación no se pudo medir: el proceso no publica presupuesto.");
  else if (kSinDato) a.push("La capacidad de contratación no se pudo medir: al registro de alguno de los dos le falta un dato (por ejemplo, el valor total de sus contratos de construcción).");
  if (hueco.length) a.push(`Ojo: no todo reparto por debajo sirve. Con una parte suya de ${tramos(hueco)} no se cumple lo que se midió.`);
  if (suyaConAnticipo != null && suya != null && suyaConAnticipo > suya) a.push(`El proceso no publica si hay anticipo. Esta recomendación supone que no hay; si el pliego da anticipo, la carga baja y podría quedarse con más (hasta el ${suyaConAnticipo} % con el anticipo más alto que se ve en los pliegos).`);
  return a;
}

function fraseFrontera({ suya, deja, regla, socio, kEnSuya, crpc, midenK, choque = false, nadaMedido = false, familiaImposible = null, clausulas = null, primeraFallaCon = null, familias = [], rojoLeido = [], metodoLeido = null }) {
  const nombre = socio.nombre;
  const quien = regla.exigida_de === "pliego" || regla.exigida_de === "pliego_tabla" ? "el pliego pide" : "el pliego tipo pide";
  if (suya == null) {
    if (nadaMedido) return `Con ${nombre} no hay nada medible para recomendar un reparto: ${regla.motivo || "falta el presupuesto del proceso"}.`;
    if (regla.estado === "imposible") {
      return regla.maximo_juntos < regla.exigida
        ? `Con ${nombre} no alcanza la experiencia con ningún reparto: con los ${EN_LETRAS[regla.tope_contratos] || "siete"} mayores contratos ${regla.medida === "codigos" ? `de los dos juntos ${queTienen(regla)},` : "de construcción de los dos juntos"} llegan como mucho a ${salarios(regla.maximo_juntos)} y ${quien} ${salarios(regla.exigida)}.`
        : `Con ${nombre} no hay forma de repartir la experiencia como pide el pliego tipo (uno con la mitad o más de lo exigido y el otro con al menos el 5 %) con hasta ${EN_LETRAS[regla.tope_contratos] || "siete"} contratos entre los dos.`;
    }
    if (familiaImposible === "participacion") {
      const c = clausulaQueFalla(clausulas, regla, 50) || clausulas.find((x) => x.forma !== "otro");
      const sola = [...Array(99).keys()].every((x) => clausulaQueFalla(clausulas, { posibles: { ambos: true, solo_dueno: true, solo_socio: true } }, x + 1));
      if (!sola && regla.estado === "sin_dato") return `Con ${nombre}, sin saber quién aporta la experiencia (${regla.motivo}), ningún reparto asegura lo que exige ${dondeDe(c)}: ${minus(fraseClausula(c))}.`;
      return `Con ${nombre} ningún reparto cumple ${sola ? "" : "a la vez la regla de experiencia y "}lo que exige ${dondeDe(c)}: ${minus(fraseClausula(c))}.`;
    }
    if (familiaImposible === "financiero") {
      const f = (primeraFallaCon ? primeraFallaCon(50) : []).find((x) => x.clave === "financiero");
      const t = f ? [...new Set(f.fallas.map((x) => x.titulo))].join(" y ") : "los indicadores financieros";
      return `Con ${nombre} ningún reparto cumple ${t} con las tres fórmulas que usan los pliegos para un consorcio.`;
    }
    if (choque && (clausulas && clausulas.some((c) => c.forma !== "otro") || familias.includes("financiero"))) {
      const cl = (clausulas || []).find((c) => c.forma !== "otro");
      const nombres = familias.map((k) => (k === "participacion" && cl ? `lo que exige ${dondeDe(cl)} (${minus(fraseClausula(cl))})` : NOMBRE_FALLA[k]));
      return `Con ${nombre} no hay un reparto que cumpla a la vez ${nombres.slice(0, -1).join(", ")}${nombres.length > 1 ? " y " : ""}${nombres[nombres.length - 1]}.`;
    }
    if (choque) {
      return regla.estado === "socio_hasta_10"
        ? `Con ${nombre} chocan dos reglas: para la capacidad de contratación ${nombre} necesita más del 10 %, pero como no llega al 5 % de la experiencia exigida no puede pasar del 10 %.`
        : `Con ${nombre} chocan dos reglas: para la capacidad de contratación usted necesita más del 10 %, pero como no llega al 5 % de la experiencia exigida no puede pasar del 10 %.`;
    }
    return `Con ${nombre} ningún reparto alcanza la capacidad de contratación que pide este proceso (${pesos(crpc)}).`;
  }
  const partes = [`Puede quedarse hasta con el ${suya} % (${suya}/${100 - suya}).`];
  if (deja.length) {
    const porque = deja.map((d) => d.clave === "capacidad"
      ? `la capacidad de contratación (${pesos(d.k)} frente a ${pesos(d.crpc)} que pide el proceso)`
      : d.clave === "participacion" ? (d.por10
        ? `la regla de experiencia (quien no aporta experiencia no puede pasar del 10 %) junto con lo que exige ${dondeDe(d.clausula)}: ${minus(fraseClausula(d.clausula))}`
        : `lo que exige ${dondeDe(d.clausula)}: ${minus(fraseClausula(d.clausula))}`)
        : d.clave === "financiero" ? `${[...new Set(d.fallas.map((x) => minus(x.titulo)))].join(" y ")} ${d.fallas.every((x) => x.metodo !== "suma_componentes") ? "si el pliego pondera por la participación" : `con la fórmula ${[...new Set(d.fallas.map((x) => METODO_LLANO[x.metodo]))].join(" o ")}`}`
          : regla.estado === "socio_hasta_10" ? `la regla de experiencia: ${nombre} no llega al 5 % de la experiencia exigida, así que no puede tener más del 10 %`
            : "la regla de experiencia").join(" y ");
    partes.push(`A ${suya + 1}/${99 - suya} deja de cumplir ${porque}.`);
  }
  if (midenK && kEnSuya != null) partes.push(`Con ${suya}/${100 - suya} la capacidad juntos es ${pesos(kEnSuya)}.`);
  if (regla.estado === "dueno_hasta_10") partes.push(`Ojo: usted no llega al 5 % de la experiencia exigida, y quien no aporta experiencia no puede pasar del 10 %.`);
  if (rojoLeido.length) {
    const t = [...new Set(rojoLeido.map((r) => minus(r.titulo)))];
    partes.push(`Pero con la fórmula que trae el pliego (${metodoLeido ? dondeDe(metodoLeido) : "el pliego"}: ${METODO_LLANO[rojoLeido[0].metodo]}), ${t.join(" y ")} no ${t.length > 1 ? "se cumplen" : "se cumple"} con ningún reparto: así el consorcio no queda habilitado.`);
  }
  return partes.join(" ");
}

/* ¿Alcanza la capacidad con ALGÚN reparto? La K del plural no es monótona en
   el reparto (revisión adversaria: Helder + PICS ante 12.000 M cumplía de 1 a 47
   y de 54 a 94, y no a 50/50), así que juzgarla solo al 50/50 escondía procesos
   que sí se alcanzan. `crpc` aquí es el umbral de la PUERTA (no esconder);
   el reparto recomendado usa la carga real. true | false | null (sin dato).
   `smmlv`: el del año del pliego (lib/salario_minimo.salarioDelPliego). */
function capacidadEnAlgunReparto({ dueno, socio, presupuestoCOP, crpc, smmlv }) {
  if (!(presupuestoCOP > 0) || crpc == null) return null;
  const kCon = capacidadPorReparto({ dueno, socio, presupuestoCOP, smmlv });
  for (let s = 1; s <= 99; s++) {
    const k = kCon(s);
    if (k == null) return null;
    if (k >= crpc) return true;
  }
  return false;
}

module.exports = { clausulasEnReparto, clausulasConLosDosAnios, casillaFinancieraPlural, juicioFinancieroDe, tramos, mayorContratoPorSuPorcentaje, clasesDesconocidas, clasesSospechosas, reglaExacta, mayoresConExacta, huellaCodigos, fronteraReparto, capacidadEnAlgunReparto, reglaExperiencia, reglaConLosDosAnios, experienciaSoloPorCodigos, contratosConCodigosDelPliego, DUDAS_CONTRATOS, experienciaSola, consejoFrenteAlPliego, proporcionExigida, maxContratos, clausulaQueFalla, indiceDe, mayoresCon, METODOS_TODOS, MAX_CONTRATOS, AVISO_MINIMO, AVISO_CODIGOS, AVISO_PROVISIONAL };
