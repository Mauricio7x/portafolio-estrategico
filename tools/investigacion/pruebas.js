"use strict";
/* ============================================================================
   tools/investigacion/pruebas.js · Las mediciones fijas: lo que Detekta afirma contra lo que pasó
   ----------------------------------------------------------------------------
   Cada prueba llama la función REAL que alimenta la pantalla y devuelve cifras con su intervalo. Se corren con
   medir.js. Para agregar una: una entrada más en PRUEBAS, con esta forma, y su fila en tablero.json.

     necesita   conjuntos de datos.js que usa ([] = ninguno, corre en segundos)
     casos      cuántos tiene que ver la primera cifra para que cuente como medición
     acepta     la VARA: { comienzo del id: cuánto se puede apartar la cifra de su `ideal` }. Una herramienta solo dice «bien»
                en el tablero si su última medición la pasa. Se escribe ANTES de medir
     medir(c)   c = { filas, corte, hasta, meses, carpeta, indices }  →  { titular, cifras: [ { id, que, valor, bajo, alto, n, ideal, unidad } ] }
       titular  la conclusión en una frase, con palabras del contratista
       ideal    a dónde debería llegar la cifra (0 en una diferencia). null si solo describe
       bajo/alto  intervalo del 95 % remuestreando entidades. La que no puede tenerlo lleva `tolerancia`; un conteo exacto, nada

   LO QUE PASÓ, Y A QUIÉN SE MIDE, SE LEE AQUÍ DE LAS COLUMNAS DE SECOP II (`ofertasDe`, `modalidadDe`, `bajaDe`), no con la función
   que se prueba. Si ella misma lo decide, al dañarse deja por fuera justo los casos en que falla y la cifra «mejora»: un índice
   que perdía las bajas de más de 10 puntos pasaba de 3,90 a 1,51 y salía «mejoró» (28-dic-2026).

   `indices()` da { antes, despues, todos, x }: los índices reales (`x`) aprenden SOLO con los `meses` anteriores al corte
   (`antes`, todos los contratos, como los arma la aplicación) y se prueban con las OBRAS recibidas desde el corte y hasta 60
   días antes de la descarga (`despues`; `todos` trae los demás contratos). Nada de `despues` puede elegir nada.
   ============================================================================ */
const fs = require("fs"), path = require("path");
const B = require("./bancada.js"), M = require("./metricas.js");
const P = require("../../lib/probabilidad.js"), H = require("../../lib/habiles.js"), CAP = require("../../lib/capacidad.js"), EJ = require("../../lib/contratos_en_ejecucion.js");
const PT = require("../../lib/apu/piso_techo.js"), CALC = require("../../lib/apu/calculo.js"), RP = require("../../lib/reparto.js"), G = require("../../lib/grupo_ofertas.js"), { normNombre } = require("../../lib/ofertas.js"), CT = require("../../lib/competencia_por_tamano.js");
const EV = require("../../lib/evaluacion.js"), DP = require("../../lib/documentos_proceso.js");
const { smmlvHoy } = require("../../lib/salario_minimo.js"), CI = require("../../lib/censo_ingesta.js"), PY = require("../../lib/proyeccion.js"), UN = require("../../lib/unspsc.js");

const entidad = (r) => B.IC.claveEntidad(r).clave;
const num = (v) => { const n = Number(v); return v == null || v === "" || !Number.isFinite(n) ? null : n; };
const plano = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/* La verdad, aparte (ver arriba). Una modalidad sin competencia abierta es null. */
const modalidadDe = (r) => { const t = plano(r.modalidad_de_contratacion); return /licitacion/.test(t) ? "licitacion" : /minima cuantia/.test(t) ? "minima" : /abreviada.*menor cuantia/.test(t) ? "abreviada" : /regimen especial \(con ofertas\)/.test(t) ? "especial" : null; };
const ofertasDe = (r) => { const n = num(r.proveedores_unicos_con) || num(r.respuestas_al_procedimiento); return n >= 1 ? Math.round(n) : null; };
/* cuánto bajó lo adjudicado, en puntos del presupuesto; fuera de 30 a 110 % es un lote o un error de captura */
const bajaDe = (r) => { const pb = num(r.precio_base), va = num(r.valor_total_adjudicacion), q = pb > 0 && va > 0 ? va / pb : null; return q != null && q >= 0.3 && q <= 1.1 ? 100 * (1 - q) : null; };
const NOMBRE = { minima: "mínima cuantía", abreviada: "menor cuantía", licitacion: "licitación", especial: "régimen especial" };
const co = (x, d = 1) => (x == null ? "sin dato" : Number(x).toFixed(d).replace(/^-(0(?:\.0*)?)$/, "$1").replace(".", ","));

/* Una cifra con su intervalo por entidad. `pesos(f)` → [numerador, denominador]; se publica 100·Σnum/Σden. */
const cifra = (id, que, v, n, extra = {}) => ({ id, que, valor: Number.isFinite(v.valor) ? v.valor : null, bajo: v.bajo, alto: v.alto, n, ...(v.grupos < M.MIN_GRUPOS ? { pocas: true } : {}), ideal: null, unidad: "%", ...extra });
const razon = (id, que, filas, par, extra) => cifra(id, que, M.intervalo({ filas, clave: (f) => f.e, sumandos: par, cifra: ([a, b]) => (b ? (100 * a) / b : NaN) }), filas.length, extra);
const media = (id, que, filas, valor, extra) => cifra(id, que, M.intervalo({ filas, clave: (f) => f.e, sumandos: (f) => [valor(f), 1], cifra: ([a, b]) => a / b }), filas.length, { unidad: "puntos", ...extra });
const tipico = (id, que, filas, valor, extra) => cifra(id, que, M.intervaloMediana({ filas, clave: (f) => f.e, valor }), filas.length, { ideal: 0, unidad: "puntos", ...extra });

/* 1 · LA OPCIÓN DE GANAR: de cada 100 ofertas, cuántas ganaron y cuántas decía la aplicación. Con el contexto que arma la lista:
   la competencia de la entidad, la de su departamento y cuántos procesos suyos cierran ese día. Va contada de dos maneras,
   porque contestan cosas distintas y pueden dar signos contrarios: POR OFERTA (las que se presentaron: un proceso con 80 pesa
   80) y POR PROCESO (el que escoge uno al azar y ENTRA a competir con los que llegaron: 1 entre ellos y él, que es como la
   aplicación define la cifra, 1/(1+rivales)). La conclusión que vale es la que se sostiene en las dos. */
async function opcionDeGanar({ indices }) {
  const { antes, despues, todos, x } = await indices(), conCierre = (r) => ({ ...r, fecha_cierre: r.fecha_de_recepcion_de });
  const comp = (r) => B.IC.competenciaDe(x.indice, r), dep = (r) => String(r.departamento_entidad || "").trim().toUpperCase(), deps = P.promediosPorDepartamento(antes, comp), cierres = P.indiceColisionCierres(todos.map(conCierre));
  const T = []; for (const r of despues) {
    const n = ofertasDe(r); if (n == null) continue; const l = conCierre(r), k = P.claveColision(l);
    T.push({ e: entidad(r), m: modalidadDe(r), n, p: P.estimarPDetalle(l, { competencia: comp(r), promedio_departamento: deps.get(dep(r)) ?? null, colision_cierres: k ? cierres.get(k) || 0 : 0, colision_medida: (x.meta && x.meta.colision) || null }).p });
  }
  const seis = (F, id, donde) => [razon(`real${id}`, `${donde}: ofertas que ganaron, de cada 100 presentadas`, F, (f) => [1, f.n]), razon(`dice${id}`, `${donde}: las que ganarían según la aplicación`, F, (f) => [f.n * f.p, f.n]), razon(`diferencia${id}`, `${donde}: lo que dice menos lo que pasó, por oferta`, F, (f) => [f.n * f.p - 1, f.n], { ideal: 0, unidad: "puntos" }),
    razon(`real_proceso${id}`, `${donde}: opción de quien entra a un proceso, contra los que llegaron`, F, (f) => [1 / (f.n + 1), 1]), razon(`dice_proceso${id}`, `${donde}: la que anunciaba la aplicación en ese proceso`, F, (f) => [f.p, 1]), razon(`diferencia_proceso${id}`, `${donde}: lo que dice menos lo que pasó, por proceso`, F, (f) => [f.p - 1 / (f.n + 1), 1], { ideal: 0, unidad: "puntos" })];
  const total = seis(T, "", "toda la obra"), porM = Object.keys(NOMBRE).map((m) => [m, T.filter((f) => f.m === m)]).filter(([, F]) => F.length >= 100).flatMap(([m, F]) => seis(F, `_${m}`, NOMBRE[m])), de = (id) => [...total, ...porM].find((c) => c.id === id).valor;
  return { titular: `En licitación ganaron ${co(de("real_licitacion"))} de cada 100 ofertas y la aplicación anunciaba ${co(de("dice_licitacion"))}; en toda la obra, ${co(de("real"))} y ${co(de("dice"))}. Para quien entra a un proceso cualquiera: ${co(de("real_proceso_licitacion"))} y ${co(de("dice_proceso_licitacion"))} en licitación, ${co(de("real_proceso"))} y ${co(de("dice_proceso"))} en toda la obra.`, cifras: [...total, ...porM] };
}

/* 2 · EL ORDEN «LAS MENOS PELEADAS»: lo que la aplicación espera (una o dos ofertas) contra lo que llegó. Esa cifra no se enseña:
   solo ordena la lista. Lo que se enseña lo mira la prueba siguiente. */
async function unaODosOfertas({ indices }) {
  const { despues, x } = await indices(), todas = [];
  for (const r of despues) { const n = ofertasDe(r); if (n == null) continue; const c = B.IC.competenciaDe(x.indice, r), p = c && c.por_tamano ? c.por_tamano.poca_anunciada : null; todas.push({ e: entidad(r), m: modalidadDe(r), p, si: n <= 2 ? 1 : 0 }); }
  const T = todas.filter((f) => f.p != null), real = razon("real", "obras a las que llegaron una o dos ofertas", T, (f) => [f.si, 1]), dice = razon("dice", "las que esperaba la aplicación", T, (f) => [f.p, 1]);
  const dif = razon("diferencia", "lo que dice menos lo que pasó, en puntos", T, (f) => [f.p - f.si, 1], { ideal: 0, unidad: "puntos" });
  const porM = Object.keys(NOMBRE).map((m) => { const F = T.filter((f) => f.m === m); return F.length >= 100 ? razon(`diferencia_${m}`, `la misma diferencia en ${NOMBRE[m]}`, F, (f) => [f.p - f.si, 1], { ideal: 0, unidad: "puntos" }) : null; }).filter(Boolean);
  const peor = M.calibracion(T.map((f) => ({ dijo: f.p, paso: f.si === 1 }))).map((q) => 100 * (q.dijo - q.paso)).sort((a, b) => Math.abs(b) - Math.abs(a))[0];
  return { titular: `Para ordenar «Las menos peleadas», la aplicación espera una o dos ofertas en ${co(dice.valor)} de cada 100 obras y pasó en ${co(real.valor)}.`, cifras: [real, dice, dif, ...porM,
    { id: "peor_quinto", que: "la mayor diferencia al partir lo esperado en cinco grupos", valor: peor ?? null, bajo: null, alto: null, n: T.length, ideal: 0, unidad: "puntos", tolerancia: 3 },
    razon("con_anuncio", "obras que la aplicación tiene con qué ordenar (en licitación, a propósito, ninguna)", todas, (f) => [f.p != null ? 1 : 0, 1], { ideal: 100 })] };
}

/* 2b · LO QUE DICE LA TARJETA de cuántos se presentan, leído de la pantalla real (`lineaCompiten`, public/app.js): «Una sola oferta en 9
   de sus 11 procesos…» o, sin cuatro procesos de ese tamaño, «Compiten unas 3 empresas». */
const PASO = { "Una sola oferta": (n) => n === 1, "Una o dos ofertas": (n) => n <= 2, "Tres ofertas o más": (n) => n >= 3 };
async function loQueDiceLaTarjeta({ indices }) {
  const { despues, x } = await indices(), { lineaCompiten } = require("../../tests/app_en_vm.js").appEnVm(["lineaCompiten"]), T = [];
  for (const r of despues) {
    const n = ofertasDe(r), m = modalidadDe(r); if (n == null || !m) continue;
    const dice = lineaCompiten({ competencia_entidad: B.IC.competenciaDe(x.indice, r) }).replace(/<[^>]+>/g, ""), f = /^(Una sola oferta|Una o dos ofertas|Tres ofertas o más) en (\d+) de sus (\d+) /.exec(dice), c = /^(?:Compiten unas|Suele presentarse) (\d+) empresas?$/.exec(dice);
    T.push({ e: entidad(r), m, n, tasa: f ? f[2] / f[3] : null, frase: f && f[1], paso: f ? Number(PASO[f[1]](n)) : null, unas: c ? Number(c[1]) : null });
  }
  const conFrase = T.filter((f) => f.frase), conUnas = T.filter((f) => f.unas != null); if (!conFrase.length || !conUnas.length) throw new Error("no se reconoció lo que dice la tarjeta: ¿cambió el texto de `lineaCompiten`?");
  const de = (F, id, donde) => {
    const A = F.filter((f) => f.frase === "Una sola oferta"), C = F.filter((f) => f.unas != null), s = [];
    if (A.length >= 50) s.push(razon(`sola_dice${id}`, `${donde}, donde la tarjeta dice «Una sola oferta en … de sus …»: las que dice, de cada 100`, A, (f) => [f.tasa, 1]), razon(`sola_paso${id}`, `${donde}: en esas, las que tuvieron una sola`, A, (f) => [f.paso, 1]), razon(`sola_diferencia${id}`, `${donde}: lo que dice menos lo que pasó`, A, (f) => [f.tasa - f.paso, 1], { ideal: 0, unidad: "puntos" }));
    if (C.length >= 50) s.push(tipico(`unas_dice${id}`, `${donde}, donde dice «Compiten unas … empresas»: cuántas dice, en el caso típico`, C, (f) => f.unas, { ideal: null, unidad: "empresas" }), tipico(`unas_llegan${id}`, `${donde}: en esas, cuántas llegaron, en el caso típico`, C, (f) => f.n, { ideal: null, unidad: "empresas" }), razon(`unas_doble${id}`, `${donde}: en esas, a cuántas llegó más del doble de lo que dice`, C, (f) => [Number(f.n > 2 * f.unas), 1], { ideal: 0 }));
    return s;
  };
  const cifras = [razon("dice_algo", "obras en que la tarjeta dice cuántos se presentan", T, (f) => [Number(f.frase != null || f.unas != null), 1]), ...Object.keys(NOMBRE).flatMap((m) => de(T.filter((f) => f.m === m), `_${m}`, NOMBRE[m]))], v = (id) => (cifras.find((c) => c.id === id) || {}).valor;
  return { titular: `En licitación, donde la tarjeta dice «Compiten unas … empresas» dice ${co(v("unas_dice_licitacion"), 0)} en el caso típico y llegaron ${co(v("unas_llegan_licitacion"), 0)}; donde dice que llega una sola oferta en ${co(v("sola_dice_licitacion"), 0)} de cada 100, pasó en ${co(v("sola_paso_licitacion"), 0)}. En menor cuantía, ${co(v("sola_dice_abreviada"), 0)} y ${co(v("sola_paso_abreviada"), 0)}.`, cifras };
}

/* 3 · LA BAJA DE REFERENCIA («el precio al que se suele adjudicar aquí»): cuánto se aleja su centro de lo que pasó y si
   la mitad central contiene a la mitad de los casos. La baja real se toma también de las filas cuyo ganador viene «No Definido». */
const SIN_NOMBRE = /^(no definido|no aplica|n\/a|nd|0|)$/i; // hubo adjudicación, pero ni el nombre del ganador se publicó
async function bajaDeReferencia({ indices }) {
  const { despues, x } = await indices(), todas = [];
  for (const r of despues) { const y = bajaDe(r); if (y == null || !modalidadDe(r)) continue; const b = B.IB.bajaDeMercado(x.indiceBaja, r), hay = !!b && b.nivel !== "sin_dato" && b.baja_mediana != null; todas.push({ e: entidad(r), y, hay, c: hay ? b.baja_mediana : null, a: hay ? b.baja_p25 ?? b.baja_mediana : null, z: hay ? b.baja_p75 ?? b.baja_mediana : null }); }
  const T = todas.filter((f) => f.hay), lejos = (f) => Math.abs(f.y - f.c), cifras = [media("error_medio", "distancia media entre la baja de referencia y la real", T, lejos, { ideal: 0 }), tipico("error_mediano", "la mitad de las veces se aleja menos de esto", T, lejos),
    razon("dentro", "obras dentro de la mitad central (medio punto de holgura)", T, (f) => [f.y >= f.a - 0.5 && f.y <= f.z + 0.5 ? 1 : 0, 1]), razon("bajo_mas", "obras en que se bajó más que el tope de la mitad central (debería ser una de cada cuatro)", T, (f) => [f.y > f.z + 0.5 ? 1 : 0, 1], { ideal: 25 }),
    razon("con_referencia", "obras en que hay referencia para mostrar", todas, (f) => [f.hay ? 1 : 0, 1], { ideal: 100 })];
  return { titular: `En obra la baja de referencia se aleja de la real ${co(cifras[0].valor, 2)} puntos en promedio y ${co(cifras[1].valor, 2)} en el caso típico.`, cifras };
}

/* 4 · ADJUDICADOS SIN NIT DEL GANADOR: cuántas obras con ganador y valor se quedan por fuera del índice de baja, por el motivo que sea,
   cuántas de ellas porque SECOP publica al ganador sin NIT, y si eso mueve la cifra. */
async function ganadoresSinNit({ filas, corte, hasta, meses }) {
  const T = []; for (const r of B.partir(filas, corte, meses, hasta).despues.filter(B.esObra)) { const m = modalidadDe(r), y = bajaDe(r); if (!m || y == null || SIN_NOMBRE.test(String(r.nombre_del_proveedor ?? "").trim())) continue; const a = B.IB.bajaDeFila(r); T.push({ e: entidad(r), m, y, sin: Number(a.baja == null), nit: Number(a.descarte === "adjudicatario_no_definido") }); }
  const med = (F) => M.mediana(F.map((f) => f.y)), usadas = T.filter((f) => !f.sin), fuera = razon("quedan_por_fuera", "obras con ganador y valor que no entran al índice de baja", T, (f) => [f.sin, 1], { ideal: 0 });
  const mueve = [...new Set(T.map((f) => f.m))].map((m) => [m, T.filter((f) => f.m === m)]).filter(([, F]) => F.length >= 200).map(([m, F]) => ({ id: `mueve_${m}`, que: `lo que cambia la baja típica de ${NOMBRE[m]} si entran`, valor: med(F) - med(F.filter((f) => !f.sin)), bajo: null, alto: null, n: F.length, ideal: null, unidad: "puntos", tolerancia: 0.5 }));
  const porNit = razon("por_nit", "de ellas, las que SECOP publica con el ganador sin NIT", T, (f) => [f.nit, 1]);
  return { titular: `${co(fuera.valor)} de cada 100 obras adjudicadas no entran al índice de baja (${co(porNit.valor)}, porque SECOP publica al ganador sin NIT); la baja típica de las que sí entran es ${co(med(usadas), 2)} %.`, cifras: [fuera, porNit, ...mueve] };
}

/* 5 · LA REFERENCIA DE PRECIO en licitación y menor cuantía. Lo que pasa depende de cuántos lleguen: con una o dos ofertas se
   adjudica casi al presupuesto; con tres o más, el puntaje premia quedar cerca del centro de lo que ofrecieron todos. Se miden los
   dos casos POR SEPARADO porque quien oferta no sabe en cuál está: una prueba que solo mira el que salió bien se copia la
   respuesta. Lo real: el valor adjudicado en el primer caso, el centro de las ofertas que llegaron en el segundo.
   · EN LICITACIÓN la pantalla da DOS precios (28-dic-2026), los de todo el país en seis meses, de una tabla que se renueva cada
     trimestre. A cada proceso se le compara la tabla que estaba puesta al empezar su trimestre (dos_precios.js), jamás la de hoy, que
     ya vio lo que pasó. `hoy_` mira todas las que la pantalla cubre (cuántas son, en `salen_`), tenga o no historial la entidad;
     la cifra única de antes (el presupuesto menos lo que baja la entidad) se sigue midiendo aparte, donde sí lo tiene, para que se
     vea cuánto se ganó. A cuántas se pudo comparar también tiene vara (`se_sabe_`): una prueba que deja por fuera las difíciles se
     pone la nota sola.
   · EN MENOR CUANTÍA da UNA. La propuesta: el presupuesto, si llegan una o dos; y si llegan más, el centro de las ofertas de la
     entidad en los últimos 12 meses (o del país, si la entidad no tiene tres procesos).
   La vara de un punto es la de siempre: no se movió al publicar los dos precios. Con la tabla que habría estado puesta cada
   trimestre, el caso típico con tres o más ofertas quedó de 2022 a 2026 a 0,66 · 0,69 · 1,00 · 1,02 · 0,76: un año malo se pasa
   por centésimas, y entonces lo que toca es mirar por qué, no aflojarla. */
const dia = (s) => (s ? Math.floor(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) / 864e5) : null);
/* La ÚNICA lectura de las ofertas bajadas: la usan esta prueba y la tabla que se publica (dos_precios.js).
   EL CENTRO de un proceso es la oferta de la mitad, en % del presupuesto, contando una por oferente.
   · En licitación una oferta rara no bota el proceso: de cada oferente, la mediana de las suyas que caen en el rango y, con tres
     oferentes o más, la mediana de todos. Botándolo entero, la prueba miraba 529 de las 702 licitaciones adjudicadas que cerraron en 2026
     con tres o más ofertas, y las que faltaban eran las que peor salían. Quien oferta no puede saber antes si la suya va a ser de las que
     se dejan comparar (28-dic-2026).
   · En menor cuantía, la regla con que Precios compara su precio con los de la entidad (`procesosComparables`), que sí lo bota. */
const EN_RANGO = (p) => p >= 70 && p <= 100.0001;   // en % del presupuesto; fuera de ahí es un lote, un error de captura o una oferta que no se acepta
/* QUÉ TIPO DE TRABAJO LEE LA APLICACIÓN en cada proceso: en los de interventoría no da los dos precios. Los
   procesos de `ofertas` no traen el objeto; si la carpeta trae también `historico`, el nombre sale de ahí. Sin él no se sabe (null),
   y entonces manda el literal de la modalidad, como en la aplicación. La descripción, que la
   aplicación también lee, no se baja: con ella, ninguna de las de 2026 cambia (28-dic-2026). */
function tiposDeTrabajo(carpeta, ids) {
  const D = path.join(carpeta, "historico"), tipos = new Map(); if (!ids.size || !fs.existsSync(D)) return tipos;
  const { tipoTrabajoDe } = require("../../lib/filtros_lista.js");
  for (const f of fs.readdirSync(D).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x))) for (const r of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) if (ids.has(r.id_del_portafolio)) tipos.set(r.id_del_portafolio, tipoTrabajoDe(r));
  return tipos;
}
function ofertasPorProceso(carpeta) {
  const D = path.join(carpeta, "ofertas"), por = new Map(), json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
  for (const f of fs.readdirSync(path.join(D, "procesos")).filter((x) => /^obra_\d+\.json$/.test(x))) for (const r of json(path.join(D, "procesos", f))) {
    const m = modalidadDe(r), pb = num(r.precio_base), va = num(r.valor_total_adjudicacion), n = num(r.respuestas_al_procedimiento), rec = dia(r.fecha_de_recepcion_de); if (!["licitacion", "abreviada"].includes(m) || !(pb > 0) || !r.id_del_portafolio || rec == null) continue;
    const pct = va > 0 ? (va * 100) / pb : null, x = { id: r.id_del_portafolio, m, modalidad: r.modalidad_de_contratacion, e: String(r.nit_entidad || "").replace(/\D/g, ""), pb, rec, sale: dia(r.fecha_adjudicacion), pct: pct != null && EN_RANGO(pct) ? pct : null, n, centro: null, conjuntos: [] }, y = por.get(x.id); if (!y || (y.n || 0) < (n || 0)) por.set(x.id, x);
  }
  const presupuestos = new Map([...por.values()].filter((x) => x.m === "abreviada").map((x) => [x.id, x.pb])), suyas = new Map();
  for (const d of fs.readdirSync(D).filter((x) => /^ofertas_/.test(x))) for (const f of fs.readdirSync(path.join(D, d))) {
    const filas = json(path.join(D, d, f)), conjunto = d.replace("ofertas_", ""), anota = (x) => { if (!x.conjuntos.includes(conjunto)) x.conjuntos.push(conjunto); };
    for (const c of G.procesosComparables(presupuestos, filas)) { const x = por.get(c.id); if (x.centro == null) { x.centro = M.mediana(c.ofertas_pct); x.ofertas = c.ofertas_pct.length; anota(x); } }
    /* las de licitación se juntan de todos los archivos antes de sacar el centro: un proceso puede venir repartido */
    for (const o of filas) {
      const x = por.get(String(o.id_del_proceso_de_compra || "").trim()); if (!x || x.m !== "licitacion") continue;
      const quien = normNombre(o.nombre_proveedor), v = num(o.valor_de_la_oferta); if (!quien || quien === "CONFIDENCIAL" || !(v > 0)) continue;
      if (!suyas.has(x)) suyas.set(x, new Map()); const de = suyas.get(x); if (!de.has(quien)) de.set(quien, new Set()); de.get(quien).add(Math.round(v)); anota(x);
    }
  }
  for (const [x, de] of suyas) { const una = [...de.values()].map((s) => [...s].map((v) => (v * 100) / x.pb).filter(EN_RANGO)).filter((a) => a.length).map((a) => M.mediana(a)); if (una.length >= G.MIN_OFERTAS) { x.centro = M.mediana(una); x.ofertas = una.length; } }
  const tipos = tiposDeTrabajo(carpeta, new Set([...por.values()].filter((x) => x.m === "licitacion").map((x) => x.id)));
  for (const x of por.values()) x.tipo = tipos.get(x.id) || null;
  return [...por.values()];
}
async function referenciaDePrecio({ carpeta, corte, hasta, indices }) {
  const { contraLaPuesta } = require("./dos_precios.js"); // diferido: ese archivo lee las ofertas con la función de arriba
  const { despues, x: I } = await indices(), L = ofertasPorProceso(carpeta), fila = new Map(), T = [], desde = dia(corte), fin = dia(hasta); for (const r of despues) if (r.id_del_portafolio && !fila.has(r.id_del_portafolio)) fila.set(r.id_del_portafolio, r);
  const conCentro = { licitacion: [], abreviada: [] }; for (const y of L) if (y.centro != null && y.sale != null) conCentro[y.m].push(y);
  const pantalla = new Map(contraLaPuesta(L, desde, fin).map((f) => [f.id, f.dice]));
  for (const x of L) {
    if (x.rec < desde || x.rec >= fin || !(x.n >= 1)) continue; const r = fila.get(x.id), b = r ? B.IB.bajaDeMercado(I.indiceBaja, r) : null, una = b && b.nivel !== "sin_dato" && b.baja_mediana != null ? 100 - b.baja_mediana : null, dos = x.m === "licitacion";
    if (!dos && (x.pct == null || una == null)) continue;
    const f = { e: x.e, m: x.m, pocas: x.n <= 2, hoy: dos ? pantalla.get(x.id) : una, una, real: null, nueva: null, pais: null, propia: 0, frase: null };
    if (f.pocas) { f.real = x.pct; f.nueva = 100; } else {
      const antes = conCentro[x.m].filter((y) => y.sale < x.rec && y.sale >= x.rec - 365), suyos = antes.filter((y) => y.e === x.e), usa = suyos.length >= 3 ? suyos : antes.length >= 20 ? antes : null;
      f.propia = suyos.length >= 3 ? 1 : 0; f.real = x.centro; f.nueva = usa ? M.mediana(usa.map((y) => y.centro)) : null; f.pais = antes.length >= 20 ? M.mediana(antes.map((y) => y.centro)) : null;
      const h = dos ? null : G.referenciaPorCompetencia(L.filter((y) => y.m === x.m && y.e === x.e && y.sale != null && y.sale < x.rec && y.pct != null && y.n >= 1).sort((p, q) => q.rec - p.rec).slice(0, 200).map((y) => [y.pct, Math.round(y.n)])); f.frase = h ? h.mucha.mediana_pct : null;
    }
    T.push(f);
  }
  const cifras = [], lejos = (k) => (f) => Math.abs(f[k] - f.real), baja = (a, b) => (f) => lejos(a)(f) - lejos(b)(f), F = T.filter((f) => f.m === "licitacion"), N = T.filter((f) => f.m === "abreviada"), con = (A, ...k) => A.filter((f) => [f.real, ...k.map((q) => f[q])].every((v) => v != null));
  /* licitación: los dos precios que se ven, contra la cifra única que se veía y contra mirar primero a la entidad */
  const tresL = F.filter((f) => !f.pocas), pocasL = F.filter((f) => f.pocas);
  cifras.push(razon("una_o_dos_licitacion", "licitación: a cuántas llegaron una o dos ofertas", F, (f) => [f.pocas ? 1 : 0, 1]), razon("salen_licitacion", "licitación: en cuántas la pantalla da los dos precios", F, (f) => [f.hoy != null ? 1 : 0, 1], { ideal: 100 }));
  for (const [k, q, C] of [["tres", "con tres o más ofertas", tresL], ["pocas", "con una o dos ofertas", pocasL]]) cifras.push(tipico(`hoy_${k}_licitacion`, `licitación ${q}: error típico del precio que da la pantalla para ese caso`, con(C, "hoy"), lejos("hoy")),
    tipico(`una_sola_${k}_licitacion`, `licitación ${q}: error típico de la cifra única que daba antes, donde la entidad tiene historial`, con(C, "una"), lejos("una")), media(`gana_${k}_licitacion`, `licitación ${q}: lo que bajó el error medio al pasar de una cifra a dos precios`, con(C, "hoy", "una"), baja("una", "hoy")));
  cifras.push(razon("se_sabe_licitacion", "licitación con tres o más: se publicaron las ofertas y se pudo comparar", tresL, (f) => [f.real != null && f.hoy != null ? 1 : 0, 1], { ideal: 100 }), razon("propia_licitacion", "licitación con tres o más: la entidad tiene tres procesos suyos en 12 meses", tresL, (f) => [f.propia, 1]),
    tipico("entidad_tres_licitacion", "licitación con tres o más: error típico si se mirara primero a la entidad, con sus últimos 12 meses", con(tresL, "hoy", "nueva"), lejos("nueva")), media("gana_entidad_licitacion", "licitación con tres o más: lo que bajaría el error medio por mirar primero a la entidad", con(tresL, "hoy", "nueva"), baja("hoy", "nueva")));
  /* menor cuantía: la cifra única que se ve, contra los dos precios que se proponen */
  const tresM = N.filter((f) => !f.pocas), conPais = con(tresM, "nueva", "pais"), conFrase = con(tresM, "frase");
  cifras.push(razon("una_o_dos_abreviada", "menor cuantía: a cuántas llegaron una o dos ofertas", N, (f) => [f.pocas ? 1 : 0, 1]));
  for (const [k, q, C] of [["tres", "con tres o más ofertas", con(tresM, "nueva")], ["pocas", "con una o dos ofertas", N.filter((f) => f.pocas)]]) cifras.push(tipico(`hoy_${k}_abreviada`, `menor cuantía ${q}: error típico de la cifra de la pantalla`, C, lejos("hoy")), tipico(`dos_precios_${k}_abreviada`, `menor cuantía ${q}: error típico con dos precios`, C, lejos("nueva")), media(`gana_${k}_abreviada`, `menor cuantía ${q}: lo que bajaría el error medio`, C, baja("hoy", "nueva")));
  cifras.push(razon("propia_abreviada", "menor cuantía con tres o más: la entidad tiene tres procesos suyos en 12 meses", tresM, (f) => [f.propia, 1]), razon("se_sabe_abreviada", "menor cuantía con tres o más: se publicaron las ofertas y se pudo comparar", tresM, (f) => [f.real != null && f.nueva != null ? 1 : 0, 1], { ideal: 100 }),
    /* ¿hace falta mirar a la entidad, o basta un solo número para todo el país? A igual resultado gana lo más simple */
    tipico("pais_tres_abreviada", "menor cuantía con tres o más: error típico con un solo número para todo el país", conPais, lejos("pais")), media("gana_entidad_abreviada", "menor cuantía con tres o más: lo que baja el error medio por mirar a la entidad y no solo al país", conPais, baja("pais", "nueva")));
  if (conFrase.length >= 100) cifras.push(tipico("frase_tres_abreviada", "menor cuantía con tres o más: error típico del renglón «con tres o más» de Precios, donde sale", conFrase, lejos("frase")));
  const cual = (id) => cifras.find((c) => c.id === id), de = (id) => co(cual(id).valor, 2);
  /* en licitación se miran todas y ya no solo aquellas cuya entidad tiene historial: se declara, para que medir.js no compare dos grupos distintos */
  return { poblacion: "obra, con el índice de todos los contratos; en licitación, todas las que cerraron y ya se adjudicaron", titular: `En licitación, con tres o más ofertas el precio de la pantalla queda a ${de("hoy_tres_licitacion")} puntos del centro de las ofertas en el caso típico (${cual("hoy_tres_licitacion").n} de las ${tresL.length} que cerraron y ya se adjudicaron), y con una o dos, a ${de("hoy_pocas_licitacion")} de lo adjudicado (${cual("hoy_pocas_licitacion").n} de ${pocasL.length}); la cifra única que daba antes quedaba a ${de("una_sola_tres_licitacion")} y a ${de("una_sola_pocas_licitacion")}. En menor cuantía sigue dando una sola: con tres o más queda a ${de("hoy_tres_abreviada")}, y con dos precios quedaría a ${de("dos_precios_tres_abreviada")}.`, cifras };
}

/* 6 · EL CALENDARIO contra la actividad: un día hábil casi sin adjudicaciones ni cierres es un festivo que falta. */
async function calendario({ carpeta }) {
  const D = path.join(carpeta, "dias"), cuenta = (k) => { const m = new Map(); for (const f of fs.readdirSync(D).filter((x) => x.startsWith(k))) for (const x of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) if (x.dia) m.set(x.dia.slice(0, 10), Number(x.n)); return m; };
  const A = cuenta("adjudican"), R = cuenta("cierran"), dias = [...A.keys()].sort(), L = []; for (let d = dias[0]; d <= H.sumarDias(new Date().toISOString().slice(0, 10), -8); d = H.sumarDias(d, 1)) { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); if (w && w < 6) L.push(d); }
  const faltan = [], sobran = []; L.forEach((d, i) => { const v = L.slice(Math.max(0, i - 20), i + 21).filter((x) => x !== d && x.slice(0, 4) === d.slice(0, 4) && !H.esFestivo(x)), rel = (m) => (m.get(d) || 0) / (M.mediana(v.map((x) => m.get(x) || 0)) || 1), vacio = rel(A) < 0.2 && rel(R) < 0.2; if (!H.esFestivo(d) && vacio) faltan.push(d); if (H.esFestivo(d) && !vacio) sobran.push(d); });
  return { titular: faltan.length || sobran.length ? `Días hábiles para la aplicación en que el país no contrató: ${faltan.join(", ") || "ninguno"}. Festivos con actividad: ${sobran.join(", ") || "ninguno"}.` : `Los ${L.length} días de lunes a viernes coinciden con la actividad real.`,
    cifras: [{ id: "habiles_vacios", que: "días hábiles para la aplicación casi sin actividad", valor: faltan.length, bajo: null, alto: null, n: L.length, ideal: 0, unidad: "días" }, { id: "festivos_con_actividad", que: "festivos para la aplicación con actividad normal", valor: sobran.length, bajo: null, alto: null, n: L.length, ideal: 0, unidad: "días" }] };
}

/* 7 · LAS OBRAS QUE NO ENTRAN: de lo que la entidad publicó como contrato de Obra, qué descarta la sincronización y por
   qué. Lo decide la función real de la aplicación, fila por fila; aquí solo se cuenta. Es el filtro que más daño hace si
   falla: una obra que no entra no aparece en ninguna pantalla. */
const MOTIVO = { modalidad_no_competitiva: "porque la toma por una modalidad sin competencia", convenio: "porque el objeto se lee como convenio", blacklist_objeto: "porque el objeto trae una palabra vetada", unspsc_fuera_de_la_union: "porque su código de actividad no es de las empresas", sin_unspsc_ni_obra: "porque no trae código y el objeto no habla de obra" };
async function obrasPorFuera({ carpeta }) {
  const motivoDe = (r) => { const censo = CI.crearCenso(), decir = console.log; console.log = () => {}; try { PY.transformar([r], { conservarCerradas: true, censo }); } finally { console.log = decir; } const R = censo.resumen(); return CI.MOTIVOS.find((m) => R.por_motivo[m] > 0) || null; };   // la aplicación anota una línea por proceso: aquí serían miles
  const T = B.leer(carpeta, "publicados").map((r) => ({ e: entidad(r), motivo: motivoDe(r), r }));
  const compiten = T.filter((f) => modalidadDe(f.r)), si = (m) => (f) => [f.motivo === m, 1].map(Number);
  const total = razon("se_descartan", "obras con competencia que la aplicación no deja entrar", compiten, (f) => [Number(!!f.motivo), 1], { ideal: 0 });
  const motivos = Object.keys(MOTIVO).filter((m) => compiten.some((f) => f.motivo === m)).map((m) => razon(m, `de ellas, ${MOTIVO[m]}`, compiten, si(m)));
  const sinCodigo = compiten.filter((f) => !UN.codigosDeLicitacion(f.r).codigos.length), sin = razon("sin_codigo", "obras con competencia que SECOP publica sin código de actividad", compiten, (f) => [Number(sinCodigo.includes(f)), 1]);
  const ejemplos = Object.keys(MOTIVO).flatMap((m) => compiten.filter((f) => f.motivo === m).slice(0, 4).map((f) => `${m}: ${f.r.entidad} · ${f.r.referencia_del_proceso} · ${String(f.r.descripci_n_del_procedimiento || f.r.nombre_del_procedimiento || "").replace(/\s+/g, " ").slice(0, 150)}`));
  return { titular: `De cada 100 obras con competencia que publican las entidades, la aplicación deja por fuera ${co(total.valor)}.`, cifras: [total, ...motivos, sin], ejemplos };
}

const exacta = (id, que, malos, n, unidad = "casos") => ({ id, que, valor: malos, bajo: null, alto: null, n, ideal: 0, unidad });

/* 8 · LA CAPACIDAD RESIDUAL contra el ejemplo resuelto de la guía oficial (CCE-EICP-GI-22, versión 01, 29-sep-2023):
   tablas 4, 5 y 6 (págs. 13 y 14), saldo del contrato en ejecución (págs. 15 y 16) y Consorcio AB (págs. 20 a 22). */
async function capacidad() {
  const C = []; const ok = (que, dice, guia, tol = 0) => C.push({ que, dice, guia, bien: Math.abs(dice - guia) <= tol });
  for (const [x, p] of [[1, 60], [3, 60], [3.0001, 80], [6, 80], [6.0001, 100], [10, 100], [10.0001, 120]]) ok(`experiencia ${x} veces`, CAP.factorE(x, 1), p);
  for (const [x, p] of [[0, 20], [0.5, 20], [0.51, 25], [0.75, 25], [0.76, 30], [1, 30], [1.01, 35], [1.5, 35], [1.51, 40], [9, 40], [Infinity, 40]]) ok(`liquidez ${x}`, CAP.factorCF(x), p);
  for (const [x, p] of [[0, 0], [1, 20], [5, 20], [6, 30], [10, 30], [11, 40]]) ok(`profesionales ${x}`, CAP.factorCT(x), p);
  const m = EJ.mesesDe("2022-01-12", "2023-05-07", Date.UTC(2022, 8, 1, 12)), obra = { obra: true, v: 15e9, pct: 80 }, S = smmlvHoy();
  ok("saldo del contrato en ejecución", Math.round(CAP.calcSCE([{ ...obra, plazoMeses: 16, restanMeses: 248 / 30 }], "A")), 6200000000, 1); if (m) ok("el mismo saldo desde las fechas del contrato", Math.round(CAP.calcSCE([{ ...obra, plazoMeses: m.plazoMeses, restanMeses: m.restanMeses }], "A2")), 6200000000, 1);
  const a = { id: "A", nombre: "A", ingresoOp: 11e9, liquidez: 1.5, profesionales: 18, expSeg72SMMLV: 70e9 / S, sce: [{ ...obra, plazoMeses: 16, restanMeses: 248 / 30 }] }, b = { id: "B", nombre: "B", ingresoOp: 1.1e9, liquidez: Infinity, profesionales: 6, expSeg72SMMLV: 9e9 / S, sce: [] };
  const d = CAP.detalleCrp({ integrantes: [{ perfil: a, participacion: 0.8 }, { perfil: b, participacion: 0.2 }] }, 2.3e9);
  ok("capacidad de A", Math.round(d.integrantes[0].k), 15250000000, 1); ok("capacidad de B", Math.round(d.integrantes[1].k), 2090000000, 1); ok("capacidad del consorcio AB", Math.round(d.k), 17340000000, 1); ok("capacidad que pide el proceso", CAP.calcCRPC(2.3e9, 10, 9), 2070000000, 1);
  const malos = C.filter((x) => !x.bien);
  return { titular: malos.length ? `La capacidad se aparta de la guía oficial en: ${malos.map((x) => `${x.que} (dice ${x.dice}, la guía ${x.guia})`).join("; ")}.` : `Las ${C.length} comprobaciones de capacidad dan lo mismo que el ejemplo de la guía oficial.`, cifras: [exacta("distintas", "comprobaciones que no dan lo de la guía", malos.length, C.length)] };
}

/* 9 · LAS CUENTAS DEL PRECIO por sorteo: en el piso queda la utilidad prometida, y los ítems suman el precio de la oferta. */
async function cuentas() {
  const r = M.azar(77), entre = (a, b) => a + (b - a) * r(); let piso = 0, casosPiso = 0, items = 0;
  for (let i = 0; i < 10000; i++) {
    const po = Math.round(entre(3e7, 8e10)), cd = Math.round(po * entre(0.4, 0.95)), A = entre(5, 30), I = entre(0, 6), U = entre(1, 12), um = entre(0, 12), ded = entre(0, 12), modo = r() < 0.5 ? "aditivo" : "compuesto";
    const c = (PT.pisoTecho({ presupuesto_oficial: po, costo_directo: cd, aiu: { administracion_pct: A, imprevistos_pct: I, utilidad_pct: U, modo }, utilidad_minima_pct: um, deducciones_pct: ded, baja: { nivel: "x", baja_mediana: entre(-2, 20), procesos_contados: 9, granularidad_utilizada: "entidad" }, iva_utilidad: { variante: ["con_iva", "sin_iva", null][Math.floor(r() * 3)] } }) || {}).cifras; if (!c || c.piso_rentable == null) continue;
    casosPiso++; const f = modo === "compuesto" ? (1 + A / 100) * (1 + I / 100) : 1 + (A + I) / 100, fU = modo === "compuesto" ? f * (1 + um / 100) : f + um / 100; piso = Math.max(piso, Math.abs(c.piso_rentable * (1 - (5 + ded) / 100) - cd * f - cd * (fU - f)));
  }
  for (let k = 0; k < 1500; k++) {
    const filas = Array.from({ length: 1 + Math.floor(r() * 60) }, (_, i) => ({ item_id: "", descripcion: `Actividad ${i}`, unidad: "m2", cantidad: Math.round(entre(0.1, 5000) * 100) / 100, precio_manual: Math.round(entre(500, 9e6) * 100) / 100 })), baja = r() < 0.5, dos = (a, b) => Math.round(entre(a, b) * 100) / 100;
    const x = CALC.calcularPresupuesto({ items: filas, departamento: "Bogotá D.C.", config: { modo_aiu: r() < 0.5 ? "aditivo" : "compuesto", aiu_pct: dos(5, 30), imprevistos_pct: dos(0, 6), utilidad_pct: dos(1, 12), aplicar_ajuste_competitivo: baja, factor_baja: baja ? dos(0, 20) : 0 } }).resumen;
    items = Math.max(items, Math.abs(x.costo_directo_total - filas.reduce((s, f) => s + f.cantidad * f.precio_manual, 0)), Math.abs(x.costo_directo_total + x.administracion + x.imprevistos + x.utilidad - x.precio_venta), Math.abs(x.oferta.costo_directo + x.oferta.administracion + x.oferta.imprevistos + x.oferta.utilidad - x.oferta.precio_sin_iva), Math.abs(x.oferta.precio_sin_iva - x.precio_final));
  }
  return { titular: `En ${(casosPiso + 1500).toLocaleString("es-CO")} casos al azar, las cuentas del precio se apartan como mucho ${co(Math.max(piso, items), 2)} pesos.`, cifras: [exacta("piso", "lo más que se aparta la utilidad que queda al vender en el piso", piso, casosPiso, "pesos"), exacta("items", "lo más que se apartan los ítems del precio de la oferta", items, 1500, "pesos")] };
}

/* 10 · LA REGLA DE EXPERIENCIA DEL CONSORCIO contra probar TODAS las combinaciones de contratos. */
async function experiencia() {
  const r = M.azar(2026), entre = (a, b) => a + (b - a) * r(), entero = (a, b) => Math.floor(entre(a, b + 1)); let distintos = 0, n = 0;
  for (let k = 0; k < 3000; k++) {
    const lista = () => Array.from({ length: entero(1, 6) }, () => Math.round(entre(10, 5000) * 100) / 100), la = lista(), lb = lista(), perfil = (id, l) => ({ id, nombre: id, tamano: "grande", tamano_empresa: "grande", expSeg72MayoresSMMLV: l }), d = perfil("a", la), s = perfil("b", lb), presupuesto = entre(500, 9000);
    const regla = RP.reglaExperiencia({ dueno: d, socio: s, presupuestoSMMLV: presupuesto, tipoContrato: "Obra" }); if (regla.estado === "sin_dato") continue; n++;
    const tope = regla.tope_contratos || RP.maxContratos([d, s], "obra"), hay = { ambos: false, solo_dueno: false, solo_socio: false }, na = la.length, nb = lb.length;
    for (let m = 1; m < 1 << (na + nb); m++) { let i = 0, j = 0, sa = 0, sb = 0; for (let q = 0; q < na; q++) if (m & (1 << q)) { i++; sa += la[q]; } for (let q = 0; q < nb; q++) if (m & (1 << (na + q))) { j++; sb += lb[q]; } if (i + j > tope) continue; const pide = RP.proporcionExigida(i + j, "Obra") * presupuesto; if (sa + sb < pide) continue; if (i && j && sa >= 0.05 * pide && sb >= 0.05 * pide && (sa >= 0.5 * pide || sb >= 0.5 * pide)) hay.ambos = true; if (!j) hay.solo_dueno = true; if (!i) hay.solo_socio = true; }
    const dice = regla.posibles || {}; if (["ambos", "solo_dueno", "solo_socio"].some((x) => !!dice[x] !== hay[x])) distintos++;
  }
  return { titular: distintos ? `La regla de experiencia del consorcio difiere en ${distintos} de ${n} casos de probar todas las combinaciones.` : `La regla de experiencia del consorcio da lo mismo que probar todas las combinaciones de contratos, en ${n} casos.`, cifras: [exacta("distintos", "casos en que la regla no coincide", distintos, n)] };
}

/* 11 · EL INFORME DE EVALUACIÓN: de las obras adjudicadas con tres o más ofertas, a cuántas les encuentra la aplicación el informe,
   la resolución o el acta entre los archivos que publicó la entidad. Lo deciden las funciones reales. Es el dato que dice en
   Mis procesos quién quedó hábil: si no lo encuentra, la pantalla manda a buscarlo en SECOP II.
   ENCONTRAR ALGO NO ES ENCONTRAR LO QUE ES: eligiendo siempre el primer PDF, la cobertura da 100. Por eso va también cuántas veces
   coincide con lo que se escogió a mano, leyendo los nombres y antes de ver qué elegía la aplicación (anotados.json). */
const ANOTADOS = path.join(__dirname, "anotados.json");
async function informePublicado({ carpeta }) {
  const D = path.join(carpeta, "evaluados"), json = (f) => JSON.parse(fs.readFileSync(path.join(D, f), "utf8")), por = new Map(), dia10 = (s) => String(s || "").slice(0, 10) || null;
  for (const f of fs.readdirSync(D).filter((x) => /^(archivos|leidas)_/.test(x))) for (const a of json(f)) por.set(a.proceso, [...(por.get(a.proceso) || []), a]);
  /* como la pantalla: con todos los archivos, sin el tope de lectura, y con el cierre y el día de la adjudicación */
  const elige = (id, cierre, adjudicado) => { const vistos = new Set(), F = (por.get(id) || []).filter((a) => !vistos.has(a.id_documento) && vistos.add(a.id_documento)), pdf = DP.planDeLectura(F, { cierre, sinTope: true }).archivos.filter((a) => a.extension === "pdf"); return { pdf, doc: EV.elegirDocumento(pdf, { cierre, adjudicado }) }; };
  const T = json("obras.json").map((r) => ({ e: entidad(r), r, ...elige(r.id_del_portafolio, dia10(r.fecha_de_recepcion_de), dia10(r.fecha_adjudicacion)) }));
  const A = JSON.parse(fs.readFileSync(ANOTADOS, "utf8")).obras.filter((o) => por.has(o.proceso)).map((o) => { const { doc } = elige(o.proceso, o.cierre, o.adjudicado); return { ...o, doc, bien: doc ? o.valen.includes(doc.id_documento) : !o.valen.length }; });
  if (A.length < 50) throw new Error(`de las obras leídas a mano solo están ${A.length} en la carpeta: vuelva a bajar «evaluados»`);
  if (!T.some((f) => f.pdf.length)) throw new Error("ningún archivo quedó con nombre e identificador: ¿cambiaron las columnas? Un 0 % aquí no sería un dato");
  const total = razon("encuentra", "obras en que encuentra el informe, la resolución o el acta", T, (f) => [Number(!!f.doc), 1], { ideal: 100 });
  const anios = [...new Set(T.map((f) => String(f.r.fecha_adjudicacion).slice(0, 4)))].sort().map((a) => [a, T.filter((f) => String(f.r.fecha_adjudicacion).startsWith(a))]).filter(([, F]) => F.length >= 100).map(([a, F]) => razon(`encuentra_${a}`, `las adjudicadas en ${a}`, F, (f) => [Number(!!f.doc), 1], { ideal: 100 }));
  const coincide = { id: "coincide", que: "obras leídas a mano en que elige uno de los que se escogieron", valor: (100 * A.filter((a) => a.bien).length) / A.length, bajo: null, alto: null, n: A.length, ideal: 100, unidad: "%", tolerancia: 3 };
  const ejemplos = [...A.filter((a) => !a.bien).map((a) => `${a.proceso} (leída a mano): elige ${a.doc ? a.doc.nombre : "ninguno"}`), ...T.filter((f) => !f.doc).map((f) => `${f.r.id_del_portafolio}: ${f.pdf.filter((a) => /evalua|adjudic|recomend|elegib|consolidad/.test(DP.nombrePlegado(a.nombre))).map((a) => a.nombre).slice(0, 3).join(" | ")}`).filter((x) => !x.endsWith(": "))].slice(0, 12);
  return { titular: `La aplicación encuentra el informe, la resolución o el acta en ${co(total.valor)} de cada 100 obras adjudicadas con tres o más ofertas, y en ${A.filter((a) => a.bien).length} de ${A.length} leídas a mano es el que se había escogido.`, cifras: [total, coincide, ...anios], ejemplos };
}

/* `casos`: cuántos tiene que ver para que cuente como medición. Sin eso, una prueba que no compara nada «pasa» con cero diferencias.
   `acepta`: en un anuncio, 5 puntos, que es media decena: con menos, «en 6 de cada 10» sigue siendo «en 6 de cada 10». En un precio, un
   punto del presupuesto. En una cobertura, 10 de cada 100. En una cuenta exacta, nada (o un peso, que es el redondeo). */
const PRUEBAS = {
  "opcion-de-ganar": { pregunta: "¿Ganan tantas ofertas de obra como anuncia la aplicación?", necesita: ["historico"], casos: 1500, acepta: { diferencia: 5 }, medir: opcionDeGanar },
  "lo-que-dice-la-tarjeta": { pregunta: "¿Se presentan tantas empresas como dice la tarjeta?", necesita: ["historico"], casos: 1500, acepta: { sola_diferencia: 5, unas_doble: 10 }, medir: loQueDiceLaTarjeta },
  "una-o-dos-ofertas": { pregunta: "¿Acierta el orden «Las menos peleadas»? ¿Llegan una o dos ofertas tan seguido como espera?", necesita: ["historico"], casos: 1500, acepta: { diferencia: 5, con_anuncio: 10 }, medir: unaODosOfertas },
  "baja-de-referencia": { pregunta: "¿Qué tan lejos queda la baja de referencia de la que hubo en obra?", necesita: ["historico"], casos: 1500, acepta: { error_mediano: 1, con_referencia: 10 }, medir: bajaDeReferencia },
  "ganadores-sin-nit": { pregunta: "¿Cuántas obras adjudicadas se quedan por fuera del índice de baja?", necesita: ["historico"], casos: 1500, acepta: { quedan_por_fuera: 10 }, medir: ganadoresSinNit },
  "referencia-de-precio": { pregunta: "¿Qué tan cerca de lo que pasó quedan los precios que da la pantalla: los dos de licitación y el único de menor cuantía?", necesita: ["historico", "ofertas"], casos: 300, acepta: { hoy_: 1, salen_: 10, se_sabe_licitacion: 10 }, medir: referenciaDePrecio },
  "obras-por-fuera": { pregunta: "¿Qué obras publicadas no deja entrar la aplicación, y por qué?", necesita: ["publicados"], casos: 1000, acepta: { se_descartan: 1 }, medir: obrasPorFuera },
  "informe-publicado": { pregunta: "¿A cuántas obras adjudicadas les encuentra la aplicación su evaluación?", necesita: ["evaluados"], casos: 500, acepta: { encuentra: 10, coincide: 10 }, medir: informePublicado },
  calendario: { pregunta: "¿Hay festivos que la aplicación cuente como días hábiles?", necesita: ["dias"], casos: 400, acepta: { habiles_vacios: 0, festivos_con_actividad: 0 }, medir: calendario },
  capacidad: { pregunta: "¿La capacidad residual da lo mismo que la guía oficial?", necesita: [], casos: 30, acepta: { distintas: 0 }, medir: capacidad },
  cuentas: { pregunta: "¿Cuadran al peso el piso, los ítems y el precio de la oferta?", necesita: [], casos: 9000, acepta: { piso: 1, items: 1 }, medir: cuentas },
  experiencia: { pregunta: "¿La regla de experiencia del consorcio acierta siempre?", necesita: [], casos: 2900, acepta: { distintos: 0 }, medir: experiencia },
};
module.exports = { PRUEBAS, co, ofertasPorProceso, dia };
