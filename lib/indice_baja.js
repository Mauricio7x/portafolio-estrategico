/* ============================================================================
   lib/indice_baja · ¿Cuánto descuentan los ganadores frente al presupuesto?
   ----------------------------------------------------------------------------
   BAJA = (1 − valor_adjudicado / precio_base) · 100

   Responde, para cada entidad y tipo de obra, cuánto suele bajar quien gana.
   Es la otra mitad de la decisión de precio: el índice de competencia dice
   CUÁNTOS se presentan y este dice A CUÁNTO se adjudica. Sale entero del
   corpus histórico que ya está en Redis — no re-extrae nada de SECOP.

   ── TRES GRANULARIDADES, en cascada de más específica a más general ────────
     entidad_familia        «INVIAS baja 8 % en obra vial y 2 % en consultoría»
     entidad                «INVIAS baja 6 % en general»
     departamento_familia   respaldo cuando la entidad no tiene base propia
   `bajaDeMercado` las prueba en ese orden y SIEMPRE dice cuál usó: una cifra
   sin su origen no se puede auditar ni discutir (misma regla que lib/probabilidad).
   La cuarta, `departamento`, NO entra en esa cascada: `bajaDepartamentoDe` la
   lee (con `departamento_familia` delante) solo para ENSEÑAR cómo se adjudica
   en el departamento del proceso, junto a la cifra que decide (M-COMP-01).

   ── LO QUE EL CENSO DE PRODUCCIÓN OBLIGÓ A DECIDIR (ago 2026) ──────────────
   El censo (`columnas_historicas`) midió el corpus real y de ahí salen los dos
   filtros de higiene, que no son teoría:
     · 295 procesos con adjudicado < 30 % del oficial. Un contrato no se
       adjudica al 25 % del presupuesto: son lotes parciales o error de dato, y
       promediarlos hundiría la baja de su entidad. Fuera.
     · 221 procesos con adjudicado > 110 % del oficial. Adjudicar por encima
       del techo no es una baja negativa: es otro dato distinto (adiciones ya
       incorporadas, o la columna no es lo que se cree). Fuera.
   Entre −10 % y +70 % de baja SÍ se conserva todo, incluido el cero.

   ── EL CERO NO ES «SIN DATO» AQUÍ, Y ES IMPORTANTE ────────────────────────
   Al revés que `anticipo_pct = 0` o que el contador de oferentes, una baja de
   0 % es un HECHO perfectamente normal: la entidad adjudicó por el presupuesto
   oficial. En producción la MEDIANA de baja es exactamente 0 %, así que tratar
   el cero como ausencia vaciaría el índice. Lo que sí es «sin dato» es no tener
   los dos extremos (presupuesto Y adjudicado) en la MISMA fila, y eso se cuenta
   aparte en `descartados`.
   Como el cero es tan frecuente, `baja_exactamente_cero` viaja en la meta: si
   un día se dispara al 100 %, la explicación no es que el mercado no descuente
   sino que `valor_total_adjudicacion` está copiando a `precio_base`.

   ── POR MODALIDAD (ago 2026) ──────────────────────────────────────────────
   La mediana global mezclaba Licitación Pública con Mínima Cuantía, y eso hace
   daño en una dirección concreta: la mínima cuantía se adjudica muchísimas
   veces por el presupuesto oficial, así que arrastra la mediana al 0 % y el
   panel acaba sugiriendo que NUNCA hay que descontar — justo en los procesos
   grandes, que son los que se ganan o se pierden por precio.

   PRECISIÓN QUE IMPORTA: el corpus histórico **ya está filtrado** a modalidades
   competitivas (`transformar` aplica `modalidad_competitiva` ANTES de guardar),
   así que aquí no entra Contratación Directa. Lo que se mezclaba no eran
   «todas las modalidades» sino las seis competitivas entre sí. Aun así la lista
   blanca hace un trabajo real al reagrupar: `licitaciones:historico:mes:*` NO
   SE PURGA NUNCA, de modo que siguen vivos registros ingeridos ANTES de que
   «Invitación Privada» y «Enajenación» pasaran a la lista de excluidas. Esos
   caen en `sin_modalidad` y se cuentan, en vez de contaminar una cubeta.

   Las cubetas se DERIVAN de `MODALIDADES_COMPETITIVAS` (lib/filtros), nunca se
   copian: una segunda lista de «qué es competitivo» divergiría de la que decide
   la ingesta a la primera corrección. El `require` va DIFERIDO dentro de la
   función, igual que en lib/apu/inferencia y por lo mismo: `filtros` resuelve
   con esa técnica sus dos ciclos (`→ rup →` y `→ negocio →`) y pedirlo en
   tiempo de carga ataría este módulo a ese nudo. Hoy no hay ciclo —nada de la
   cadena de `filtros` alcanza este archivo— y hay prueba que lo comprueba.

   `por_modalidad` va ANIDADO en cada registro, igual que `segmentos`: se
   resuelve con la misma lectura del hash y no cuesta un comando más de Redis.
   El mínimo es el MISMO de la entidad (5) y no el laxo del segmento (3), porque
   aquí sí hay a dónde caer —la cifra mezclada de la entidad— mientras que el
   segmento es el último recurso antes de no decir nada.

   ── HISTOGRAMA, NO LISTA DE VALORES ───────────────────────────────────────
   El acumulador que se persiste entre invocaciones es por GRUPO y guarda un
   histograma de puntos porcentuales enteros, no los procesos. Es lo que hace
   que la construcción sea reanudable sin reventar el tope de 1 MB por valor de
   Upstash — la misma decisión que `indice:competencia`. El precio es que las
   cifras se publican con resolución de 1 punto porcentual, que sobra: la
   diferencia entre «baja del 8 %» y «baja del 8,4 %» no cambia ninguna decisión.

   Las listas de columnas (`CAMPOS_VALOR_ADJUDICADO`, `CAMPOS_ADJUDICATARIO_NIT`)
   y la identidad de la entidad (`claveCanonica`) se IMPORTAN de
   lib/indice_competencia: dos definiciones de «entidad» conviviendo es
   exactamente el defecto que costó caro en ago 2026.
   ========================================================================== */
"use strict";

const crypto = require("crypto");
const { relojDeTanda } = require("./presupuesto.js");
const Foto = require("./foto_indice.js");

const {
  CLAVES, leerJSON, escribirJSON, leerJSONComprimido, escribirJSONComprimido, leerChunksDedup,
} = require("./almacen.js");
const {
  numero, primero, claveCanonica, claveEntidad, oferentesDe,
  CAMPOS_VALOR_ADJUDICADO, CAMPOS_ADJUDICATARIO_NIT,
  // el percentil sobre histograma vive en el módulo de abajo desde el 6-sep-2026
  // (el plazo de adjudicación usa la misma forma); aquí se importa y se re-exporta
  percentilHistograma,
} = require("./indice_competencia.js");
const { extraerCodigos } = require("./unspsc.js");
const { norm } = require("./semantica.js");
const { diferida } = require("./diferida.js");
// lib/frecuencia_precio llama a lib/guia_proceso, que cerraría un ciclo con este módulo
const precioNoPrediceEn = diferida(() => require("./frecuencia_precio.js").precioNoPrediceEn);
const modalidadDeFila = diferida(() => require("./frecuencia_precio.js").modalidadDeFila);

/* El defecto de dispersión del motor de precio se IMPORTA de su dueño
   (`lib/apu/rentabilidad`), con `require` DIFERIDO: copiar el 4.0 aquí sería
   una segunda fuente de verdad de una cifra que decide probabilidades, y este
   módulo no puede depender de `apu/` en tiempo de carga. */
const DISPERSION_DEFECTO_MOTOR = (() => {
  try { return require("./apu/rentabilidad.js").DISPERSION_DEFECTO; } catch (_) { return null; }
})();
const NOTA_DISPERSION = "`iqr_cero` es «no se pudo medir la dispersión», no «dispersión cero»: el histograma "
  + "es de puntos porcentuales enteros y una celda concentrada lo colapsa. Ahí el motor de precio usa su "
  + "defecto declarado. Si `por_debajo_del_defecto` es una fracción pequeña de `medibles`, ese defecto es "
  + "más estrecho que el mercado observado y conviene revisarlo CON esta medición, no a ojo.";

const MIN_PROCESOS = 5;            // mismo mínimo que el índice de competencia
const RATIO_MIN = 0.30;            // adjudicado < 30 % del oficial → lote parcial
const BAJA_MIN = -10;              // adjudicado > 110 % del oficial → dato malo
const CAMPOS_POR_HSET = 200;       // acota el tamaño del request REST de Upstash
const NIVELES_CLASIFICADOS = ["alto", "medio", "bajo"];
const GRANULARIDADES = ["entidad_familia", "entidad", "departamento_familia", "departamento"];
/* Segmento UNSPSC (2 dígitos) DENTRO de cada entidad, con mínimo propio de 3.
   Es más grueso que la familia a propósito: aquí no se está EMPAREJANDO nada
   —eso sigue prohibido por encima de familia, ver lib/unspsc— sino agrupando
   para una estadística de precio, donde más muestra por celda es mejor. El
   mínimo baja a 3 porque el segmento es el último recurso antes de no decir
   nada; va marcado en el registro para que se pueda leer con desconfianza. */
const MIN_SEGMENTO = 3;
const LOCK_TTL_SEG = 300;

/* Cortes FIJOS, no tertiles. El índice de competencia usa tertiles porque
   «muchos oferentes» solo significa algo comparado con el resto del mercado;
   la baja, en cambio, se lee en puntos de margen y tiene significado absoluto:
   un 8 % de descuento son 8 puntos que salen de la utilidad, compita quien
   compita. Con tertiles, además, siempre habría un tercio «alto» aunque nadie
   descontara. */
const CORTE_ALTO = 5;              // > 5 % de baja mediana
const CORTE_MEDIO = 2;             // 2–5 %

function nivelPorBaja(mediana) {
  if (mediana == null) return "sin_dato";
  if (mediana > CORTE_ALTO) return "alto";
  if (mediana >= CORTE_MEDIO) return "medio";
  return "bajo";                   // incluye el 0 % y las bajas negativas leves
}

/* ══════════════════ Modalidad: las cubetas y su reconocedor ══════════════════
   Las cubetas se derivan de la lista blanca que ya decide la ingesta. Hay UNA
   cubeta que no sale de ella y conviene explicar por qué: «Contratación régimen
   especial (con ofertas)» SÍ es competitiva —`modalidad_competitiva` la acepta
   por su propia rama, antes de mirar la lista blanca— pero no figura en
   `MODALIDADES_COMPETITIVAS`. Sin esta cubeta, esos procesos caerían en
   `sin_modalidad` pese a estar legítimamente en el corpus. La prueba que ata las
   dos funciones lo vigila: todo lo que `modalidad_competitiva` acepta tiene que
   tener cubeta, y nada que rechace puede tenerla. */
const REGIMEN_ESPECIAL = norm("regimen especial (con ofertas)");

let _modalidades = null;
function tablaModalidades() {
  if (_modalidades) return _modalidades;
  // DIFERIDO a propósito (ver cabecera). `require` está memoizado por Node, así
  // que esto es una búsqueda en el caché de módulos; la tabla derivada se
  // memoiza aparte para no reconstruirla en cada uno de los ~48 000 procesos.
  const { MODALIDADES_COMPETITIVAS, MODALIDADES_EXCLUIDAS } = require("./filtros.js");
  _modalidades = {
    competitivas: MODALIDADES_COMPETITIVAS,
    excluidas: MODALIDADES_EXCLUIDAS,
    cubetas: [...MODALIDADES_COMPETITIVAS, REGIMEN_ESPECIAL],
  };
  return _modalidades;
}

/* Modalidad de un proceso → su cubeta canónica, o `null` si no la tiene.
   Reproduce RAMA POR RAMA la cascada de `modalidad_competitiva` (régimen
   especial → excluidas → lista blanca) en vez de inventarse un criterio: si las
   dos divergieran, el índice agruparía procesos que la ingesta no habría dejado
   entrar, o al revés. `null` NO es «no competitiva»: es «sin cubeta», y se
   cuenta aparte. */
function modalidadCanonica(lic) {
  const n = norm((lic && (lic.modalidad_de_contratacion || lic.tipo_de_proceso)) || "");
  if (!n) return null;
  const { competitivas, excluidas } = tablaModalidades();
  if (n.includes("regimen especial")) return n.includes("con ofertas") ? REGIMEN_ESPECIAL : null;
  if (excluidas.some((e) => n.includes(e))) return null;
  return competitivas.find((e) => n.includes(e)) || null;
}

const modalidadesConocidas = () => [...tablaModalidades().cubetas];

/* ¿El adjudicatario es real? «No Definido» es el relleno que usa el dataset
   cuando el proceso no llegó a tener ganador: su valor adjudicado no es un
   precio de mercado. */
const NIT_VACIO = new Set(["no definido", "no aplica", "nd", "n/a", "0"]);
const adjudicatarioReal = (lic) => {
  const v = primero(lic, CAMPOS_ADJUDICATARIO_NIT);
  if (v == null) return false;
  const n = norm(v);
  return n !== "" && !NIT_VACIO.has(n);
};

/* EL CÓDIGO PRINCIPAL, LEÍDO CON LA REGLA QUE YA RETIRA EL PREFIJO (23-sep-2026).
   SECOP II publica `codigo_principal_de_categoria` con prefijo de versión
   («V1.72141200», «v1_72141200», «V1 72141200»: fila real pegada por el dueño
   el 22-sep-2026, `V1.72102900`). Aquí se leía con `normalizarCodigo`, que
   exige SOLO dígitos: con el prefijo devolvía null, ningún proceso tenía
   familia y las dos granularidades por familia quedaban vacías —el
   `sin_familia_legible = 46 013 de 46 013` medido en producción el 24-ago-2026
   que se atribuyó a un corpus sin código—. La cascada caía entonces SIEMPRE a
   la entidad entera, y la tarjeta decía «7 contratos» de todo lo que contrata
   la entidad como si fueran obras así. `extraerCodigos` (lib/unspsc) es la
   regla que ya retira ese prefijo para el matching del RUP: se LLAMA, no se
   escribe una segunda regex. Solo el campo principal (las categorías
   adicionales no dicen de qué es el contrato) y su primer código válido. */
function codigoPrincipalDe(lic) {
  const crudo = lic && lic.codigo_principal_de_categoria;
  if (crudo == null || String(crudo).trim() === "") return null;
  const { codigos } = extraerCodigos(crudo);
  return codigos.length ? codigos[0] : null;
}
/* EL SELLO DE ESA LECTURA en el progreso del índice (23-sep-2026): un progreso a
   medias escrito con OTRA lectura del código no se reanuda (ver `construir`).
   Cambia cuando cambie `codigoPrincipalDe`: si no, se mezclarían dos reglas. */
const REGLA_FAMILIA = "extraerCodigos";

/* Familia UNSPSC (4 dígitos) del código PRINCIPAL. Si no hay código principal
   legible el proceso no aporta a las granularidades por familia — pero sí a la
   de entidad: perder el proceso entero sería peor que perder su detalle. */
function familiaDe(lic) {
  // `normalizarCodigo` (dentro de `extraerCodigos`) ya devuelve la familia
  // calculada con la jerarquía real (rellena a 8, descarta el segmento «00» y
  // lee el nivel por los pares finales). Recortar aquí los 4 primeros dígitos
  // a mano sería una segunda definición de «familia», y esa es exactamente la
  // clase de duplicación que este proyecto paga cara.
  const c = codigoPrincipalDe(lic);
  return c ? c.familia : null;
}

/* Segmento UNSPSC (2 dígitos) del código principal, por la misma vía que la
   familia: nunca un `slice` a mano. */
function segmentoDe(lic) {
  const c = codigoPrincipalDe(lic);
  return c ? c.segmento : null;
}

/* ---------- acumulación ---------- */
/* Un sub-acumulador (segmento o modalidad) dentro de un grupo: misma forma que
   el grupo mismo —`n`, `suma` sin redondear, histograma de puntos enteros— para
   que `percentilHistograma` y el promedio se calculen igual en los tres sitios
   y no haya tres aritméticas que mantener sincronizadas. */
function sumarEn(contenedor, clave, bajaPct, cubeta, etiqueta) {
  let s = contenedor[clave];
  if (!s) s = contenedor[clave] = { n: 0, suma: 0, hist: {} };
  /* Etiqueta = cómo lo escribe el dataset («Licitación pública»), frente a la
     clave canónica, que es normalizada («licitacion publica»). Mismo reparto que
     `claveCanonica`/`nombre` en las entidades: se AGRUPA por la canónica y se
     MUESTRA la original, porque una cifra escrita «en licitacion publica» en un
     mensaje al dueño se lee como un error tipográfico de la app. Se queda la
     primera vista; da igual cuál, todas son la misma modalidad. */
  if (etiqueta && !s.etiqueta) s.etiqueta = etiqueta;
  s.hist[cubeta] = (s.hist[cubeta] || 0) + 1;
  s.suma += bajaPct;
  s.n++;
  return s;
}

function sumar(grupo, clave, bajaPct, extra, modalidad, etiquetaModalidad) {
  let g = grupo[clave];
  if (!g) { g = grupo[clave] = { n: 0, suma: 0, hist: {}, ...extra }; }
  const cubeta = Math.round(bajaPct);
  g.hist[cubeta] = (g.hist[cubeta] || 0) + 1;
  // `suma` lleva la baja SIN redondear: el promedio se calcula sobre el valor
  // real y solo el histograma (percentiles) trabaja con cubetas enteras
  g.suma += bajaPct;
  g.n++;
  /* Modalidad ANIDADA en TODAS las granularidades, no solo en la entidad: la
     cascada de `bajaDeMercado` refina por modalidad en cada nivel que visita, y
     si un nivel no la trajera, el refinamiento aparecería y desaparecería según
     por dónde hubiera caído la cascada. */
  if (modalidad) {
    if (!g.mod) g.mod = {};
    sumarEn(g.mod, modalidad, bajaPct, cubeta, etiquetaModalidad);
  }
  return g;
}

/* LA BAJA DE UNA FILA, con los filtros de higiene del índice en el orden en
   que se cuentan. Es la ÚNICA regla de «cuánto descontó el que ganó»: la usa
   `acumular` (el índice) y la baja media del adjudicatario en
   lib/competencia_detalle (M-COMP-01, 6-sep-2026) — una segunda copia
   divergiría a la primera corrección de un umbral. Devuelve `{baja, descarte}`:
   `descarte` es la clave del contador de la meta (`sin_precio_base`,
   `sin_adjudicado`, `adjudicatario_no_definido`, `bajo_30_pct`,
   `sobre_110_pct`) o null cuando la fila aporta baja. */
function bajaDeFila(lic) {
  const pb = numero(lic.precio_base);
  if (pb == null || pb <= 0) return { baja: null, descarte: "sin_precio_base" };
  const va = numero(primero(lic, CAMPOS_VALOR_ADJUDICADO));
  if (va == null || va <= 0) return { baja: null, descarte: "sin_adjudicado" };
  if (!adjudicatarioReal(lic)) return { baja: null, descarte: "adjudicatario_no_definido" };
  if (va < pb * RATIO_MIN) return { baja: null, descarte: "bajo_30_pct" };
  const baja = (1 - va / pb) * 100;
  if (baja < BAJA_MIN) return { baja: null, descarte: "sobre_110_pct" };
  return { baja, descarte: null };
}

/* ── LA TABLA DE LA MÍNIMA CUANTÍA (30-sep-2026, decisión del dueño) ────────
   En mínima cuantía gana el MENOR precio entre los que cumplen: no hay sorteo
   del método, y la curva de `lib/apu/rentabilidad` (la del sorteo) no rige. Lo
   que sí se puede medir es el hecho que decide: en los procesos con tantos
   oferentes, ¿cuánto bajó el que ganó? Si usted baja más que él, le habría
   ganado. Por eso se guarda, por TRAMO de oferentes, el histograma de la baja
   ganadora; `frecuenciaMinimaCuantia` lo lee como «en cuántos de cada 100 el
   ganador bajó menos que usted».

   POR TRAMO Y NO POR ENTIDAD. La baja ganadora depende sobre todo de cuántos
   compiten (medido el 30-sep-2026 en SECOP II, 4 071 mínimas cuantías de obra
   adjudicadas desde 2024: mediana 0 % con un oferente, 1 % con dos, 10 % con 3
   o 4, 17 % con 5 a 9 y 22 % con 10 o más); la mediana de 0 % de la modalidad
   es la de los procesos con un solo oferente. Por entidad no alcanza: 72
   entidades tenían 10 o más.

   EL CERO EXACTO SE DEJA FUERA, en todos los tramos, y se cuenta. Un contrato
   adjudicado por el presupuesto exacto no dice cuánto bajó el ganador: de 42
   con 5 o más oferentes y baja 0, 28 se firmaron por el presupuesto exacto
   (contratos que convierten la baja en más cantidad de obra). Contarlos como
   «el ganador no bajó» haría creer que se gana sin bajar, y en Precios el error
   caro es el falso positivo. Cero o casi cero (menos de una centésima de punto, abajo
   `CASI_CERO_PCT`); una baja de 0,3 % sí es un hecho.

   Cubeta = `Math.floor` de la baja en puntos enteros (no `Math.round`, como el
   resto del índice): así la cubeta k contiene las bajas de [k, k+1) y la
   frecuencia se interpola dentro de ella sin mover el borde medio punto. */
const MODALIDAD_MINIMA = "minima cuantia";
const MIN_PROCESOS_TRAMO = 30;
/* «Casi cero» cuenta como cero (revisión adversaria, 30-sep-2026): 36 228 557 → 36 225 548 es
   una baja de 0,008 %, el mismo fenómeno que el presupuesto exacto (150 de los 845 procesos de un
   oferente). Por debajo de una centésima de punto no hay baja que medir. */
const CASI_CERO_PCT = 0.01;
const TRAMOS_OFERENTES = Object.freeze([
  Object.freeze({ clave: "1", desde: 1, hasta: 1, texto: "con un solo oferente" }),
  Object.freeze({ clave: "2", desde: 2, hasta: 2, texto: "con 2 oferentes" }),
  Object.freeze({ clave: "3-4", desde: 3, hasta: 4, texto: "con 3 o 4 oferentes" }),
  Object.freeze({ clave: "5-9", desde: 5, hasta: 9, texto: "con 5 a 9 oferentes" }),
  Object.freeze({ clave: "10+", desde: 10, hasta: Infinity, texto: "con 10 o más oferentes" }),
]);

/* El tramo de un conteo de oferentes (entero en el histórico, promedio de la
   entidad en un proceso abierto: se redondea). Sin dato o 0 → null: 0
   oferentes es «sin dato» en el índice de competencia y aquí también. */
function tramoDeOferentes(n) {
  const x = numero(n);
  if (x == null || x <= 0) return null;
  const k = Math.max(1, Math.round(x));
  return TRAMOS_OFERENTES.find((t) => k >= t.desde && k <= t.hasta) || null;
}

function acumularMinima(stats, baja, oferentes) {
  if (!stats.minima) stats.minima = { tramos: {}, sin_oferentes: 0, incompleta: false };
  const m = stats.minima;
  const t = tramoDeOferentes(oferentes);
  if (!t) { m.sin_oferentes++; return; }
  const s = m.tramos[t.clave] || (m.tramos[t.clave] = { n: 0, ceros_excluidos: 0, hist: {} });
  if (Math.abs(baja) < CASI_CERO_PCT) { s.ceros_excluidos++; return; }
  const k = Math.floor(baja);
  s.hist[k] = (s.hist[k] || 0) + 1;
  s.n++;
}

/* Lo que se publica en la meta. Un progreso reanudado de la versión anterior
   no trae la tabla de los meses que ya recorrió: publicar lo acumulado después
   sería una tabla medida con una parte del histórico, dicha como si fuera
   entera. Se publica «no disponible» con su motivo hasta la próxima
   reconstrucción completa. */
function tablaMinimaPublicada(m) {
  if (!m) return { disponible: false, motivo: "sin_minimas_cuantias", tramos: {} };
  if (m.incompleta) {
    return { disponible: false, motivo: "construccion_reanudada_sin_tabla", tramos: {},
      mensaje: "La construcción se reanudó desde una versión que no medía esta tabla: se mide en la próxima reconstrucción completa." };
  }
  const tramos = {};
  for (const t of TRAMOS_OFERENTES) {
    const s = m.tramos[t.clave];
    if (!s) continue;
    tramos[t.clave] = { procesos: s.n, ceros_excluidos: s.ceros_excluidos, suficiente: s.n >= MIN_PROCESOS_TRAMO, hist: s.hist };
  }
  return {
    disponible: true,
    min_procesos_tramo: MIN_PROCESOS_TRAMO,
    sin_oferentes: m.sin_oferentes,
    regla: "Por tramo de oferentes, cuánto bajó el que ganó cada mínima cuantía adjudicada; sin los contratos "
      + "adjudicados por el presupuesto exacto o a menos de una centésima de punto de él (no dicen cuánto bajó el ganador).",
    tramos,
  };
}

/* «¿En cuántos de cada 100 el ganador bajó menos que usted?» — la fracción de
   las mínimas cuantías del tramo cuya baja ganadora es MENOR que `bajaPct`,
   con la cubeta del borde repartida en proporción. Es la ÚNICA lectura de la
   tabla: la llaman la probabilidad de Precios y el sugeridor de precio (por
   `lib/apu/rentabilidad.pGanarPorPrecio`). Sin tabla, sin conteo de oferentes,
   con un tramo por debajo del mínimo o sin baja → `fraccion: null` y el motivo:
   un «no sé» no se vuelve una frecuencia. */
function frecuenciaMinimaCuantia(tabla, oferentes, bajaPct) {
  const sin = (motivo, extra = {}) => ({ fraccion: null, motivo, tramo: null, tramo_texto: null, procesos: null, ...extra });
  if (!tabla || !tabla.disponible) return sin("sin_tabla");
  const t = tramoDeOferentes(oferentes);
  if (!t) return sin("sin_oferentes");
  const s = tabla.tramos && tabla.tramos[t.clave];
  const procesos = s ? numero(s.procesos) || 0 : 0;
  const base = { tramo: t.clave, tramo_texto: t.texto, procesos, min_procesos: MIN_PROCESOS_TRAMO };
  if (!s || procesos < MIN_PROCESOS_TRAMO) return sin("tramo_sin_base", base);
  const b = numero(bajaPct);
  if (b == null) return sin("sin_baja", base);
  const k = Math.floor(b);
  let debajo = 0;
  for (const [cubeta, cuenta] of Object.entries(s.hist || {})) {
    const c = Number(cubeta), v = numero(cuenta) || 0;
    if (c < k) debajo += v;
    else if (c === k) debajo += v * (b - k);
  }
  return { fraccion: Math.min(1, debajo / procesos), motivo: null, ...base, baja_pct: b };
}

function acumular(acc, stats, lic) {
  stats.filas++;

  const fila = bajaDeFila(lic);
  if (fila.descarte) { stats[fila.descarte]++; return; }
  const baja = fila.baja;

  stats.analizados++;
  if (Math.round(baja) === 0) stats.baja_exactamente_cero++;
  // histograma GLOBAL: es la «baja del mercado» que pinta el panel, y sale de
  // esta misma pasada. Calcularla después promediando las medianas por entidad
  // daría otra cosa —cada entidad pesaría igual tenga 5 procesos o 500— y las
  // dos cifras acabarían discrepando sin que nadie supiera cuál mirar.
  stats.hist_global[Math.round(baja)] = (stats.hist_global[Math.round(baja)] || 0) + 1;

  /* Histograma global POR MODALIDAD, en la misma pasada y por el mismo motivo
     que el global: promediar después las medianas por entidad pesaría igual a
     una alcaldía con 5 procesos que a una gobernación con 500.
     `sin_modalidad` cuenta los que no casan con ninguna cubeta —los registros
     viejos del histórico, que nunca se purga— porque un descarte silencioso
     haría que las cubetas no sumaran los analizados y nadie lo notaría. */
  const mod = modalidadCanonica(lic);
  const modEtiqueta = mod
    ? String(lic.modalidad_de_contratacion || lic.tipo_de_proceso || "").trim() || null
    : null;
  if (mod) sumarEn(stats.hist_modalidad, mod, baja, Math.round(baja), modEtiqueta);
  else stats.sin_modalidad++;

  const { clave: ent, nombre, nit } = claveEntidad(lic);
  const depto = String(lic.departamento_entidad || "").trim().toUpperCase();
  const fam = familiaDe(lic);
  const seg = segmentoDe(lic);
  /* UN 0 EN `por_granularidad` TIENE DOS CAUSAS Y HAY QUE DISTINGUIRLAS. Los
     niveles por familia solo nacen `if (fam)`, así que «0 grupos» puede querer
     decir «ningún grupo alcanzó el mínimo» o «ningún proceso trae código UNSPSC
     legible» — que es un problema del CORPUS, no del mercado. Medido en
     producción (24-ago-2026): `entidad_familia` y `departamento_familia` con
     CERO grupos sobre 46 015 procesos analizados, mientras la suite los puebla
     con el mismo código; el corpus histórico no se purga nunca, así que sigue
     vivo lo que escribieron versiones anteriores de la proyección. Sin este
     contador, ese 0 es indistinguible de un mercado sin datos. */
  if (!fam) stats.sin_familia_legible++;
  if (!seg) stats.sin_segmento_legible++;
  // nº de oferentes por la MISMA lectura que el índice de competencia: 0 es
  // «sin dato» allí y tiene que seguir siéndolo aquí
  const oferentes = oferentesDe(lic);
  if (mod === MODALIDAD_MINIMA) acumularMinima(stats, baja, oferentes);

  if (ent) {
    const g = sumar(acc.entidad, ent, baja, { nombre, nit }, mod, modEtiqueta);
    if (!g.nit && nit) g.nit = nit;
    /* Oferentes: se acumulan aparte porque NO todos los procesos con baja
       traen el conteo. Mezclarlos en `n` haría que el promedio de oferentes se
       calculara sobre una muestra distinta de la de la baja, y las dos cifras
       de la misma tarjeta describirían conjuntos diferentes. */
    if (oferentes != null) {
      g.of_n = (g.of_n || 0) + 1;
      g.of_suma = (g.of_suma || 0) + oferentes;
    }
    /* Segmentos ANIDADOS dentro de la entidad, como pide el encargo: así
       `baja_segmento` se resuelve con la misma lectura del hash de entidad, sin
       un cuarto comando de Redis por petición. */
    if (seg) {
      if (!g.seg) g.seg = {};
      sumarEn(g.seg, seg, baja, Math.round(baja));
    }
    if (fam) sumar(acc.entidad_familia, `${ent}|${fam}`, baja, { nombre, familia: fam }, mod, modEtiqueta);
  }
  if (depto) {
    sumar(acc.departamento, depto, baja, { departamento: depto }, mod, modEtiqueta);
    if (fam) sumar(acc.departamento_familia, `${depto}|${fam}`, baja, { departamento: depto, familia: fam }, mod, modEtiqueta);
  }
}

/* Un grupo del acumulador → el registro que se publica. Por debajo del mínimo
   se conserva el CONTEO (es un hecho y explica el ⚪) y se anula todo lo
   derivado: la lección de «18.2 oferentes sin base», aplicada aquí desde el
   primer día. */
const red1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/* Sub-acumulador → registro publicable, con la MISMA regla de honestidad que el
   grupo: por debajo de su mínimo se conserva el CONTEO (es un hecho) y se anula
   todo lo derivado. `min_procesos` viaja siempre para que la cifra se lea
   sabiendo sobre cuánta muestra está construida. */
function subRegistro(s, minimo) {
  const base = { procesos: s.n, min_procesos: minimo, etiqueta: s.etiqueta || null };
  if (s.n < minimo) {
    return { ...base, baja_promedio: null, baja_mediana: null, baja_p25: null, baja_p75: null, nivel: "sin_dato" };
  }
  const m = percentilHistograma(s.hist, s.n, 0.5);
  return {
    ...base,
    baja_promedio: red1(s.suma / s.n),
    baja_mediana: m,
    baja_p25: percentilHistograma(s.hist, s.n, 0.25),
    baja_p75: percentilHistograma(s.hist, s.n, 0.75),
    nivel: nivelPorBaja(m),
  };
}

/* Las cubetas de modalidad de un grupo. Se publican TODAS las observadas,
   incluidas las que no llegan al mínimo: su conteo es lo que explica por qué la
   cascada no las usó, y ocultarlas dejaría al consumidor sin saber si la
   modalidad no existe en esa entidad o solo le falta muestra. */
function modalidadesPublicadas(g) {
  const out = {};
  for (const [m, s] of Object.entries(g.mod || {})) out[m] = subRegistro(s, MIN_PROCESOS);
  return out;
}

function registroPublicado(g) {
  const comun = {
    nombre: g.nombre || null,
    nit: g.nit || null,
    familia: g.familia || null,
    departamento: g.departamento || null,
    procesos: g.n,
    procesos_contados: g.n,
    min_procesos: MIN_PROCESOS,
    /* Oferentes de los procesos que aportaron baja. Va con su PROPIO conteo:
       `oferentes_procesos` casi nunca es igual a `procesos`, y publicar el
       promedio sin él dejaría una cifra cuya muestra nadie puede comprobar. */
    oferentes_procesos: g.of_n || 0,
    oferentes_promedio: g.of_n ? red1(g.of_suma / g.of_n) : null,
  };
  if (g.n < MIN_PROCESOS) {
    return {
      ...comun, baja_promedio: null, baja_mediana: null,
      baja_p25: null, baja_p75: null, nivel: "sin_dato", segmentos: {},
      // si el grupo entero no llega al mínimo, ninguna de sus cubetas puede
      // llegar tampoco; se publican igual con su conteo, que es lo que explica
      // el ⚪ en vez de dejar al lector sin saber si la modalidad ni siquiera
      // aparece en esta entidad
      por_modalidad: modalidadesPublicadas(g),
    };
  }
  const mediana = percentilHistograma(g.hist, g.n, 0.5);
  /* Segmentos UNSPSC con su propio mínimo (3), más bajo que el de la entidad.
     Cada uno declara `procesos` y `min_procesos` para que se lea sabiendo sobre
     cuánta muestra está construido: una mediana de 3 procesos es orientativa,
     no una medición, y el consumidor tiene que poder distinguirla. */
  const segmentos = {};
  for (const [seg, sg] of Object.entries(g.seg || {})) {
    if (sg.n < MIN_SEGMENTO) continue;
    const m = percentilHistograma(sg.hist, sg.n, 0.5);
    segmentos[seg] = {
      procesos: sg.n,
      min_procesos: MIN_SEGMENTO,
      baja_promedio: red1(sg.suma / sg.n),
      baja_mediana: m,
      nivel: nivelPorBaja(m),
    };
  }
  return {
    ...comun,
    baja_promedio: red1(g.suma / g.n),
    baja_mediana: mediana,
    baja_p25: percentilHistograma(g.hist, g.n, 0.25),
    baja_p75: percentilHistograma(g.hist, g.n, 0.75),
    nivel: nivelPorBaja(mediana),
    segmentos,
    por_modalidad: modalidadesPublicadas(g),
  };
}

/* ========================= construirIndiceBaja =========================
   Recorre el histórico MES A MES y es reanudable, igual que el índice de
   competencia y por el mismo motivo: en producción son ~48 000 procesos y una
   función serverless tiene reloj. Devuelve `{done}` para encajar en el
   encadenamiento de /api/sync/historico. */
/* ---------- encogimiento de la MEDIANA hacia la referencia de su modalidad ----------
   (docs/PROBABILIDAD_MEJORADA.md §3.3, ago 2026.) Para el factor de PRECIO de
   P(ganar) la mediana de una celda de 5 procesos no vale lo mismo que la de una
   de 200: se encoge hacia el centro de SU modalidad (o el global) con
   w = n/(n+m_b), y m_b sale del propio índice por método de los momentos sobre
   los grupos por ENTIDAD con base (n ≥ MIN_PROCESOS), con la media y la varianza
   EXACTAS del histograma de cada grupo:
     τ̂²   = Var(media_i) − mean(s²_i / n_i)      entre entidades, menos el ruido
     σ̂²   = Σ(n_i−1)·s²_i / Σ(n_i−1)              dentro de entidad, pooled
     m_b  = σ̂² / τ̂²                                («procesos que vale el prior»)
   OJO: esto NO toca lo que la tarjeta enseña como «Suelen bajar N %» (la mediana
   medida de la celda) ni el panel Piso/Techo: solo lo que consume `factorPrecio`.
   Sin `encogimiento` en la meta (hash anterior) `encogerBaja` devuelve la baja
   tal cual, con `peso_datos: 1` — desplegar no exige reconstruir. */
const MIN_ENTIDADES_ESTIMACION_BAJA = 3;
function estimarEncogimientoBaja(gruposEntidad) {
  const conBase = [];
  for (const g of Object.values(gruposEntidad || {})) {
    if (!g || !g.hist || !(g.n >= MIN_PROCESOS)) continue;
    let s2 = 0; const media = g.suma / g.n;
    for (const [v, c] of Object.entries(g.hist)) s2 += c * (Number(v) - media) ** 2;
    conBase.push({ n: g.n, media, s2: g.n > 1 ? s2 / (g.n - 1) : 0 });
  }
  if (conBase.length < MIN_ENTIDADES_ESTIMACION_BAJA) {
    return { m: null, tau2: null, sigma2_dentro: null, entidades_estimacion: conBase.length, entidad_no_distingue: null,
      motivo: `hacen falta ${MIN_ENTIDADES_ESTIMACION_BAJA} entidades con ≥${MIN_PROCESOS} procesos` };
  }
  const mediaGlobal = conBase.reduce((a, e) => a + e.media, 0) / conBase.length;
  const varEntre = conBase.reduce((a, e) => a + (e.media - mediaGlobal) ** 2, 0) / (conBase.length - 1);
  const ruido = conBase.reduce((a, e) => a + e.s2 / e.n, 0) / conBase.length;
  const gl = conBase.reduce((a, e) => a + (e.n - 1), 0);
  const sigma2 = gl > 0 ? conBase.reduce((a, e) => a + (e.n - 1) * e.s2, 0) / gl : 0;
  const tau2 = varEntre - ruido;
  const noDistingue = !(tau2 > 0);
  const red2 = (x) => Math.round(x * 100) / 100;
  return {
    m: noDistingue ? null : red2(sigma2 / tau2),
    tau2: red2(tau2), sigma2_dentro: red2(sigma2),
    var_entre_entidades: red2(varEntre), ruido_muestral: red2(ruido),
    entidades_estimacion: conBase.length, entidad_no_distingue: noDistingue,
    metodo: `método de los momentos sobre los grupos por entidad con ≥${MIN_PROCESOS} procesos (media y varianza exactas del histograma)`,
  };
}

/* La baja de una celda ENCOGIDA hacia la referencia de su modalidad (o la
   global) para el factor de precio. Devuelve un registro con la misma forma que
   `bajaDeMercado` más `peso_datos`, `referencia` y `baja_mediana_celda`. */
function encogerBaja(baja, meta) {
  const b = baja || null;
  if (!b || !b.nivel || b.nivel === "sin_dato" || b.baja_mediana == null) return b;
  const enc = meta && meta.encogimiento ? meta.encogimiento : null;
  if (!enc || (enc.m == null && !enc.entidad_no_distingue)) return { ...b, peso_datos: 1, referencia: null, baja_mediana_celda: b.baja_mediana };
  const mod = b.modalidad_utilizada || null;
  const refMod = mod && meta.por_modalidad && meta.por_modalidad[mod] && meta.por_modalidad[mod].baja_mediana != null ? meta.por_modalidad[mod] : null;
  const ref = refMod
    ? { mediana: refMod.baja_mediana, p25: refMod.baja_p25, p75: refMod.baja_p75, nombre: `modalidad:${mod}` }
    : meta.baja_mediana_global != null
      ? { mediana: meta.baja_mediana_global, p25: meta.baja_p25_global, p75: meta.baja_p75_global, nombre: "global" }
      : null;
  if (!ref) return { ...b, peso_datos: 1, referencia: null, baja_mediana_celda: b.baja_mediana };
  const n = Math.max(0, Number(b.procesos_contados) || 0);
  const w = enc.entidad_no_distingue ? 0 : n / (n + enc.m);
  const mezcla = (x, y) => (x == null || y == null ? (x != null ? x : y) : w * x + (1 - w) * y);
  return {
    ...b,
    baja_mediana_celda: b.baja_mediana,
    baja_mediana: red1(mezcla(numero(b.baja_mediana), numero(ref.mediana))),
    baja_p25: red1(mezcla(numero(b.baja_p25), numero(ref.p25))),
    baja_p75: red1(mezcla(numero(b.baja_p75), numero(ref.p75))),
    peso_datos: Math.round(w * 1000) / 1000,
    referencia: ref.nombre,
    referencia_mediana: ref.mediana,
  };
}

async function construirIndiceBaja(redis, { presupuestoMs = 40000, reiniciar = false, minHorasEntreCiclos = 0, log = () => {} } = {}) {
  const t0 = Date.now();

  /* Candado CON TTL, liberado por token. Dos construcciones simultáneas no
     corromperían el resultado (el swap es atómico) pero sí duplicarían el
     trabajo caro sobre el histórico entero, y una podría publicar encima de la
     otra a mitad. El TTL es la garantía de que nunca se quede puesto: es la
     misma decisión que `lock:sync`. */
  const token = crypto.randomUUID();
  let tengoCandado = false;
  try {
    tengoCandado = (await redis.set(CLAVES.lockIndiceBaja, token, { nx: true, ex: LOCK_TTL_SEG })) === "OK";
  } catch { /* sin candado disponible se sigue: es optimización, no corrección */ tengoCandado = true; }
  if (!tengoCandado) {
    log("índice de baja: ya hay una construcción en curso");
    return { done: false, enCurso: true, msg: "ya hay una construcción del índice de baja en curso" };
  }
  try {
    return await construir(redis, { presupuestoMs, reiniciar, minHorasEntreCiclos, log, t0 });
  } finally {
    try { if ((await redis.get(CLAVES.lockIndiceBaja)) === token) await redis.del(CLAVES.lockIndiceBaja); }
    catch { /* el TTL lo limpia */ }
  }
}

async function construir(redis, { presupuestoMs, reiniciar, minHorasEntreCiclos = 0, log, t0 }) {
  const claves = await redis.scan(CLAVES.patronChunksHist);
  const porMes = new Map();
  for (const k of claves) {
    const mes = CLAVES.mesDeClaveHist(k);
    if (!mes) continue;
    if (!porMes.has(mes)) porMes.set(mes, []);
    porMes.get(mes).push(k);
  }

  let p = reiniciar ? null : await leerJSONComprimido(redis, CLAVES.indiceBajaProgreso);
  /* UN PROGRESO LEÍDO CON OTRA REGLA DE FAMILIA SE DESCARTA (23-sep-2026). El
     escrito antes de `codigoPrincipalDe` no contó ninguna familia en los meses
     que ya recorrió («V1.» ilegible): reanudarlo publicaba la baja «en contratos
     como este» medida solo con los meses posteriores al despliegue, con su n, y
     `sin_familia_legible` casi igual a los analizados, que es la señal con la que
     se diagnostica que falta la columna. Aquí no se puede normalizar como la
     modalidad (abajo): los meses acumulados no guardan de qué familia era cada
     proceso. Tirarlo cuesta a lo sumo una construcción a medias. */
  if (p && Array.isArray(p.pendientes) && p.regla_familia !== REGLA_FAMILIA) {
    log("índice de baja: el progreso guardado se leyó con otra regla del código UNSPSC: se empieza de cero");
    p = null;
  }
  /* UN CICLO NUEVO, COMO MUCHO CADA `minHorasEntreCiclos` (2-nov-2026, lo pasa la sincronización). La reconstrucción
     recorre el histórico entero en tramos de 8 s y, al publicar, la siguiente actualización con filas cerradas
     empezaba otra: el trabajo nunca paraba, y con el progreso escrito una vez por tramo (abajo) un ciclo cabe en unas
     2 actualizaciones en vez de 5, así que el gasto diario era el mismo y solo el índice salía más fresco. La
     sincronización pasa 44 h desde el 3-nov-2026 (20 h el 2-nov; el porqué del número, en sync.js): con las dos
     franjas del cron (01:xx y 12:xx UTC), el índice se publica cada 58 a 62 h con un ciclo de 2 tramos y cada 71 a
     73 h con 3, y corren el 40 % y el 50 % de los tramos (con 20 h, el 67 % y el 75 %). Un ciclo
     empezado se termina siempre; una publicación con la fecha ilegible, o en el futuro, no cuenta como reciente; y
     la reconstrucción a mano no pasa este tope. */
  if ((!p || !Array.isArray(p.pendientes)) && !reiniciar && minHorasEntreCiclos > 0) {
    const publicado = await leerJSON(redis, CLAVES.indiceBajaMeta);
    const edadH = publicado && publicado.generado ? (Date.now() - Date.parse(publicado.generado)) / 3600e3 : NaN;
    if (Number.isFinite(edadH) && edadH >= 0 && edadH < minHorasEntreCiclos) {
      return { done: true, al_dia: true, generado: publicado.generado, msg: `el índice de baja se publicó hace ${Math.round(edadH * 10) / 10} h: el ciclo siguiente empieza pasadas ${minHorasEntreCiclos} h` };
    }
  }
  if (!p || !Array.isArray(p.pendientes)) {
    p = {
      regla_familia: REGLA_FAMILIA,
      iniciado: new Date().toISOString(),
      pendientes: [...porMes.keys()].sort(),
      acc: { entidad: {}, entidad_familia: {}, departamento_familia: {}, departamento: {} },
      stats: {
        filas: 0, analizados: 0, baja_exactamente_cero: 0, meses: 0,
        sin_precio_base: 0, sin_adjudicado: 0, adjudicatario_no_definido: 0,
        bajo_30_pct: 0, sobre_110_pct: 0,
        // por qué pueden estar vacías las granularidades por familia
        sin_familia_legible: 0, sin_segmento_legible: 0,
        hist_global: {}, hist_modalidad: {}, sin_modalidad: 0,
        bloques_ilegibles: 0,
      },
    };
  }
  /* Un progreso a medias escrito por la versión ANTERIOR no trae los campos de
     modalidad, y `sumarEn(undefined, …)` reventaría la reanudación en vez de
     degradarse. Se normaliza en vez de reiniciar: tirar el avance de una
     construcción que recorre el histórico entero sería el peor arreglo posible.
     Los procesos ya acumulados en esa corrida quedan sin cubeta —es un hecho, y
     `sin_modalidad` no los contará porque nunca pasaron por aquí—, así que la
     primera reconstrucción completa es la que deja las cifras a cuadrar.
     Desde el sello de arriba (23-sep-2026) ese progreso tampoco trae
     `regla_familia` y ya se descartó: esto queda como guarda, no como camino. */
  if (!p.stats.hist_modalidad) p.stats.hist_modalidad = {};
  if (typeof p.stats.sin_modalidad !== "number") p.stats.sin_modalidad = 0;
  /* La tabla de mínima cuantía (30-sep-2026): un progreso sin ella que ya recorrió meses
     queda marcado INCOMPLETO y la tabla no se publica (`tablaMinimaPublicada`). */
  if (!p.stats.minima) p.stats.minima = { tramos: {}, sin_oferentes: 0, incompleta: p.stats.meses > 0 };
  /* Los bloques del histórico que no se pudieron leer (3-nov-2026, revisión adversaria): un bloque que no descomprime,
     o que no es una lista, se omite (`leerChunksDedup`) y el índice se publica sin él; la meta lo dice en vez de
     callarlo. Un progreso de antes que ya recorrió meses no los contó: queda `null` («no sé»), nunca 0. */
  if (p.stats.bloques_ilegibles === undefined) p.stats.bloques_ilegibles = p.stats.meses > 0 ? null : 0;
  if (!p.pendientes.length && !porMes.size) {
    return { done: true, vacio: true, grupos: 0, clasificados: 0, msg: "no hay corpus histórico todavía" };
  }

  const tanda = relojDeTanda(t0, presupuestoMs);
  /* EL PROGRESO SE ESCRIBE UNA VEZ POR TRAMO, no después de cada mes (2-nov-2026). Es el acumulado del índice
     entero, comprimido y creciendo mes a mes: escrito tras cada mes, una actualización mandaba a Upstash de 25 a
     43 MB solo en esas escrituras (7 a 12 por tramo, medido con datos del tamaño de producción), más que todo lo
     demás que hace. Se escribe al agotarse el tramo y antes de publicar; si la lectura de un mes falla, se guarda
     lo ya sumado en el tramo antes de soltar el error. Lo que se pierde si la función muere a mitad de un tramo
     son los meses de ese tramo, que la siguiente vuelve a sumar: el resultado es el mismo. Un error AL SUMAR no
     guarda nada: ese mes quedaría a medias en el acumulado y se contaría dos veces. */
  let sinGuardar = 0;   // meses ya sumados en este tramo que el progreso guardado todavía no tiene
  const guardar = async () => {
    if (!sinGuardar) return;
    await escribirJSONComprimido(redis, CLAVES.indiceBajaProgreso, p);
    sinGuardar = 0;
  };
  while (p.pendientes.length) {
    /* «rendirse solo después de avanzar» (7-sep-2026, lib/presupuesto): sin esto,
       una invocación cuya preparación consuma el presupuesto devolvía cero meses y
       la cadena de reconstrucción no convergía. */
    if (tanda.agotado()) {
      await guardar();
      return { done: false, pendientes: p.pendientes.length, analizados: p.stats.analizados };
    }
    const mes = p.pendientes[0];
    let registros, ilegiblesDelMes = 0;   // se suman al terminar el mes: si la lectura falla, la próxima lo relee y no cuenta dos veces
    try { registros = await leerChunksDedup(redis, porMes.get(mes) || [], { onCorrupto: () => { ilegiblesDelMes++; } }); }
    catch (e) { try { await guardar(); } catch { /* sin base tampoco se guarda: la próxima vuelve a sumar el tramo */ } throw e; }
    for (const r of registros) acumular(p.acc, p.stats, r);
    if (typeof p.stats.bloques_ilegibles === "number") p.stats.bloques_ilegibles += ilegiblesDelMes;
    p.stats.meses++;
    p.pendientes.shift();
    tanda.avanzo();   // el mes ya está procesado
    sinGuardar++;
    log(`baja: ${mes} → ${registros.length} procesos (${p.stats.analizados} analizados)`);
  }
  /* antes de publicar: si la publicación falla, la próxima vuelta publica sin volver a sumar el último tramo */
  await guardar();

  /* ---------- publicación con swap atómico, una por granularidad ---------- */
  const resumen = {};
  /* La foto para el almacén de archivos (lib/foto_indice, 27-oct-2026): los MISMOS valores
     que van a cada HSET, recogidos al paso; solo con almacén configurado. */
  const foto = Foto.hayAlmacen() ? {} : null;
  for (const nivel of GRANULARIDADES) {
    const grupos = Object.entries(p.acc[nivel] || {});
    const destinoFinal = CLAVES.indiceBaja(nivel);
    const destinoNuevo = CLAVES.indiceBajaNuevo(nivel);
    const fotoNivel = foto ? (foto[destinoFinal] = {}) : null;

    const publicarEn = async (destino) => {
      let lote = {}, enLote = 0;
      for (const [clave, g] of grupos) {
        lote[clave] = registroPublicado(g);
        if (fotoNivel) fotoNivel[clave] = lote[clave];
        if (++enLote >= CAMPOS_POR_HSET) { await redis.hset(destino, lote); lote = {}; enLote = 0; }
      }
      if (enLote) await redis.hset(destino, lote);
    };

    if (!grupos.length) {
      // sin nada que publicar, el índice se deja VACÍO en vez de conservar uno
      // viejo: todo cae a "sin_dato" y la meta explica por qué en `descartados`
      await redis.del(destinoFinal, destinoNuevo);
    } else {
      await redis.del(destinoNuevo);
      await publicarEn(destinoNuevo);
      try {
        await redis.rename(destinoNuevo, destinoFinal);
      } catch {
        // sin RENAME: se publica sobre la vigente (ventana corta a medias, y
        // lo peor que puede pasar es que algún grupo caiga a "sin_dato")
        await redis.del(destinoFinal);
        await publicarEn(destinoFinal);
        await redis.del(destinoNuevo);
      }
    }

    const porNivel = { alto: 0, medio: 0, bajo: 0, sin_dato: 0 };
    for (const [, g] of grupos) porNivel[registroPublicado(g).nivel]++;
    resumen[nivel] = { grupos: grupos.length, clasificados: grupos.length - porNivel.sin_dato, por_nivel: porNivel };
  }

/* ══════ ¿CUÁNTO SE DISPERSA LA BAJA? La pregunta que hoy contesta un supuesto ══════
   `lib/apu/rentabilidad.multiplicadorPrecio` deriva su σ del IQR de la celda
   (`(p75 − p25) / 1.349`), y cuando el IQR es CERO cae a `DISPERSION_DEFECTO`,
   una constante de 4 pp que no tiene fuente escrita. Ese σ decide cuánta
   probabilidad pierde una oferta que no puede bajar hasta el centro del
   mercado: con la mediana en 35 % y una baja máxima del 20 %, σ = 4 hunde el
   factor de precio hasta el suelo de 0,01 y el proceso se va al fondo del
   orden; con un σ del orden del observado (~25 pp) el mismo caso da ≈ 0,56.

   No se toca la constante: en 13 entidades de ejemplo de producción la σ
   medida iba de 2,2 a 43,7 pp con mediana 24,5 —seis veces el defecto—, pero
   eran los EXTREMOS del índice, no una muestra. Calibrar con eso sería la
   «suavización» que este proyecto prohíbe. Lo que se hace es MEDIRLO sobre el
   corpus entero y publicarlo, para que la próxima reconstrucción responda con
   datos: es lo mismo que hace `baja_exactamente_cero` con el cruce de columnas.

   `iqr_cero` NO es «dispersión cero»: es «no se pudo medir la dispersión»
   —el histograma es de puntos porcentuales enteros y una celda concentrada la
   colapsa—, y por eso el motor cae a su defecto en vez de usar σ = 0. Un σ de
   cero sería certeza absoluta justo donde menos información hay, que es la
   lección que `rivales_desv` ya aprendió en el índice de competencia. */
function medirDispersion(gruposEntidad, minProcesos = MIN_PROCESOS) {
  const iqrs = [];
  let celdas = 0, iqrCero = 0;
  /* Misma forma que `estimarEncogimientoBaja`: el acumulador por entidad es un
     objeto indexado, no un Map. Y se leen los percentiles del REGISTRO
     PUBLICADO, no del histograma crudo: bajo el mínimo el registro los anula a
     propósito, y contarlos aquí resucitaría una cifra derivada sin base. */
  for (const g of Object.values(gruposEntidad || {})) {
    const r = registroPublicado(g);
    if (!r || r.procesos == null || r.procesos < minProcesos) continue;
    if (r.baja_p25 == null || r.baja_p75 == null) continue;
    celdas++;
    const iqr = r.baja_p75 - r.baja_p25;
    if (!(iqr > 0)) { iqrCero++; continue; }
    iqrs.push(iqr);
  }
  if (!celdas) return { celdas: 0, iqr_cero: 0, medibles: 0, iqr_p25: null, iqr_mediana: null, iqr_p75: null,
    sigma_mediana: null, por_debajo_del_defecto: null, defecto_del_motor: DISPERSION_DEFECTO_MOTOR, nota: NOTA_DISPERSION };
  iqrs.sort((a, b) => a - b);
  const pct = (q) => (iqrs.length ? iqrs[Math.min(iqrs.length - 1, Math.floor(q * iqrs.length))] : null);
  const sigmaDe = (iqr) => Math.max(0.5, iqr / 1.349);
  const mediana = pct(0.5);
  return {
    celdas, iqr_cero: iqrCero, medibles: iqrs.length,
    iqr_p25: pct(0.25), iqr_mediana: mediana, iqr_p75: pct(0.75),
    sigma_mediana: mediana == null ? null : Math.round(sigmaDe(mediana) * 10) / 10,
    /* Cuántas celdas MEDIBLES tienen una dispersión por debajo del defecto que
       el motor usa cuando no la puede medir. Si son pocas, el defecto es más
       estrecho que el mercado y está afirmando una precisión que no existe. */
    por_debajo_del_defecto: iqrs.filter((i) => sigmaDe(i) < DISPERSION_DEFECTO_MOTOR).length,
    defecto_del_motor: DISPERSION_DEFECTO_MOTOR,
    nota: NOTA_DISPERSION,
  };
}

  const meta = {
    generado: new Date().toISOString(),
    min_procesos: MIN_PROCESOS,
    cortes: { alto_desde: CORTE_ALTO, medio_desde: CORTE_MEDIO },
    filtros: { ratio_min: RATIO_MIN, baja_min: BAJA_MIN },
    procesos_con_par: p.stats.analizados + p.stats.bajo_30_pct + p.stats.sobre_110_pct,
    procesos_analizados: p.stats.analizados,
    // los bloques del histórico que no se pudieron leer y quedaron fuera (null: no se contaron todos)
    bloques_ilegibles: typeof p.stats.bloques_ilegibles === "number" ? p.stats.bloques_ilegibles : null,
    // en producción la mediana global es 0 %: si esto se acercara al total, la
    // causa sería que el valor adjudicado copia al presupuesto, no el mercado
    baja_exactamente_cero: p.stats.baja_exactamente_cero,
    // la baja del mercado entero, ponderada por proceso (no la media de las
    // medianas por entidad, que pesaría igual a una alcaldía con 5 procesos
    // que a una gobernación con 500)
    baja_mediana_global: percentilHistograma(p.stats.hist_global, p.stats.analizados, 0.5),
    baja_p25_global: percentilHistograma(p.stats.hist_global, p.stats.analizados, 0.25),
    baja_p75_global: percentilHistograma(p.stats.hist_global, p.stats.analizados, 0.75),
    /* LA MISMA CIFRA, ABIERTA POR MODALIDAD. Es el motivo de todo esto: la
       global mezcla mínima cuantía —que se adjudica una y otra vez por el
       presupuesto oficial— con licitación pública, donde sí se compite por
       precio, y el resultado sugiere que nunca hay que descontar.
       `sin_modalidad` + Σ procesos de las cubetas = `procesos_analizados`, y
       hay prueba de esa igualdad: sin ella una cubeta podría perderse sin que
       nadie lo notara. */
    por_modalidad: Object.fromEntries(
      Object.entries(p.stats.hist_modalidad || {})
        .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
        .map(([m, s]) => [m, subRegistro(s, MIN_PROCESOS)]),
    ),
    sin_modalidad: p.stats.sin_modalidad || 0,
    // en mínima cuantía gana el menor precio: cuánto bajó el ganador, por tramo de oferentes
    minima_cuantia: tablaMinimaPublicada(p.stats.minima),
    modalidades_conocidas: modalidadesConocidas(),
    // m_b para encoger la mediana de una celda hacia su modalidad (factor de precio)
    encogimiento: estimarEncogimientoBaja(p.acc.entidad),
    // cuánto se dispersa la baja de verdad: hoy, cuando no se puede medir,
    // el motor de precio usa un supuesto sin fuente. Ver `medirDispersion`.
    dispersion: medirDispersion(p.acc.entidad),
    /* Explica un `por_granularidad.entidad_familia` vacío: si esto iguala a
       `procesos_analizados`, la causa no es el mercado sino que el código
       principal no se pudo leer. El 24-ago-2026 se atribuyó a un corpus sin
       código; el 23-sep-2026 el árbol lo desmintió: `familiaDe` rechazaba el
       prefijo «V1.» con el que SECOP II lo publica (ver `codigoPrincipalDe`).
       La proyección guarda la columna tal cual, así que una RECONSTRUCCIÓN
       del índice debería bastar; si tras ella sigue igualando a los
       analizados, entonces sí falta la columna y hay que re-extraer. Vale ya
       en la primera construcción: un progreso de la lectura anterior se
       descarta (`REGLA_FAMILIA`), no se mezcla. */
    sin_familia_legible: p.stats.sin_familia_legible,
    sin_segmento_legible: p.stats.sin_segmento_legible,
    descartados: {
      sin_precio_base: p.stats.sin_precio_base,
      sin_adjudicado: p.stats.sin_adjudicado,
      adjudicatario_no_definido: p.stats.adjudicatario_no_definido,
      bajo_30_pct: p.stats.bajo_30_pct,
      sobre_110_pct: p.stats.sobre_110_pct,
    },
    filas_leidas: p.stats.filas,
    meses: p.stats.meses,
    entidades_clasificadas: resumen.entidad ? resumen.entidad.clasificados : 0,
    entidades_sin_dato: resumen.entidad ? resumen.entidad.por_nivel.sin_dato : 0,
    por_granularidad: resumen,
  };
  await escribirJSON(redis, CLAVES.indiceBajaMeta, meta);
  await redis.del(CLAVES.indiceBajaProgreso);
  // la caché de /api/indice-baja lleva el sello del índice, pero se borra
  // igualmente aquí: una caché que solo caduca es una caché que miente una hora
  await redis.del(CLAVES.cacheIndiceBaja);
  log(`índice de baja publicado: ${meta.entidades_clasificadas} entidades clasificadas`);
  /* La foto va AL FINAL, con los cuatro hashes y su meta ya publicados: si la función muere
     aquí, el índice queda entero y los lectores siguen en Redis hasta la próxima publicación. */
  if (foto) {
    const f = await Foto.escribirFoto(redis, "baja", selloIndiceBaja(meta), foto);
    log(f.escrita ? `foto del índice de baja en el almacén: ${f.bytes} bytes` : `foto del índice de baja NO escrita (${f.motivo}${f.detalle ? `: ${f.detalle}` : ""})`);
  }
  return { done: true, ...meta };
}

/* ============================ lectura ============================ */
async function leerIndiceBajaMeta(redis) { return leerJSON(redis, CLAVES.indiceBajaMeta); }
/* El sello de una publicación: lo memoiza el listado, lo lleva la caché de op=baja y lo lleva la
   foto del almacén (lib/foto_indice). UNA definición para los tres. */
const selloIndiceBaja = (m) => `${m.generado}|${m.procesos_analizados}`;
/* Qué necesita la copia nocturna para rehacer la foto de este índice (lib/foto_indice.asegurarFotos). */
const FUENTE_FOTO = Object.freeze({ nombre: "baja", leerMeta: leerIndiceBajaMeta, selloDe: selloIndiceBaja,
  claves: Object.freeze(GRANULARIDADES.map((nivel) => CLAVES.indiceBaja(nivel))) });

/* Las cuatro granularidades de una vez, y /api/oportunidades lo memoiza por
   instancia caliente contra el sello de la meta.
   POR PARTES, NO DE UN SOLO HGETALL (26-sep-2026). Medido en producción: uno de
   estos hashes devolvía 12 MB y Upstash corta la respuesta en 10 MB, así que la
   baja no se leía en NINGUNA fila («Suelen bajar: no se pudo consultar» en el
   100 %, Precios sin baja de mercado, op=baja en 502). Cada hash crece con el
   corpus y con el número de familias leídas, así que se lee con HSCAN
   (`redis.hgetallPorPartes`, lib/redis): el mismo objeto, en viajes de ~1 000
   campos. Los cuatro hashes se piden a la vez para que la lectura no sume el
   tiempo de los cuatro.
   DESDE EL ALMACÉN DE ARCHIVOS SI CASA (27-oct-2026, lib/foto_indice): con las variables
   OBJETOS_* y una foto con el sello de la meta vigente que traiga LOS CUATRO hashes, llegan de
   ahí y Upstash no gasta sus ~21 MB; si no, de Redis como siempre. `meta` la pasa quien ya la
   leyó; sin ella (y con almacén) se lee aquí, una clave de ~7 KB. */
async function leerIndiceBaja(redis, { meta } = {}) {
  let sello = null;
  if (Foto.hayAlmacen()) {
    let m = meta;
    if (m === undefined) { try { m = await leerIndiceBajaMeta(redis); } catch { m = null; } }
    sello = m ? selloIndiceBaja(m) : null;
  }
  const crudos = await Foto.leerHashes(redis, "baja", sello, GRANULARIDADES.map((nivel) => CLAVES.indiceBaja(nivel)));
  const out = {};
  GRANULARIDADES.forEach((nivel, i) => {
    const mapa = {};
    for (const [k, v] of Object.entries(crudos[i] || {})) {
      if (v == null) continue;
      if (typeof v === "object") { mapa[k] = v; continue; }
      try { mapa[k] = JSON.parse(v); } catch { /* campo corrupto: se ignora */ }
    }
    out[nivel] = mapa;
  });
  return out;
}

const SIN_DATO = Object.freeze({
  nivel: "sin_dato", baja_mediana: null, baja_promedio: null, baja_p25: null, baja_p75: null,
  procesos_contados: 0, granularidad_utilizada: null,
  // presente SIEMPRE, también aquí: si faltara, un consumidor no podría
  // distinguir «no se refinó por modalidad» de «este campo no existe» — es la
  // misma cerradura que `granularidad_utilizada`, que nunca viaja ausente
  modalidad_utilizada: null,
  /* el máximo visto es 0 (o no hay índice): lo que falta es la baja, dicho sin
     «históricos», que el dueño leyó como «no hay histórico» junto a una tarjeta
     que sí lo tenía (24-sep-2026) */
  mensaje: "Sin datos de baja de esta entidad.",
});

/* LA BAJA QUE NO SE PUDO LEER NO ES «SIN DATOS HISTÓRICOS» (23-sep-2026). Un
   fallo del HGETALL de `indice:baja:*` o de su meta se tragaba y cada fila
   decía «Sin datos históricos de baja para esta entidad» con 0 contratos, y la
   ganancia caía al presupuesto oficial afirmando «no hay historial suficiente»
   de una entidad con doce adjudicados. Es la regla de la competencia
   (lib/indice_competencia.SIN_LECTURA), con el MISMO centinela: quien no pudo
   leer pasa INDICE_NO_LEIDO y `bajaDeMercado` responde este registro. Conteo
   null —nadie contó nada, jamás 0— y el mensaje dice lo único cierto. */
const { INDICE_NO_LEIDO } = require("./indice_competencia.js");
const SIN_LECTURA_BAJA = Object.freeze({
  ...SIN_DATO,
  procesos_contados: null,
  motivo: "no_se_leyo",
  /* Sin «vuelva a cargar en unos minutos» (26-sep-2026): el fallo medido en
     producción (una respuesta de más de 10 MB) salía igual en cada carga, y
     prometer que recargar lo arregla era falso. Se dice lo cierto —falló la
     consulta, no faltan datos— y qué hacer mientras tanto con el precio.
     Sin «esta cifra» (27-sep-2026): en este estado NO hay cifra de baja, y en
     Precios la frase queda justo debajo del precio mínimo, que «esta cifra»
     señalaba como la que no había que usar. Se dice qué falta y dónde mirarlo. */
  mensaje: "No se pudo consultar cuánto se suele bajar en esta entidad: falló la consulta, no es falta de datos. "
    + "Mientras tanto, para saber a qué precio se adjudica aquí, revise en SECOP II a qué valor adjudicó esta "
    + "entidad sus contratos anteriores.",
});

/* Un registro solo cuenta si tiene base: mínimo de procesos, nivel clasificado
   y mediana presente. Es el MISMO contrato que `competenciaDe`, y existe por lo
   mismo: `indice:baja` tampoco se purga, así que un hash escrito por una
   versión anterior no puede colar una cifra sin base. */
function utilizable(m) {
  if (!m || m.ref) return null;
  const procesos = Math.max(0, Math.trunc(numero(m.procesos ?? m.procesos_contados) || 0));
  if (procesos < MIN_PROCESOS) return null;
  if (!NIVELES_CLASIFICADOS.includes(m.nivel)) return null;
  const mediana = numero(m.baja_mediana);
  if (mediana == null) return null;
  return { procesos, mediana, m };
}

/* ══════════ EL MISMO DATO, DICHO COMO INSTRUCCIÓN DE PRECIO ═════════════════
   «Descuento típico del 5 %» describe una PROPIEDAD DE LA ENTIDAD, y como tal
   es inútil: el dueño lo dijo con todas las letras — «¿de qué me sirve que me
   diga que la entidad adjudica el 95 % de su presupuesto?». Tiene razón sobre
   el síntoma, aunque la cifra no mide eso: NO mide si la entidad ejecuta su
   presupuesto (eso lo obliga la norma), mide CUÁNTO DESCONTÓ EL QUE GANÓ. Son
   dos cosas distintas y la redacción vieja las confundía. De ahí que sonara a
   trivia.

   Dicho como lo que de verdad decide —a qué precio hay que ofertar para tener
   opción—, el mismo número es de lo más accionable que tiene la aplicación. La
   cifra no cambia: cambia de quién habla la frase, de la entidad a QUIEN VA A
   OFERTAR. */
/* LA TABLA ÚNICA DE ALCANCES (23-sep-2026): qué cuenta cada nivel de la
   cascada, dicho UNA vez, y la leen la nota de la tarjeta (`DONDE_SE_MIDIO`,
   publicada como `baja_donde`), el panel de Precios (`fraseBaja`, que llama a
   `dondeSeMidio`) y las frases de este módulo (`mensajeDe`,
   `mensajeDepartamento`). La entidad entera y el departamento entero cuentan
   TODO lo que se adjudicó ahí con un código que pasó la ingesta —obra,
   consultoría, interventoría, y también servicios como los de salud (8512 pasa
   el filtro de ingesta, medido)—, así que «todos los tipos de obra» afirmaba de
   más. Y un nivel por familia no es «este tipo de obra»: la familia de un
   contrato de salud o de consultoría tampoco es obra. Antes había cuatro
   redacciones del mismo hecho —«en todo lo que contrata» en la nota, «en todos
   los tipos de contrato» en el título del mismo botón, «para este tipo de obra»
   y «en este tipo de obra» en las frases— y ya decían cosas distintas. */
const ALCANCE_FAMILIA = "en contratos como este";
const ALCANCE_TODO = "en todos los tipos de contrato";
const ALCANCE_DE = Object.freeze({
  entidad_familia: ALCANCE_FAMILIA,
  entidad: ALCANCE_TODO,
  departamento_familia: ALCANCE_FAMILIA,
  departamento: ALCANCE_TODO,
});
/* «, en contratos como este» para pegar detrás del lugar; una granularidad
   desconocida es INERTE: sin alcance, nunca uno de los dos elegido a dedo. */
const conAlcance = (granularidad) =>
  (Object.prototype.hasOwnProperty.call(ALCANCE_DE, granularidad) ? `, ${ALCANCE_DE[granularidad]}` : "");
function mensajeDe(granularidad, mediana, procesos, m, modalidad, soloHecho = false) {
  const pct = `${mediana}%`;
  /* La modalidad, cuando se usó, va DELANTE: es la distinción que más cambia la
     decisión de precio, y una mediana de licitación pública leída como si fuera
     la de la entidad entera es exactamente el error que este refinamiento
     existe para evitar. */
  const enMod = modalidad ? ` en ${modalidad}` : "";
  const base = `${procesos} ${procesos === 1 ? "contrato ya adjudicado" : "contratos ya adjudicados"}`;
  /* El alcance va DETRÁS DEL LUGAR, nunca dentro del paréntesis de la base:
     «(7 contratos ya adjudicados en contratos como este)» repetía la palabra. */
  const alcance = conAlcance(granularidad);
  const propia = granularidad === "entidad" || granularidad === "entidad_familia";

  /* Una mediana de 0 NO es «sin dato» aquí (excepción declarada de R1:
     adjudicar por el presupuesto oficial es la mediana real en mínima cuantía),
     pero «ofertá 0 % por debajo» sería una instrucción absurda. Se dice lo que
     de verdad pasa: aquí se gana sin descontar. */
  /* …y con base ajena a la entidad se dice de dónde sale, igual que abajo
     (22-sep-2026): esta rama se saltaba el reparto por granularidad y la
     tarjeta leía «aquí» como «esta entidad» sobre contratos de todo el
     departamento. */
  const dondeAjeno = (m && m.departamento) || "el departamento";
  if (mediana <= 0 && soloHecho) {
    // licitación y menor cuantía: lo que hicieron los que ganaron, no «aquí se gana» (28-oct-2026)
    return propia
      ? `Los que ganaron${enMod} en esta entidad${alcance}${alcance ? "," : ""} ofertaron prácticamente por el presupuesto oficial (${base}).`
      : `Esta entidad no tiene historial propio suficiente: en ${dondeAjeno}${alcance}, los que ganaron${enMod} ofertaron prácticamente por el presupuesto oficial (${base}).`;
  }
  if (mediana <= 0) {
    /* …y con la base de la entidad se dice su alcance, igual que en la rama de
       abajo (23-sep-2026): «Aquí se gana sin bajar el precio (7 contratos)»
       sobre todo lo que contrata la entidad —salud, consultoría, obra— se leía
       como si fueran obras como esta; con la familia, lo mismo en su medida. */
    const lugar = propia ? ` en esta entidad${alcance},` : "";
    return `Aquí se gana sin bajar el precio: los que ganaron${enMod}${lugar} ofertaron prácticamente por el `
      + `presupuesto oficial (${base}).`
      + (propia ? "" : ` Esta entidad no tiene historial propio suficiente: sale de lo adjudicado en ${dondeAjeno}${alcance}.`);
  }

  /* EN LICITACIÓN Y MENOR CUANTÍA, EL HECHO Y NO LA INSTRUCCIÓN (28-oct-2026, `soloHecho`): se midió que el precio,
     solo, no predice quién gana (lib/frecuencia_precio), así que «para tener opción hay que ofertar cerca de X»
     afirmaba lo contrario debajo del aviso que lo dice. Lo que descontaron los que ganaron sí es un hecho. */
  if (soloHecho) {
    return propia
      ? `Los que ganaron${enMod} en esta entidad${alcance}${alcance ? "," : ""} descontaron cerca de ${pct} del presupuesto oficial (${base}).`
      : `Esta entidad no tiene historial propio suficiente: los que ganaron${enMod} en ${dondeAjeno}${alcance}${alcance ? "," : ""} descontaron cerca de ${pct} del presupuesto oficial (${base}).`;
  }
  const instruccion = `Para tener opción hay que ofertar cerca de ${pct} por debajo del presupuesto oficial`;
  if (propia) {
    return `${instruccion}: es lo que descontaron los que ganaron${enMod} en esta entidad${alcance} (${base}).`;
  }
  return `${instruccion}. Esta entidad no tiene historial propio suficiente, así que sale de lo que `
    + `descontaron los que ganaron${enMod} en ${dondeAjeno}${alcance} (${base}).`;
}

/* ============================ bajaDeMercado ============================
   PUNTO ÚNICO DE PASO de los tres consumidores (tarjeta, /api/resumen,
   lib/probabilidad), igual que `competenciaDe`. Toma el índice como argumento
   —no lo cachea por dentro— para que no haya estado global escondido en una
   función serverless y para que las pruebas puedan construir uno a mano.

   `granularidad` fija DÓNDE EMPIEZA la cascada, no dónde termina: siempre se
   degrada hacia lo más general y `granularidad_utilizada` dice qué respondió.

   LA MODALIDAD REFINA DENTRO DE CADA NIVEL, NO ES UN NIVEL MÁS. Es una decisión
   deliberada: `GRANULARIDADES` es una cascada ORDENADA con la invariante de que
   solo baja en especificidad, y meter la modalidad como escalón obligaría a
   duplicar la lista y a decidir si «entidad+modalidad» es más o menos específico
   que «entidad+familia» — una pregunta que no tiene respuesta buena. Así, en
   cada nivel que la cascada visita se prueba primero la cubeta de la modalidad
   del proceso y, si no tiene base, la cifra mezclada de ese mismo nivel.
   `granularidad_utilizada` conserva EXACTAMENTE su significado anterior y
   `modalidad_utilizada` dice si hubo refinamiento: dos preguntas distintas, dos
   campos distintos.

   `modalidad` explícita gana sobre la del proceso; `modalidad: null` desactiva
   el refinamiento y devuelve la cifra mezclada, que es lo que necesita quien
   quiera comparar las dos.

   COMPATIBILIDAD: `indice:baja` NO SE PURGA NUNCA, así que en producción sigue
   vivo el hash escrito por la versión anterior, sin `por_modalidad`. Sin esa
   clave no hay cubeta que probar y la función se comporta EXACTAMENTE como
   antes — no hace falta reconstruir el índice para que la app siga sirviendo. */
function bajaDeMercado(indice, lic, { granularidad = "entidad_familia", modalidad } = {}) {
  if (indice === INDICE_NO_LEIDO) return SIN_LECTURA_BAJA;
  if (!indice || !lic) return SIN_DATO;
  const mod = modalidad === undefined ? modalidadCanonica(lic) : (modalidad || null);

  const ent = claveCanonica(lic.entidad);
  const depto = String(lic.departamento_entidad || "").trim().toUpperCase();
  const fam = familiaDe(lic);
  const soloHecho = precioNoPrediceEn(modalidadDeFila(lic));

  const candidatas = [
    { g: "entidad_familia", clave: ent && fam ? `${ent}|${fam}` : null },
    { g: "entidad", clave: ent || null },
    { g: "departamento_familia", clave: depto && fam ? `${depto}|${fam}` : null },
  ];
  // `slice` y no una rotación: pedir `entidad` no puede acabar respondiendo con
  // `entidad_familia`, que es MÁS específica de lo que se pidió. La cascada solo
  // baja en especificidad, nunca sube.
  const desde = Math.max(0, GRANULARIDADES.indexOf(granularidad));
  const orden = candidatas.slice(desde);

  let vistosSinBase = 0;
  const respuesta = (g, ok, usoMod, refMensaje) => ({
    nivel: ok.m.nivel,
    baja_mediana: ok.mediana,
    // el promedio acompaña a la mediana, nunca la sustituye: con la
    // distribución de baja tan sesgada hacia el 0 % que tiene el mercado
    // colombiano, la media sola daría una imagen equivocada
    baja_promedio: numero(ok.m.baja_promedio),
    baja_p25: numero(ok.m.baja_p25),
    baja_p75: numero(ok.m.baja_p75),
    procesos_contados: ok.procesos,
    granularidad_utilizada: g,
    // CANÓNICA en el campo (es con la que se agrupa y con la que se filtra por
    // `?modalidad=`), ORIGINAL en el mensaje (es la que lee una persona)
    modalidad_utilizada: usoMod,
    mensaje: mensajeDe(g, ok.mediana, ok.procesos, refMensaje, usoMod && ((ok.m && ok.m.etiqueta) || usoMod), soloHecho),
  });

  const { hallazgo, vistosSinBase: vistos, dondeVisto } = resolverCascada(indice, orden, mod);
  if (hallazgo) return respuesta(hallazgo.g, hallazgo.ok, hallazgo.usoMod, hallazgo.usoMod ? hallazgo.m : hallazgo.ok.m);
  vistosSinBase = vistos;

  /* EL CONTEO DICE DÓNDE SE CONTÓ (24-sep-2026): «hacen falta 5 procesos
     adjudicados y hay 1» salía sin lugar para una entidad sin un solo contrato,
     y el 1 era de su departamento. El lugar sale de la tabla única
     (`dondeSeMidio`), la misma de la nota de la tarjeta y del panel. */
  if (vistosSinBase > 0) {
    return {
      ...SIN_DATO,
      procesos_contados: vistosSinBase,
      mensaje: `Sin base suficiente: hacen falta ${MIN_PROCESOS} procesos adjudicados y hay ${vistosSinBase} en ${dondeSeMidio(dondeVisto)}.`,
    };
  }
  return SIN_DATO;
}

/* EL RECORRIDO DE UNA CASCADA, una sola vez: el primer nivel con base, con el
   refinamiento por modalidad dentro de cada nivel antes de la cifra mezclada.
   `utilizable` se reutiliza tal cual sobre la cubeta —tiene la misma forma que
   el registro— para que el umbral de «tiene base» sea uno solo y no dos que se
   puedan desincronizar. Lo comparten `bajaDeMercado` (la cascada que DECIDE el
   precio) y `bajaDepartamentoDe` (la lectura del departamento, que solo se
   ENSEÑA): dos bucles «equivalentes hoy» divergirían a la primera corrección. */
function resolverCascada(indice, orden, mod) {
  // se recuerda el mayor conteo visto aunque no alcance el mínimo: es un hecho,
  // y es lo que explica en la tarjeta por qué sale ⚪ en vez de un número.
  // …Y DÓNDE se vio (24-sep-2026): «hay 1» sin lugar se leía como de la
  // entidad, que no tenía ninguno; el 1 era de su departamento. En un empate
  // gana el nivel más específico (el primero de la cascada).
  let vistosSinBase = 0;
  let dondeVisto = null;
  for (const { g, clave } of orden) {
    if (!clave) continue;
    const m = (indice[g] || {})[clave];
    if (mod && m && !m.ref && m.por_modalidad) {
      const okMod = utilizable(m.por_modalidad[mod]);
      if (okMod) return { hallazgo: { g, ok: okMod, usoMod: mod, m }, vistosSinBase, dondeVisto };
    }
    const ok = utilizable(m);
    if (!ok) {
      const n = m ? Math.max(0, Math.trunc(numero(m.procesos ?? m.procesos_contados) || 0)) : 0;
      if (n > vistosSinBase) { vistosSinBase = n; dondeVisto = g; }
      continue;
    }
    return { hallazgo: { g, ok, usoMod: null, m: ok.m }, vistosSinBase, dondeVisto };
  }
  return { hallazgo: null, vistosSinBase, dondeVisto };
}

/* DÓNDE SE MIDIÓ LA BAJA, en palabras de pantalla (22-sep-2026). Una sola
   derivación para la tarjeta (`lib/ganancia` la publica como `baja_donde`) en
   vez de que cada pantalla decodifique la granularidad por su cuenta; las
   frases enteras del panel (`fraseBaja`) y del chip (`mensajeDe`) siguen
   siendo suyas. Sin granularidad (una respuesta de la versión anterior) se
   dice «esta zona», que no afirma de más.
   CUATRO LUGARES, NO DOS (23-sep-2026): «esta entidad» juntaba la entidad en
   contratos de la misma familia con la entidad EN TODO LO QUE CONTRATA, y los
   «7 contratos» de la tarjeta podían ser de salud o consultoría dichos como
   si fueran obras así. Cada granularidad dice su alcance; una desconocida es
   INERTE («esta zona»), nunca una de las cuatro elegida por prefijo. La
   granularidad «departamento» no entra en la cascada que decide
   (`bajaDeMercado`), pero la frase existe para quien la lea. El alcance sale
   de la tabla única (`ALCANCE_DE`), la misma de las frases. */
const DONDE_SE_MIDIO = Object.freeze({
  entidad_familia: `esta entidad${conAlcance("entidad_familia")}`,
  entidad: `esta entidad${conAlcance("entidad")}`,
  departamento_familia: `su departamento${conAlcance("departamento_familia")}`,
  departamento: `su departamento${conAlcance("departamento")}`,
});
function dondeSeMidio(granularidad) {
  const g = String(granularidad || "");
  return Object.prototype.hasOwnProperty.call(DONDE_SE_MIDIO, g) ? DONDE_SE_MIDIO[g] : "esta zona";
}

/* ============================ bajaDepartamentoDe ============================
   «CÓMO SE ADJUDICA EN SU DEPARTAMENTO» (M-COMP-01, 6-sep-2026): la lectura
   del hash `departamento` (y de `departamento_familia` cuando el proceso trae
   familia legible), que el índice construía desde ago 2026 y ningún consumidor
   leía. Se EXPONE, no se recalcula, y NO entra en la cascada de
   `bajaDeMercado`: el hash de departamento sigue siendo solo para consulta
   (decisión del 24-ago-2026), así que esta lectura acompaña a la cifra que
   decide el precio y no la sustituye. Misma regla de base (`utilizable`, el
   mismo mínimo), mismo refinamiento por modalidad, y «sin dato» con el conteo
   cuando no alcanza — nunca se rebaja el umbral. `null` sin departamento en
   el proceso (sin dato ≠ cero) o sin índice. */
function mensajeDepartamento(mediana, procesos, depto, granularidad, modalidad) {
  const enMod = modalidad ? ` en ${modalidad}` : "";
  const base = `${procesos} ${procesos === 1 ? "contrato ya adjudicado" : "contratos ya adjudicados"}`;
  // el alcance, de la tabla única y detrás del lugar: dentro del paréntesis
  // decía «(5 contratos ya adjudicados en contratos como este)»
  const alcance = conAlcance(granularidad);
  if (mediana <= 0) {
    return `En ${depto}${alcance}, se gana sin bajar el precio: los que ganaron${enMod} ofertaron prácticamente por el `
      + `presupuesto oficial (${base}).`;
  }
  return `En ${depto}${alcance}, los que ganaron${enMod} descontaron cerca de ${mediana}% del presupuesto oficial `
    + `(${base}).`;
}

function bajaDepartamentoDe(indice, lic, { modalidad } = {}) {
  if (!indice || !lic) return null;
  const depto = String(lic.departamento_entidad || "").trim().toUpperCase();
  if (!depto) return null;
  const mod = modalidad === undefined ? modalidadCanonica(lic) : (modalidad || null);
  const fam = familiaDe(lic);
  const orden = [
    { g: "departamento_familia", clave: fam ? `${depto}|${fam}` : null },
    { g: "departamento", clave: depto },
  ];
  const { hallazgo, vistosSinBase } = resolverCascada(indice, orden, mod);
  if (hallazgo) {
    const { g, ok, usoMod, m } = hallazgo;
    const etiqueta = usoMod ? ((ok.m && ok.m.etiqueta) || usoMod) : null;
    return {
      departamento: depto,
      nivel: ok.m.nivel,
      baja_mediana: ok.mediana,
      baja_promedio: numero(ok.m.baja_promedio),
      baja_p25: numero(ok.m.baja_p25),
      baja_p75: numero(ok.m.baja_p75),
      procesos_contados: ok.procesos,
      min_procesos: MIN_PROCESOS,
      granularidad_utilizada: g,
      modalidad_utilizada: usoMod,
      mensaje: mensajeDepartamento(ok.mediana, ok.procesos, depto, g, etiqueta),
    };
  }
  return {
    departamento: depto,
    nivel: "sin_dato",
    baja_mediana: null, baja_promedio: null, baja_p25: null, baja_p75: null,
    procesos_contados: vistosSinBase,
    min_procesos: MIN_PROCESOS,
    granularidad_utilizada: null,
    modalidad_utilizada: null,
    mensaje: vistosSinBase > 0
      ? `Sin dato en ${depto}: hacen falta ${MIN_PROCESOS} contratos adjudicados con presupuesto y valor adjudicado y hay ${vistosSinBase}.`
      : `Sin dato en ${depto}: el histórico no tiene contratos adjudicados con presupuesto y valor adjudicado en este departamento.`,
  };
}

/* ============================ bajaSegmentoDe ============================
   Mediana de la entidad para el SEGMENTO UNSPSC del proceso. Se resuelve con la
   misma lectura del hash de entidad —los segmentos van anidados— así que no
   cuesta ningún comando extra de Redis.

   Devuelve `null` (no un objeto «sin dato») porque su consumidor es un campo
   de la respuesta pública que el encargo define como «null si no hay datos». */
function bajaSegmentoDe(indice, lic) {
  if (!indice || !lic) return null;
  const ent = claveCanonica(lic.entidad);
  const seg = segmentoDe(lic);
  if (!ent || !seg) return null;
  const m = (indice.entidad || {})[ent];
  if (!m || m.ref || !m.segmentos) return null;
  const sg = m.segmentos[seg];
  if (!sg || sg.baja_mediana == null) return null;
  const procesos = Math.max(0, Math.trunc(numero(sg.procesos) || 0));
  if (procesos < MIN_SEGMENTO) return null;
  return {
    segmento: seg,
    baja_mediana: numero(sg.baja_mediana),
    baja_promedio: numero(sg.baja_promedio),
    procesos,
    min_procesos: MIN_SEGMENTO,
    nivel: sg.nivel || nivelPorBaja(numero(sg.baja_mediana)),
  };
}

module.exports = {
  dondeSeMidio,
  estimarEncogimientoBaja, encogerBaja,
  construirIndiceBaja, leerIndiceBaja, leerIndiceBajaMeta, selloIndiceBaja, FUENTE_FOTO, bajaDeMercado, bajaSegmentoDe,
  // el registro de la baja que no se pudo leer (quien falla pasa INDICE_NO_LEIDO)
  SIN_LECTURA_BAJA,
  // M-COMP-01: la lectura del departamento (se expone, no decide) y la regla
  // de la baja por fila + el registro publicable, para que el perfil del
  // adjudicatario las LLAME en vez de copiarlas
  bajaDepartamentoDe, bajaDeFila, subRegistro, resolverCascada,
  segmentoDe, MIN_SEGMENTO,
  // la tabla de la mínima cuantía (30-sep-2026) y su única lectura
  frecuenciaMinimaCuantia, tramoDeOferentes, tablaMinimaPublicada, TRAMOS_OFERENTES, MIN_PROCESOS_TRAMO, MODALIDAD_MINIMA, CASI_CERO_PCT,
  modalidadCanonica, modalidadesConocidas, REGIMEN_ESPECIAL, MIN_MODALIDAD: MIN_PROCESOS,
  nivelPorBaja, percentilHistograma, familiaDe, registroPublicado, adjudicatarioReal,
  MIN_PROCESOS, RATIO_MIN, BAJA_MIN, CORTE_ALTO, CORTE_MEDIO, GRANULARIDADES, NIVELES_CLASIFICADOS,
  // la tabla única de alcances: las pruebas afirman contra ella, no contra una segunda copia del texto
  ALCANCE_FAMILIA, ALCANCE_TODO,
};
