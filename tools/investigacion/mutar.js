"use strict";
/* ============================================================================
   tools/investigacion/mutar.js · ¿Las pruebas se darían cuenta si esta regla se daña?
   ----------------------------------------------------------------------------
   Cambia UNA cosa a la vez en una COPIA del árbol (un «>=» por «>», un «+» por «-», un año por el
   siguiente) y corre los bloques de la suite que usan ese archivo. Si todos siguen en verde, nadie
   vigila esa línea: falta la prueba, o el cambio no altera nada (y entonces la línea quizá sobra).
   El árbol de trabajo no se toca: todo pasa en una carpeta temporal que se borra al terminar.

     node tools/investigacion/mutar.js lib/salario_minimo.js       un archivo entero
     node tools/investigacion/mutar.js --cambio                    solo lo cambiado en lib/, public/ y api/ frente a
                                                                   la última versión guardada
     node tools/investigacion/mutar.js --cambio lib/reparto.js     …y de eso, un archivo
     … --lineas 40-90      solo ese rango           … --bloque "rótulo"   solo ese bloque (se puede repetir)
     … --tope 200          cuántos cambios          … --hasta 15          descarta los bloques de más de 15 s
     … --desde <versión>   compara con otra versión (con lo ya guardado, `--desde origin/main`)  … --a-la-vez 4
   Con --cambio, además, cada pedazo cambiado se devuelve a COMO ESTABA, uno por uno, y si tiene varias líneas también cada
   línea sola (la de antes, o ninguna): dos líneas seguidas van en un pedazo, y la prueba de una tapaba el hueco de la otra.
   Si ninguna prueba lo nota, ese arreglo no tiene cerradura. Así entra también una línea BORRADA, que no se puede dañar
   porque ya no está. Esos van todos; `--tope` solo limita los otros (con `--tope 0`, solo esos). Lo que cambió y aquí no se
   prueba (un .html, un archivo nuevo sin nada que dañar) se nombra: callarlo se lee como «todo vigilado».
   Termina con código 1 si alguno sobrevive y con 2 si no hubo nada que probar. La secuencia integrada de la suite («iteraciones») no se corre
   aquí: un sobreviviente se confirma leyendo la línea, no se da por hueco sin mirarlo.
   Para no correr de más, primero se mira qué bloques PASAN por cada línea (con la cobertura de Node) y cuáles leen el
   archivo como TEXTO (los censos, y las pruebas que sacan una función de la pantalla y la corren aparte): solo esos se
   corren. Una línea que ninguno vigila se informa aparte, sin gastar tiempo. La idea es la de las pruebas por mutación (StrykerJS,
   Apache-2.0); aquí está escrita de nuevo porque aquel exige package.json y este proyecto no lo tiene.
   ============================================================================ */
const fs = require("fs"), path = require("path");
const { spawnSync, execFileSync } = require("child_process");
const { bloquesDeLaSuite, copiar, correrBloque, enCarpeta, hilos } = require("./bloques.js");
const RAIZ = path.join(__dirname, "..", "..");

/* Qué caracteres son CÓDIGO (1): ni comentario (0), ni texto entre comillas ni expresión regular (2). Mutar un texto
   no prueba una regla. Lo que va dentro de `${…}` en una plantilla sí es código. */
function mascaraDeCodigo(fuente) {
  const m = new Uint8Array(fuente.length).fill(2), pila = [];
  let i = 0, previo = "", llaves = 0;
  const n = fuente.length;
  const puedeSerRegex = () => previo === "" || /[(,=:[!&|?{};+\-*%~^<>]/.test(previo) || /(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do)$/.test(fuente.slice(Math.max(0, i - 12), i).trimEnd());
  const plantilla = () => { while (i < n) { if (fuente[i] === "\\") { i += 2; continue; } if (fuente[i] === "`") { i++; previo = "`"; return; } if (fuente[i] === "$" && fuente[i + 1] === "{") { pila.push(llaves); llaves = 0; i += 2; previo = "{"; return; } i++; } };
  while (i < n) {
    const c = fuente[i], d = fuente[i + 1];
    if (c === "/" && d === "/") { while (i < n && fuente[i] !== "\n") m[i++] = 0; continue; }
    if (c === "/" && d === "*") { const f = fuente.indexOf("*/", i + 2), z = f < 0 ? n : f + 2; m.fill(0, i, z); i = z; continue; }
    if (c === "'" || c === '"') { i++; while (i < n && fuente[i] !== c && fuente[i] !== "\n") i += fuente[i] === "\\" ? 2 : 1; i++; previo = c; continue; }
    if (c === "`") { i++; plantilla(); continue; }
    if (c === "/" && puedeSerRegex()) { let clase = false; i++; while (i < n && fuente[i] !== "\n") { if (fuente[i] === "\\") { i += 2; continue; } if (fuente[i] === "[") clase = true; else if (fuente[i] === "]") clase = false; else if (fuente[i] === "/" && !clase) break; i++; } i++; while (/[a-z]/.test(fuente[i] || "")) i++; previo = "/"; continue; }
    if (c === "{") llaves++;
    if (c === "}") { if (pila.length && llaves === 0) { llaves = pila.pop(); i++; plantilla(); continue; } llaves--; }
    m[i] = 1; if (!/\s/.test(c)) previo = c; i++;
  }
  return m;
}

/* Los cambios: cada uno es un error que alguien puede cometer de verdad. */
const OPERADORES = [
  [/>=/g, ">"], [/<=/g, "<"], [/(?<![=>-])>(?![=>])/g, ">="], [/(?<![<])<(?![=<])/g, "<="],
  [/===/g, "!=="], [/!==/g, "==="], [/(?<![=!])==(?!=)/g, "!="], [/!=(?!=)/g, "=="],
  [/&&/g, "||"], [/\|\|/g, "&&"], [/!(?=[A-Za-z_$(])/g, ""],
  [/(?<= )\+(?= )/g, "-"], [/(?<= )-(?= )/g, "+"], [/(?<= )\*(?= )/g, "/"], [/(?<= )\/(?= )/g, "*"],
  [/\btrue\b/g, "false"], [/\bfalse\b/g, "true"],
  [/Math\.max\b/g, "Math.min"], [/Math\.min\b/g, "Math.max"], [/Math\.floor\b/g, "Math.ceil"], [/Math\.ceil\b/g, "Math.floor"],
  [/(?<![\w$.])\d+(?:\.\d+)?(?![\w$.])/g, (t) => (t.includes(".") ? String(Number((Number(t) * 1.5).toPrecision(6))) : String(Number(t) + 1))],
];

/* Todos los cambios posibles de un archivo, en orden. `lineas`: conjunto de números de línea, o null. */
function mutantesDe(fuente, lineas) {
  const cod = mascaraDeCodigo(fuente), inicio = [0], salida = [];
  for (let i = 0; i < fuente.length; i++) if (fuente[i] === "\n") inicio.push(i + 1);
  const lineaDe = (p) => { let a = 0, b = inicio.length - 1; while (a < b) { const c = (a + b + 1) >> 1; if (inicio[c] <= p) a = c; else b = c - 1; } return a + 1; };
  for (const [re, por] of OPERADORES) for (const m of fuente.matchAll(re)) {
    let dentro = m[0].length > 0; for (let k = 0; k < m[0].length; k++) if (cod[m.index + k] !== 1) dentro = false;
    if (!dentro) continue;
    const linea = lineaDe(m.index); if (lineas && !lineas.has(linea)) continue;
    const nuevo = typeof por === "function" ? por(m[0]) : por;
    if (nuevo === m[0]) continue;
    salida.push({ linea, columna: m.index - inicio[linea - 1] + 1, pos: m.index, de: m[0], a: nuevo });
  }
  return salida.sort((x, y) => x.pos - y.pos);
}
const aplicar = (fuente, x) => fuente.slice(0, x.pos) + x.a + fuente.slice(x.pos + x.de.length);

/* Los bloques de la suite que nombran el archivo, y los que recorren carpetas (los censos no lo nombran): los que lo pueden vigilar. */
const bloquesDe = (archivo, suite) => bloquesDeLaSuite(suite).filter(({ texto }) => texto.includes(`${archivo}"`) || texto.includes(`"${path.basename(archivo)}"`) || texto.includes("readdirSync")).map(({ rotulo }) => rotulo);

/* Lo cambiado frente a una versión guardada: `blancos` {archivo: Set(líneas)}, donde un archivo nuevo entra entero (null);
   `trozos` {archivo: [{linea, puestas, antes}]}, cada pedazo con el texto que tenía (uno sin líneas puestas es un borrado); y
   `otros`, lo que cambió en esas carpetas y no es .js, o ya no está. */
function lineasCambiadas(desde, raiz = RAIZ) {
  const git = (...a) => execFileSync("git", a, { cwd: raiz, encoding: "utf8", maxBuffer: 1 << 28 }), blancos = {}, trozos = {}; let actual = null, viejo = false, t = null;
  for (const l of git("diff", "-U0", "--no-color", "--no-renames", desde, "--", "lib", "public", "api").split("\n")) {
    if (l.startsWith("diff --git ")) { actual = t = null; continue; } if (!t && l.startsWith("--- ")) { viejo = l !== "--- /dev/null"; continue; }
    if (!t && l.startsWith("+++ ")) { actual = /^\+\+\+ b\/(.+\.js)$/.test(l) ? l.slice(6) : null; continue; }
    const h = l.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/);
    if (h) { if (!actual) continue; t = { linea: Number(h[1]), puestas: h[2] == null ? 1 : Number(h[2]), antes: "" }; blancos[actual] ||= new Set(); for (let k = 0; k < t.puestas; k++) blancos[actual].add(t.linea + k); if (viejo) (trozos[actual] ||= []).push(t); }
    else if (t && l.startsWith("-")) t.antes += `${l.slice(1)}\n`;
  }
  const nuevos = git("ls-files", "--others", "--exclude-standard", "--", "lib", "public", "api").split("\n").filter(Boolean);
  for (const f of nuevos) if (f.endsWith(".js")) blancos[f] = null;
  const otros = [...git("diff", "--name-only", "--no-renames", desde, "--", "lib", "public", "api").split("\n").filter(Boolean), ...nuevos].filter((f) => !(f in blancos));
  return { blancos, trozos, otros };
}
/* Cada pedazo, devuelto a como estaba, y cada línea de uno de varias, sola: con tantas líneas antes como ahora, la que ocupaba
   su sitio; si no, sin ella. Uno que solo cambió comentarios no cuenta: el código es el mismo. */
function comoEstaba(fuente, trozos) {
  const inicio = [0]; for (let i = 0; i < fuente.length; i++) if (fuente[i] === "\n") inicio.push(i + 1);
  const sinComentarios = (s) => { const m = mascaraDeCodigo(s); let r = ""; for (let i = 0; i < s.length; i++) if (m[i] && !/\s/.test(s[i])) r += s[i]; return r; }, ahora = sinComentarios(fuente);
  const pedazo = (linea, puestas, antes, mas) => { const a = puestas ? linea - 1 : linea, pos = inicio[a] ?? fuente.length; return { linea, columna: 1, pos, de: fuente.slice(pos, inicio[a + puestas] ?? fuente.length), a: antes, trozo: true, ...mas }; };
  return trozos.flatMap((t) => {
    const viejas = t.antes.split("\n").slice(0, -1), iguales = viejas.length === t.puestas;
    return [pedazo(t.linea, t.puestas, t.antes), ...(t.puestas > 1 ? Array.from({ length: t.puestas }, (_, i) => pedazo(t.linea + i, 1, iguales ? `${viejas[i]}\n` : "", { suelta: true })) : [])];
  }).filter((x) => sinComentarios(aplicar(fuente, x)) !== ahora);
}

/* Por dónde pasó un bloque: {archivo: [los rangos de cada carga del archivo]}, leído de la cobertura que escribe Node. */
function pasosDe(carpeta, dir, archivos) {
  const sale = {}; if (!fs.existsSync(carpeta)) return sale;
  for (const f of fs.readdirSync(carpeta)) { let j; try { j = JSON.parse(fs.readFileSync(path.join(carpeta, f), "utf8")); } catch { continue; } for (const s of j.result || []) { const a = archivos.find((x) => s.url.endsWith(`${path.basename(dir)}/${x}`)); if (a) (sale[a] ||= []).push(s.functions.flatMap((g) => g.ranges)); } }
  fs.rmSync(carpeta, { recursive: true, force: true }); return sale;
}
/* Los archivos del árbol que un bloque leyó como texto (los escribe precarga.js). */
function textosDe(carpeta, dir) {
  const sale = new Set(); if (!fs.existsSync(carpeta)) return sale;
  for (const f of fs.readdirSync(carpeta)) for (const l of fs.readFileSync(path.join(carpeta, f), "utf8").split("\n")) if (l.startsWith(dir + path.sep)) sale.add(path.relative(dir, l).replace(/\\/g, "/"));
  fs.rmSync(carpeta, { recursive: true, force: true }); return sale;
}
/* El rango más chico que contiene la posición dice cuántas veces se ejecutó. */
const paso = (cargas, pos) => (cargas || []).some((rangos) => { let r = null; for (const x of rangos) if (x.startOffset <= pos && pos < x.endOffset && (!r || x.endOffset - x.startOffset <= r.endOffset - r.startOffset)) r = x; return !!r && r.count > 0; });

/* Las líneas de aquí son largas: se enseña el pedazo donde va el cambio, con él entre ⟦ ⟧. De uno devuelto, cómo empieza. */
const alrededor = (x) => { if (x.trozo) { const s = (x.de || x.a).trim().replace(/\s+/g, " "); return `${x.de ? "" : "borrado: "}${s.slice(0, 150)}${s.length > 150 ? "…" : ""}`; } const i = x.fuente.lastIndexOf("\n", x.pos - 1) + 1, f = x.fuente.indexOf("\n", x.pos), a = Math.max(i, x.pos - 70), z = Math.min(f < 0 ? x.fuente.length : f, x.pos + x.de.length + 70); return `${a > i ? "…" : ""}${x.fuente.slice(a, x.pos).trimStart()}⟦${x.de}⟧${x.fuente.slice(x.pos + x.de.length, z)}${z < f ? "…" : ""}`; };

/* Node cuenta el «||» y el «&&» con lo que va a su DERECHA, que muchas veces no se evalúa: se mira lo que va antes. */
const donde = (x) => { let p = x.pos; if (x.de === "||" || x.de === "&&") do p--; while (p > 0 && /\s/.test(x.fuente[p])); return p; };
/* Por un pedazo se pasa si se pasa por alguna parte de él; por uno borrado, si se pasa por lo que tiene al lado. */
function sitios(x) {
  if (!x.trozo) return [donde(x)]; const m = mascaraDeCodigo(x.fuente), codigo = (p) => m[p] === 1 && !/\s/.test(x.fuente[p]), L = [];
  for (let p = x.pos; p < x.pos + x.de.length; p++) if (codigo(p)) L.push(p);
  if (!L.length) { let a = x.pos - 1, z = x.pos + x.de.length; while (a > 0 && !codigo(a)) a--; while (z < x.fuente.length - 1 && !codigo(z)) z++; return [a, z]; }
  const salto = Math.ceil(L.length / 300); return L.filter((_, i) => i % salto === 0);
}

async function mutar({ blancos, trozos = {}, bloques = [], tope = 200, hastaS = 15, aLaVez = hilos(), avisar = () => {} }) {
  return enCarpeta("mutar-", async (base) => {
    const dirs = Array.from({ length: aLaVez }, (_, i) => path.join(base, String(i))); for (const d of dirs) copiar(d);
    /* Primero cada bloque sin cambiar nada: uno que ya sale en rojo no puede vigilar, y uno lento se descarta y se dice. */
    const porArchivo = {}, medidos = new Map(), pasos = new Map(), textos = new Map(), fuera = [], archivos = Object.keys(blancos);
    for (const f of Object.keys(blancos)) porArchivo[f] = bloques.length ? bloques : bloquesDe(f);
    const cola = [...new Set(Object.values(porArchivo).flat())];
    /* lo que la suite lee ella misma, sin correr ningún bloque, no es vigilancia de nadie */
    const suyo = path.join(dirs[0], ".leidos"); await correrBloque(dirs[0], "(ningún bloque se llama así)", 60000, { LEIDOS: suyo }); const comunes = textosDe(suyo, dirs[0]);
    await Promise.all(dirs.map(async (d) => { while (cola.length) { const b = cola.shift(), t0 = Date.now(), c = path.join(d, ".cobertura"), e = path.join(d, ".leidos"), r = await correrBloque(d, b, bloques.length ? 600000 : hastaS * 1000, { NODE_V8_COVERAGE: c, LEIDOS: e }); const P = pasosDe(c, d, archivos), T = textosDe(e, d); if (r.codigo === 0) { medidos.set(b, Date.now() - t0); pasos.set(b, P); textos.set(b, new Set([...T].filter((f) => !comunes.has(f)))); } else fuera.push(`${b} (${r.codigo === "tiempo" ? `más de ${hastaS} s` : "ya sale en rojo"})`); } }));
    if (bloques.length && fuera.length) throw new Error(`sin cambiar nada ya falla: ${fuera.join(" · ")}`);
    for (const f of Object.keys(porArchivo)) porArchivo[f] = porArchivo[f].filter((b) => medidos.has(b)).sort((a, b) => medidos.get(a) - medidos.get(b));
    const todos = [], devueltos = [];   // se lee de la COPIA: si el árbol se sigue editando, las posiciones ya no serían las que se probaron
    for (const [archivo, lineas] of Object.entries(blancos)) { const fuente = fs.readFileSync(path.join(dirs[0], archivo), "utf8"); for (const x of mutantesDe(fuente, lineas)) todos.push({ archivo, fuente, ...x }); for (const x of comoEstaba(fuente, trozos[archivo] || [])) devueltos.push({ archivo, fuente, ...x }); }
    /* Si no caben todos se reparten parejo a lo largo del archivo, y se dice cuántos quedaron sin probar. */
    const lista = [...devueltos, ...(todos.length <= tope ? todos : Array.from({ length: tope }, (_, i) => todos[Math.floor((i * todos.length) / tope)]))];
    const vivos = [], invalidos = [], sinPasar = [], porTiempo = []; let hechos = 0, siguiente = 0;
    const obrero = async (dir) => {
      while (siguiente < lista.length) {
        const x = lista[siguiente++], f = path.join(dir, x.archivo), S = sitios(x), vigilan = porArchivo[x.archivo].filter((b) => textos.get(b).has(x.archivo) || S.some((p) => paso(pasos.get(b)[x.archivo], p)));
        if (!vigilan.length) { sinPasar.push(x); hechos++; continue; }
        fs.writeFileSync(f, aplicar(x.fuente, x));
        if (spawnSync(process.execPath, ["--check", f], { stdio: "ignore" }).status !== 0) invalidos.push(x);
        else { let visto = false; for (const b of vigilan) { const { codigo } = await correrBloque(dir, b, medidos.get(b) * 5 + 15000); if (codigo !== 0) { visto = true; if (codigo === "tiempo") porTiempo.push(x); break; } } if (!visto) vivos.push(x); }
        fs.writeFileSync(f, x.fuente); hechos++; if (hechos % 25 === 0) avisar(hechos, lista.length);
      }
    };
    await Promise.all(dirs.map(obrero));
    /* un archivo cambiado del que no se probó nada: o ningún bloque pasa por él ni lo lee, o no tiene qué dañar */
    const sinNada = archivos.filter((f) => !lista.some((x) => x.archivo === f)).map((archivo) => ({ archivo, tocado: porArchivo[archivo].some((b) => textos.get(b).has(archivo) || (pasos.get(b)[archivo] || []).length > 0) }));
    const enOrden = (l) => l.sort((p, q) => (p.archivo + String(p.linea).padStart(6)).localeCompare(q.archivo + String(q.linea).padStart(6))).map(enLinea), enLinea = (x) => ({ archivo: x.archivo, linea: x.linea, de: x.de, a: x.a, trozo: !!x.trozo, suelta: !!x.suelta, texto: alrededor(x) });
    /* «Probado» es que una prueba corrió con el cambio puesto: ni uno que no compila ni uno por el que nadie pasa. */
    return { bloques: Object.fromEntries(Object.entries(porArchivo).map(([f, b]) => [f, b.length])), fuera, posibles: todos.length, devueltos: devueltos.length, faltaron: devueltos.length + todos.length - lista.length, probados: lista.length - invalidos.length - sinPasar.length, invalidos: invalidos.length, porTiempo: porTiempo.length, sinNada, vivos: enOrden(vivos), sinPasar: enOrden(sinPasar) };
  });
}

module.exports = { mascaraDeCodigo, mutantesDe, aplicar, bloquesDe, lineasCambiadas, comoEstaba, textosDe, mutar };

if (require.main === module) (async () => {
  const a = process.argv.slice(2), valor = (k, d) => { const i = a.indexOf(k); return i < 0 ? d : a[i + 1]; };
  const bloques = a.filter((x, i) => a[i - 1] === "--bloque"), archivo = a.find((x, i) => !x.startsWith("--") && (!(a[i - 1] || "").startsWith("--") || a[i - 1] === "--cambio"));
  if (!archivo && !a.includes("--cambio")) { console.log(fs.readFileSync(__filename, "utf8").split("*/")[0].split("\n").slice(3).join("\n")); process.exit(2); }
  let blancos, trozos = {}, otros = []; const desde = valor("--desde", "HEAD"), suRuta = archivo && path.relative(RAIZ, path.resolve(archivo)).replace(/\\/g, "/");
  if (a.includes("--cambio")) { ({ blancos, trozos, otros } = lineasCambiadas(desde)); if (archivo) { blancos = suRuta in blancos ? { [suRuta]: blancos[suRuta] } : {}; otros = []; } }
  else { const r = (valor("--lineas") || "").match(/^(\d+)-(\d+)$/); blancos = { [suRuta]: r ? new Set(Array.from({ length: r[2] - r[1] + 1 }, (_, i) => Number(r[1]) + i)) : null }; }
  const aMano = otros.length ? `cambió y aquí no se prueba (mírelo aparte): ${otros.join(" · ")}` : "";
  if (!Object.keys(blancos).length) throw new Error(aMano ? `ningún .js cambió en lib/, public/ ni api/ frente a ${desde}: no se probó nada. ${aMano}` : `no hay nada cambiado en lib/, public/ ni api/ frente a ${desde}: no se probó nada. Si ya lo guardó, compare con --desde origin/main`);
  const r = await mutar({ blancos, trozos, bloques, tope: Number(valor("--tope", 200)), hastaS: Number(valor("--hasta", 15)), aLaVez: Number(valor("--a-la-vez", 0)) || undefined, avisar: (h, t) => process.stderr.write(`   ${h} de ${t}\n`) });
  console.log(`cambios probados ${r.probados} de ${r.posibles + r.devueltos} posibles${r.devueltos ? ` (${r.devueltos} son pedazos devueltos a como estaban)` : ""}${r.faltaron ? ` (tope: suba --tope para probar los otros ${r.faltaron})` : ""}${r.invalidos ? ` (${r.invalidos} no compilan con el cambio puesto: no se probaron)` : ""} · las pruebas se dieron cuenta de ${r.probados - r.vivos.length}${r.porTiempo ? ` (${r.porTiempo} porque la prueba no terminó: en una máquina ocupada, repítalos)` : ""} · sobreviven ${r.vivos.length} · en líneas que ningún bloque suelto recorre ni lee ${r.sinPasar.length}`);
  console.log(`bloques que vigilan cada archivo: ${Object.entries(r.bloques).map(([f, n]) => `${f} ${n}`).join(" · ")}${r.fuera.length ? `\nno se usaron: ${r.fuera.join(" · ")}` : ""}${aMano ? `\n${aMano}` : ""}`);
  const huerfanos = r.sinNada.filter((x) => !x.tocado), sinQue = r.sinNada.filter((x) => x.tocado);
  if (huerfanos.length) console.log(`NINGÚN BLOQUE SUELTO PASA POR ÉL NI LO LEE: ${huerfanos.map((x) => x.archivo).join(" · ")}`);
  if (sinQue.length) console.log(`sin nada que dañar (solo comentarios, o ni un operador): ${sinQue.map((x) => x.archivo).join(" · ")}`);
  for (const [rot, l] of [["SOBREVIVEN (alguna prueba recorre o lee la línea y no lo nota):", r.vivos], ["NINGUNA PRUEBA LA RECORRE NI LA LEE:", r.sinPasar]]) if (l.length) { console.log(rot); for (const v of l) console.log(`  ${v.archivo}:${v.linea} · ${v.suelta ? (v.a ? "solo esa línea, como estaba" : "sin esa línea") : v.trozo ? "como estaba" : `«${v.de}» por «${v.a || "(nada)"}»`} · ${v.texto}`); }
  process.exitCode = r.vivos.length || r.sinPasar.length || huerfanos.length ? 1 : r.probados ? 0 : 2; if (!r.probados) console.log("No se probó nada: esto no dice que las pruebas vigilen.");
})().catch((e) => { console.error(e.message); process.exit(2); });
