"use strict";
/* ============================================================================
   tools/investigacion/datos.js · Los datos abiertos con que se mide, listos en una orden
   ----------------------------------------------------------------------------
     node tools/investigacion/datos.js                              qué conjuntos hay, para qué y cuánto cuestan
     node tools/investigacion/datos.js <carpeta>                    qué hay ya bajado ahí, de qué día y cuántas filas
     node tools/investigacion/datos.js <carpeta> historico dias     baja (o completa) esos conjuntos
     … --desde 2024-01-01     desde cuándo (sin decirlo, 36 meses: 24 para aprender y 12 para probar; `publicados`, 90 días).
                              Queda en el recibo: medir.js no compara dos períodos distintos como si fueran el mismo

   · Solo LEE datos.gov.co (GET, sin clave). No escribe en ningún servicio ni toca la aplicación.
   · La carpeta va FUERA del repositorio: hasta 500 MB, y no se versionan. Una carpeta por corte: SECOP II
     reescribe el conjunto entero en cada carga, así que dos bajadas de días distintos no se mezclan.
   · NINGÚN NIT SALE DE AQUÍ. Una consulta con el NIT de una empresa le dice a un tercero qué procesos mira. Se
     baja el conjunto y se filtra en la máquina; una consulta que filtre por proveedor o por NIT no se manda.
   · Reanudable: un archivo ya bajado y legible no se vuelve a pedir. Cada conjunto deja `_consulta.json` con la
     consulta literal, el día, las filas y la huella de cada archivo: es lo que se cita junto a una cifra. Ese recibo
     se escribe SOLO al terminar bien: sin él, medir.js no mide (`estado`), porque una descarga a medias da cifras
     que parecen buenas.
   Usa `curl` del sistema (respeta el proxy del entorno).
   ============================================================================ */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");
const RAIZ = path.join(__dirname, "..", "..");
const SOCRATA = "https://www.datos.gov.co/resource/";

const COLUMNAS = ["id_del_portafolio", "id_del_proceso", "entidad", "nit_entidad", "codigo_entidad", "departamento_entidad", "ciudad_entidad", "ordenentidad", "modalidad_de_contratacion", "tipo_de_contrato",
  "nombre_del_procedimiento", "codigo_principal_de_categoria", "fase", "estado_del_procedimiento", "precio_base", "fecha_de_publicacion_del", "fecha_de_recepcion_de", "fecha_adjudicacion", "respuestas_al_procedimiento",
  "proveedores_unicos_con", "proveedores_invitados", "numero_de_lotes", "adjudicado", "valor_total_adjudicacion", "nombre_del_proveedor", "nit_del_proveedor_adjudicado", "codigoproveedor"].join(",");
const NO_COMPITEN = "('Contratación Directa (con ofertas)','Enajenación de bienes con subasta','Enajenación de bienes con sobre cerrado','No Definido')";

/* El catálogo. `partes(desde)` son los archivos: [nombre, conjunto, {pares de la consulta}]. */
const CONJUNTOS = {
  historico: {
    para: "lo adjudicado de TODOS los tipos de contrato, con que la aplicación arma sus índices: la opción de ganar, las ofertas que llegan y la baja de referencia. Se aprende con todo y se prueba en obra", costo: "225 MB y medio minuto por 36 meses (medido el 27-dic-2026)",
    partes: (desde) => trimestres(desde).map(([a, b]) => [`${a}.json`, "p6dx-8zbt", { $select: COLUMNAS, $where: `adjudicado='Si' and fecha_de_publicacion_del>='${a}T00:00:00' and fecha_de_publicacion_del<'${b}T00:00:00' and modalidad_de_contratacion not in ${NO_COMPITEN}`, $order: ":id", $limit: 50000 }]),
  },
  dias: {
    para: "cuántos procesos se adjudican y cuántos cierran cada día: un día hábil sin actividad es un festivo que falta", costo: "menos de 1 MB y 1 segundo",
    partes: (desde) => { const y0 = Number(desde.slice(0, 4)), y1 = new Date().getUTCFullYear(), p = []; for (let y = y0; y <= y1; y++) for (const [k, c] of [["adjudican", "fecha_adjudicacion"], ["cierran", "fecha_de_recepcion_de"]]) p.push([`${k}_${y}.json`, "p6dx-8zbt", { $select: `date_trunc_ymd(${c}) as dia, count(*) as n`, $where: `${c} between '${y}-01-01T00:00:00' and '${y}-12-31T23:59:59'`, $group: "dia", $order: "dia", $limit: 2000 }]); return p; },
  },
  publicados: {
    para: "las obras publicadas en los últimos 90 días, abiertas o no, con todas las columnas: qué deja entrar la aplicación y qué descarta", costo: "23 MB y 3 segundos (medido el 26-dic-2026)", dias: 90,
    partes: (desde) => quincenas(desde).map(([a, b]) => [`${a}.json`, "p6dx-8zbt", { $select: "*", $where: `tipo_de_contrato='Obra' and fecha_de_publicacion_del>='${a}T00:00:00' and fecha_de_publicacion_del<'${b}T00:00:00'`, $order: ":id", $limit: 50000 }]),
  },
  ofertas: { para: "cada oferta de licitación, menor cuantía y régimen especial: a cuánto ofertan los demás", costo: "275 MB y entre 14 y 27 minutos (medido el 26 y el 27-dic-2026)", con: ["bash", "tools/analisis/plan_precio/cuatro_metodos_descargar.sh"] },
  minima: { para: "la mínima cuantía de obra desde 2022, con las ofertas de lo recibido desde 2025 (las de antes están en otros conjuntos y este programa no las pide): a qué precio se gana", costo: "15 MB y 6 minutos (medido el 26-dic-2026)", con: ["node", "tools/analisis/plan_precio/minima_descargar.js"] },
  evaluados: { para: "600 obras adjudicadas al azar y los nombres de sus archivos: en cuántas encuentra la aplicación el informe de evaluación", costo: "17 MB y menos de 30 segundos (medido el 27-dic-2026)", con: ["node", "tools/investigacion/evaluados_descargar.js"] },
};

function trimestres(desde) {
  const fin = new Date(), s = []; let [y, m] = desde.split("-").map(Number); m = Math.floor((m - 1) / 3) * 3 + 1;
  const t = (a, b) => `${a}-${String(b).padStart(2, "0")}-01`;
  while (new Date(`${t(y, m)}T00:00:00Z`) <= fin) { const a = t(y, m); m += 3; if (m > 12) { m = 1; y++; } s.push([a, t(y, m)]); }
  return s;
}
const enDia = (ms) => new Date(ms).toISOString().slice(0, 10), haceDias = (n) => enDia(Date.now() - n * 864e5);
function quincenas(desde) { const s = [], fin = Date.now() + 864e5; for (let t = Date.parse(`${desde}T00:00:00Z`); t < fin; t += 15 * 864e5) s.push([enDia(t), enDia(t + 15 * 864e5)]); return s; }
const hace36Meses = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 36); return d.toISOString().slice(0, 10); };

/* La cerradura del NIT. Se puede PEDIR la columna (viene en el conjunto entero); lo que no se puede es NOMBRAR a nadie, en
   ninguna parte de la consulta: `$select=case(nit='…')` o `$order=nit='…'` le dicen a quien la recibe lo mismo que un filtro
   (28-dic-2026: ocho de once maneras de mandar uno se colaban por mirar solo `$where`).
   Se cierra al revés, por lo que SÍ puede ir: entre comillas, solo una fecha, el número de un proceso, o un valor de las listas
   cerradas de abajo; y sueltos, solo números de menos de siete cifras. Todo lo demás no se manda. */
const PARAMETROS = ["$select", "$where", "$having", "$group", "$order", "$limit", "$offset"];
const LISTAS_CERRADAS = ["modalidad_de_contratacion", "tipo_de_contrato", "adjudicado"];
const FECHA = "\\d{4}-\\d{2}-\\d{2}(?:T[\\d:.]+)?";
function sinNit(pares) {
  const no = (por) => { throw new Error(`esta consulta ${por} y no se manda: baje el conjunto entero y filtre aquí (${JSON.stringify(pares).slice(0, 160)})`); };
  const raro = Object.keys(pares).find((k) => !PARAMETROS.includes(k)); if (raro) no(`filtra por «${raro}»`);
  if (/nit|documento|proveedor|adjudicatario|contratista/i.test(`${pares.$where || ""} ${pares.$having || ""}`)) no("filtra por NIT o por proveedor");
  const lista = LISTAS_CERRADAS.join("|"), T = "'(?:[^']|'')*'";
  for (const k of ["$select", "$where", "$having", "$group", "$order"]) {
    const queda = String(pares[k] ?? "")
      .replace(new RegExp(`\\b(?:${lista})\\s*(?:=|!=|(?:not\\s+)?like|(?:not\\s+)?in)\\s*(?:${T}|\\(\\s*${T}(?:\\s*,\\s*${T})*\\s*\\))`, "gi"), "lista")
      .replace(new RegExp(`'(?:${FECHA}|CO1\\.[A-Z]+\\.\\d+)'`, "g"), "dato");
    if (/['"]/.test(queda)) no(`lleva en ${k} un texto que no es una fecha, un proceso ni una modalidad`);
    if (/\blike\b|starts_with|contains|upper\s*\(|lower\s*\(/i.test(queda)) no("busca un nombre por pedazos");
    if (/\d{7,}|\d[.,\s\u00a0]\d{3}|\de[+-]?\d/i.test(queda)) no(`lleva en ${k} un número con pinta de NIT`);
  }
  return pares;
}
/* Fuera del repositorio DE VERDAD: `<repo>/..datos` está dentro, y un enlace puede llevar adentro desde cualquier parte. */
function carpetaSegura(d) {
  const x = path.resolve(d); let hay = x; while (!fs.existsSync(hay)) hay = path.dirname(hay);
  const real = path.join(fs.realpathSync(hay), path.relative(hay, x)), dentro = path.relative(fs.realpathSync(RAIZ), real);
  if (dentro !== ".." && !dentro.startsWith(`..${path.sep}`) && !path.isAbsolute(dentro)) throw new Error("la carpeta de datos va FUERA del repositorio: son cientos de MB y no se versionan");
  return x;
}
const lista = (f) => { try { const j = JSON.parse(fs.readFileSync(f, "utf8")); return Array.isArray(j) ? j : null; } catch { return null; } };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const curl = (salida, url, pares) => new Promise((ok) => {
  const a = ["-sS", "-m", "280", "-G", url, "-o", salida, "-w", "%{http_code}"]; for (const [k, v] of Object.entries(pares)) a.push("--data-urlencode", `${k}=${v}`);
  const h = spawn("curl", a); let t = "", e = ""; h.stdout.on("data", (d) => (t += d)); h.stderr.on("data", (d) => (e += d)); h.on("error", (x) => ok({ codigo: "sin curl", error: x.message })); h.on("close", () => ok({ codigo: t.trim(), error: e.trim().slice(0, 200) }));
});

/* Una parte, con cinco intentos. Una lista que llega al tope pudo cortarse: se trata como fallo, no como dato. */
async function parte(dir, [nombre, conjunto, pares]) {
  const f = path.join(dir, nombre), ya = lista(f); if (ya) return { nombre, filas: ya.length, nueva: false };
  sinNit(pares); let ultimo = "";
  for (let i = 1; i <= 5; i++) {
    const r = await curl(`${f}.tmp`, `${SOCRATA}${conjunto}.json`, pares), j = r.codigo === "200" ? lista(`${f}.tmp`) : null;
    if (j && j.length >= pares.$limit) throw new Error(`${nombre}: llegó al tope de ${pares.$limit} filas y pudo cortarse; parta el rango en pedazos más chicos`);
    if (j) { fs.renameSync(`${f}.tmp`, f); return { nombre, filas: j.length, nueva: true }; }
    ultimo = `HTTP ${r.codigo} ${r.error || ""}`.trim(); await dormir((/429/.test(ultimo) ? 15000 : 3000) * i);
  }
  throw new Error(`${nombre}: no se pudo bajar (${ultimo})`);
}

async function bajar(carpeta, conjunto, { desde = null, aLaVez = 4, avisar = console.log } = {}) {
  const C = CONJUNTOS[conjunto]; if (!C) throw new Error(`no hay un conjunto «${conjunto}»: ${Object.keys(CONJUNTOS).join(", ")}`);
  desde = desde || (C.dias ? haceDias(C.dias) : hace36Meses());
  const dir = path.join(carpetaSegura(carpeta), conjunto); fs.mkdirSync(dir, { recursive: true });
  const viejo = path.join(dir, "_consulta.json"); if (fs.existsSync(viejo)) fs.renameSync(viejo, path.join(dir, "_consulta_anterior.json")); // mientras se completa no hay recibo: si se corta, no queda uno que diga que está entero
  if (C.con) { const r = spawnSync(C.con[0], [path.join(RAIZ, C.con[1]), dir], { stdio: "inherit" }); if (r.status !== 0) throw new Error(`${C.con[1]} terminó con código ${r.status}`); const f = fallidas(dir); if (f) throw new Error(`${C.con[1]}: quedaron ${f} pedazos sin bajar; la misma orden retoma donde quedó`); return anotar(dir, conjunto, { programa: C.con[1] }); }
  const partes = C.partes(desde), cola = [...partes], fallos = [], vacias = [], molde = moldeDe(partes), fMolde = path.join(dir, "_molde.txt");
  if (fs.existsSync(fMolde) ? fs.readFileSync(fMolde, "utf8") !== molde : fs.readdirSync(dir).some((x) => /^\d.*\.json$/.test(x))) throw new Error(`${dir} tiene archivos de otra consulta (cambiaron las columnas o el filtro del catálogo) y se mezclarían: use una carpeta nueva`);
  fs.writeFileSync(fMolde, molde);
  await Promise.all(Array.from({ length: aLaVez }, async () => { while (cola.length) { const p = cola.shift(); try { const r = await parte(dir, p); if (!r.filas && p !== partes[partes.length - 1]) { fs.unlinkSync(path.join(dir, r.nombre)); vacias.push(r.nombre); } avisar(`   ${conjunto}/${r.nombre}: ${r.filas} filas${r.nueva ? "" : " (ya estaba)"}`); } catch (e) { fallos.push(e.message); } } }));
  if (fallos.length) throw new Error(`faltan partes de «${conjunto}»; la misma orden retoma donde quedó: ${fallos.join(" · ")}`);
  if (vacias.length) throw new Error(`«${conjunto}» vino vacío en ${vacias.join(", ")}: eso no es «cero procesos», es que la fuente no los trae hoy. No se midió nada`);
  return anotar(dir, conjunto, { fuente: SOCRATA + partes[0][1], desde, consulta: partes[partes.length - 1][2].$where });
}
/* Qué se pide, sin las fechas de cada parte: si cambia, lo ya bajado es de otra consulta. */
const moldeDe = (partes) => [...new Set(partes.map(([, c, p]) => JSON.stringify([c, p.$select, String(p.$where || "").replace(/\d{4}-\d{2}-\d{2}/g, "AAAA-MM-DD"), p.$group || null])))].sort().join("\n");
const fallidas = (dir) => { const f = path.join(dir, "tandas_fallidas.txt"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).length : 0; };
const archivosDe = (dir, dentro = "") => fs.readdirSync(path.join(dir, dentro), { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? archivosDe(dir, path.join(dentro, x.name)) : x.name.endsWith(".json") && !x.name.startsWith("_") ? [path.join(dentro, x.name)] : [])).sort();

/* El recibo del conjunto: qué se pidió, cuándo, cuántas filas y la huella de cada archivo. */
function anotar(dir, conjunto, extra) {
  const f = path.join(dir, "_consulta.json"), archivos = {};
  for (const n of archivosDe(dir)) { const b = fs.readFileSync(path.join(dir, n)); archivos[n] = { filas: (lista(path.join(dir, n)) || []).length, bytes: b.length, bajado: fs.statSync(path.join(dir, n)).mtime.toISOString().slice(0, 10), sha256: crypto.createHash("sha256").update(b).digest("hex").slice(0, 16) }; }
  const A = Object.values(archivos), recibo = { conjunto, ...extra, bajado: [...new Set(A.map((x) => x.bajado))].sort(), filas: A.reduce((s, x) => s + x.filas, 0), archivos };
  fs.writeFileSync(f, `${JSON.stringify(recibo, null, 1)}\n`); return recibo;
}
const huella = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex").slice(0, 16);
const recibo = (carpeta, conjunto) => { try { return JSON.parse(fs.readFileSync(path.join(carpeta, conjunto, "_consulta.json"), "utf8")); } catch { return null; } };
/* ¿Se puede medir con esto? `{ ok, recibo, porque }`. Lo que está a medias no se mide: da cifras que parecen buenas. */
function estado(carpeta, conjunto) {
  const dir = path.join(carpeta, conjunto), r = recibo(carpeta, conjunto), no = (porque) => ({ ok: false, recibo: r, porque });
  if (!fs.existsSync(dir)) return no("no está");
  if (!r) return no("la descarga quedó a medias: hay archivos sin su recibo (_consulta.json)");
  if (fallidas(dir)) return no(`${fallidas(dir)} pedazos sin bajar`);
  const falta = Object.entries(r.archivos).filter(([n, a]) => { const f = path.join(dir, n); return !fs.existsSync(f) || (a.sha256 != null && huella(f) !== a.sha256); }).map(([n]) => n); // por la huella y no por el tamaño: una cifra cambiada pesa lo mismo
  if (falta.length) return no(`cambiaron o faltan ${falta.length} archivos desde que se bajó (${falta.slice(0, 3).join(", ")})`);
  return r.filas > 0 ? { ok: true, recibo: r, porque: null } : no("no trae ni una fila");
}

module.exports = { CONJUNTOS, trimestres, sinNit, carpetaSegura, parte, bajar, recibo, estado, anotar, moldeDe, curl, SOCRATA };

if (require.main === module) (async () => {
  const a = process.argv.slice(2), i = a.indexOf("--desde"), desde = i < 0 ? undefined : a.splice(i, 2)[1], [carpeta, ...pedidos] = a;
  if (!carpeta) { for (const [k, c] of Object.entries(CONJUNTOS)) console.log(`${k.padEnd(10)} ${c.para}\n${" ".repeat(11)}${c.costo}`); console.log("\nnode tools/investigacion/datos.js <carpeta fuera del repositorio> <conjunto> […]"); return; }
  if (desde && !/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error("--desde AAAA-MM-DD");
  carpetaSegura(carpeta);
  for (const p of pedidos) { const t = Date.now(), r = await bajar(carpeta, p, desde ? { desde } : {}); console.log(`${p}: ${r.filas} filas en ${Math.round((Date.now() - t) / 1000)} s`); }
  if (!pedidos.length) for (const k of Object.keys(CONJUNTOS)) { const { ok, recibo: r, porque } = estado(carpeta, k); console.log(`${k.padEnd(10)} ${ok ? `${r.filas} filas · bajado ${r.bajado.join(" y ")}${r.bajado.length > 1 ? " · OJO: dos días distintos en la misma carpeta" : ""}` : porque}`); }
})().catch((e) => { console.error(e.message); process.exit(1); });
