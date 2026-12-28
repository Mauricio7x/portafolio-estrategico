/* ============================================================================
   lib/puertas · Las cuatro puertas de viabilidad de un proceso
   ----------------------------------------------------------------------------
   Sustituye al `puntaje_ponderado` (0.4·anticipo + 0.3·cuantía + 0.3·competencia)
   como criterio de decisión. La razón está documentada en docs/ATRACTIVIDAD.md:
   una SUMA PONDERADA es compensatoria, y aquí compensar es un error de
   categoría. No poder financiar la obra no se compensa con cuantía alta; que el
   objeto no esté en el RUP no se compensa con nada. Lo que decide no es el
   orden: son las PUERTAS.

     P1 · RUP          ¿el objeto es de mi especialidad y está en mi RUP?
     P2 · K            ¿la capacidad residual alcanza para esta carga?
     P3 · CAJA         ¿puedo financiar la obra hasta que me paguen?   ← NUEVA
     P4 · COMPETENCIA  ¿cuánta gente se presenta históricamente aquí?

   Cada puerta devuelve `{pasa, …, mensaje}` con su propio dato a la vista: el
   número que sostiene el veredicto viaja SIEMPRE con él, porque una puerta
   cerrada sin la cifra que la cierra no se puede discutir ni corregir.

   P3 es la puerta que de verdad ata, y es información nueva sin un dato nuevo:
   sale de `precio_base` y `duracion`, que ya se proyectan, más el patrimonio
   que ya vive en lib/perfiles. El caso real que la motivó: Génesis (patrimonio
   $211 M) frente a un proceso de $3.100 M necesita financiar ~$620 M antes del
   primer cobro. Hoy la app lo muestra con «Capacidad K ✓» en verde, porque el K
   del RUP mide HABILITACIÓN, no si se puede construir y financiar.

   P4 NUNCA bloquea (ver REGLA DE FALTANTES). Informa y, si la competencia es
   alta, lo advierte — pero un proceso no es inviable por tener rivales.

   P3 NO CIERRA POR EL ANTICIPO QUE SECOP II NO PUBLICA: el dataset p6dx-8zbt no
   trae la columna, así que `anticipo_pct = 0` era a la vez «el pliego dice que
   no hay» y «no se sabe». Lo segundo sale con `sin_dato_de: "anticipo"`, pasa,
   y dice la cifra que habría que financiar si no hubiera ninguno.

   REGLA DE FALTANTES (docs/ATRACTIVIDAD.md §1): un dato ausente no vale 0 ni 1.
   Las puertas que dependen de un dato que el dataset no publica marcan
   `sin_dato: true` y DEJAN PASAR, porque cerrar por ignorancia esconde
   oportunidades reales y el usuario no puede ni enterarse. Lo que no se sabe se
   dice en el mensaje; no se convierte en un veredicto.

   Todo esto se calcula EN LA CONSULTA, con los parámetros del perfil
   consultado: el mismo proceso da puertas distintas para Helder, Génesis y el
   consorcio. Sellarlo en la ingesta (como hacía `puntaje_ponderado`) daba el
   mismo orden a los tres pese a topes de 4.000 / 2.000 / 11.000 SMMLV.
   ========================================================================== */
"use strict";

const { PERFILES } = require("./perfiles.js");
const { salarioDelPliego } = require("./salario_minimo.js");
const { crp, faltantesK } = require("./capacidad.js"); // `calcCRPC`/`plazoMesesDe` ya no se llaman aquí: los envuelve `cargaK`
const { evaluarRup, cargaK, topeAnticipoPct, topeEnPesos } = require("./rup.js");
// ¿la ley pide el requisito a ESTE tipo de contrato y ESTA modalidad? Una sola regla (N19 + N06)
const { requisitosQueAplican, notaConFuente, FRASE_CONFIRME_CAPACIDAD, LO_DISPONIBLE } = require("./requisitos_ley.js");
// el promedio de oferentes se escribe con coma decimal («1,5», no «1.5»): la regla única del servidor
const { numCO } = require("./lenguaje_pantalla.js");

/* Fracción del valor a financiar que hay que tener en patrimonio. Es un
   criterio INTERNO del dueño (no una exigencia legal): con anticipos que el
   dataset no publica y ciclos de cobro de 60-90 días, entrar a una obra sin
   respaldo patrimonial por al menos esta fracción es lo que quiebra empresas
   pequeñas. Se deja como constante nombrada para poder subirla o bajarla en un
   solo sitio cuando el dueño aporte su línea de crédito real. */
const FRACCION_FINANCIACION = 0.20;

/* Tiers del matching UNSPSC (lib/unspsc) y su lectura como puerta.
     clase       la clase del RUP contiene al código publicado → sólido
     familia     la entidad publicó a nivel de familia → amplio, ver pliego
     equivalente clase afín aprendida del histórico de adjudicaciones
     texto       sin código utilizable; lo sostiene el objeto
     ninguno     no hay nada que lo ate al RUP → única causa de NO PASA */
const TIERS_SOLIDOS = ["clase", "familia"];
const TIERS_CON_ADVERTENCIA = ["equivalente", "texto"];

const MENSAJE_TIER = {
  /* sin siglas (3-nov-2026, «Por qué» sin jerga): las palabras son las del glosario —«tipo de trabajo»
     por la clase de códigos, «su registro de proponente» por el RUP—; lo que mide cada tier no cambia */
  clase: "El tipo de trabajo del proceso está inscrito en su registro de proponente.",
  familia: "El proceso se publicó con un tipo de trabajo general: encaja con su registro de proponente, pero verifique el objeto en el pliego.",
  equivalente: "Encaja por un tipo de trabajo afín al que tiene inscrito, no por el mismo. Verifíquelo en el pliego.",
  /* sin afirmar «no se publica»: el tier «texto» también sale cuando el proceso TRAE un código que no está en el
     registro (revisión adversaria; la regla del 18-oct: no decir «sin código» si el proceso trae uno) */
  texto: "El tipo de trabajo del proceso no coincide con su registro de proponente, o no viene publicado: solo lo sostiene el texto del objeto. Verifíquelo en el pliego.",
  ninguno: "Ni el tipo de trabajo ni el objeto del proceso encajan con su registro de proponente.",
};

/* Patrimonio que respalda la FINANCIACIÓN. Para un proponente plural NO es el
   patrimonio del perfil del consorcio de lib/perfiles (ese es el indicador
   habilitante, y con un pliego que pondera sale ponderado): es la SUMA de los patrimonios de los integrantes, porque quien pone la caja
   son ellos. Y en consorcio cada integrante responde por el 100 % del contrato
   (Ley 80/1993 art. 7), no por su porcentaje. */
function patrimonioFinanciero(perfil) {
  if (perfil.integrantes && perfil.integrantes.length) {
    return perfil.integrantes.reduce((a, i) => a + (Number(i.perfil.patrimonio) || 0), 0);
  }
  return Number(perfil.patrimonio) || 0;
}
/* ¿SE CONOCE EL PATRIMONIO? `patrimonioFinanciero` convierte la ausencia en 0 para
   poder sumar; quien CIERRA la caja con esa cifra tiene que preguntar antes si el
   dato existe (`Number(null)` es 0 y un «no sé» no puede cerrar nada). En un plural,
   todos los integrantes tienen que traerlo. */
function patrimonioConocido(perfil) {
  const conocido = (p) => p && p.patrimonio !== null && p.patrimonio !== undefined && p.patrimonio !== ""
    && Number.isFinite(Number(p.patrimonio));
  if (perfil && perfil.integrantes && perfil.integrantes.length) return perfil.integrantes.every((i) => conocido(i && i.perfil));
  return conocido(perfil);
}

const cop = (n) => `$${Math.round(Number(n) || 0).toLocaleString("es-CO")}`;

/* ¿ALGUIEN DECLARÓ EL ANTICIPO, O ES QUE EL DATASET NO LO TRAE? Lo decide la
   MISMA cascada de lib/negocio que fija `anticipo_pct` (una segunda regla aquí
   divergiría a la primera corrección). `enriquecer` ya publica el campo; las
   filas guardadas en la caché ANTES de que existiera no lo llevan, así que se
   recalcula sobre el texto del objeto —que sí viaja con la fila— en vez de
   esperar una full. Require diferido: lib/negocio → lib/filtros → (diferido)
   lib/negocio ya es un ciclo vivo, y cargarlo aquí arriba lo tensaría sin
   necesidad. */
const { diferida } = require("./diferida.js");
const anticipoDeclarado = diferida(() => require("./negocio.js").anticipoDeclarado);
function anticipoDeclaradoEn(lic) {
  return anticipoDeclarado(lic); // él decide, incluida la lectura del campo ya resuelto
}

/* EL CÓDIGO CASA, PERO SOLO POR UNA CLASE DE SERVICIOS QUE NO SON OBRA
   (23-sep-2026). Mensajería, revisoría fiscal, gestión documental, primera
   infancia… entran por clases 80/84/85/86/91/93 que los RUP inscriben para la
   gerencia de proyectos y la interventoría. La pertinencia no los descarta
   —ninguna lista los alcanza a todos y esconder por la duda es el falso
   negativo caro—, pero P1 ya no pasa LIMPIO: «la clase está inscrita» era
   verdad y enterraba lo que importa. Frase llana, de usted, sin la sigla.

   DICE LO QUE SE MIDIÓ, NO MÁS (23-sep-2026, revisión adversaria): lo medido es
   una AUSENCIA —ninguna lista de vocabulario de obra casa con el objeto—, y
   «el objeto no describe una obra» la volvía un hecho negativo, falso en
   «IMPERMEABILIZACIÓN DE CUBIERTAS DEL HOSPITAL» con 80101600: el «sin dato ≠
   cero» pasado a texto. Una sola redacción para las tres salidas (P1, la línea
   de la tarjeta, que la lee de aquí vía `p1_rup.mensaje`, y la frase del socio,
   que la llama con el nombre del socio): tres redacciones del mismo hecho ya
   habían divergido en el orden de las cláusulas. */
const mensajeCasaSoloPorServicio = (quien) =>
  `${quien} tiene el código de este proceso, pero el objeto no dice que sea una obra: confírmelo en el pliego antes de contar con él.`;
const MENSAJE_CASA_SOLO_POR_SERVICIO = mensajeCasaSoloPorServicio("Su registro");

/* ── P1 · el objeto está en el RUP ───────────────────────────────────────── */
function p1Rup(rup) {
  const tier = (rup && rup.tier) || "ninguno";
  // `rup.paso` nombra la etapa de la cascada donde murió el objeto (convenio,
  // blacklist, pertinencia, anti-suministro…). Con `paso` no hay puerta que
  // valga: el proceso no es del negocio, aunque el código casara.
  const pasa = !rup.paso && TIERS_SOLIDOS.concat(TIERS_CON_ADVERTENCIA).includes(tier);
  // lo decide la pertinencia (lib/filtros, paso 4), no una segunda regla aquí
  const casaSoloPorServicio = pasa && TIERS_SOLIDOS.includes(tier)
    && !!(rup.pertinencia && rup.pertinencia.casa_solo_por_servicio);
  /* MÍNIMA CUANTÍA: LA LEY NO PIDE EL REGISTRO (27-sep-2026, N06). Ley 1150 de
     2007, art. 6, modificado por el art. 221 del Decreto Ley 19 de 2012 (lo
     declara lib/requisitos_ley, que lib/rup copia en `registro_exigido`). El
     código no decide ahí —lib/filtros lo manda por la ruta del objeto—, así que
     un encaje débil no se explica con «confírmelo en su registro»: se dice lo
     cierto y a dónde mirar. Un encaje por clase sigue diciendo que está inscrito
     (es verdad), y el objeto que no es obra sigue cayendo por la pertinencia. */
  const sinRegistroExigido = rup.registro_exigido === false;
  const objetoDudosoSinRegistro = rup.paso === "unspsc" && sinRegistroExigido && !!rup.registro_frase_objeto_dudoso;
  return {
    pasa,
    tier,
    advertencia: pasa && (TIERS_CON_ADVERTENCIA.includes(tier) || casaSoloPorServicio),
    casa_solo_por_servicio: casaSoloPorServicio,
    registro_exigido: rup.registro_exigido === undefined ? null : rup.registro_exigido,
    objeto_dudoso_sin_registro: objetoDudosoSinRegistro,
    /* el código no casa y el objeto no dice obra: en mínima cuantía lo que cierra es el
       objeto, no el registro, y el mensaje lo dice así (paso «unspsc» de lib/filtros) */
    mensaje: objetoDudosoSinRegistro ? rup.registro_frase_objeto_dudoso
      : rup.paso ? (rup.motivo || "El objeto no es de su especialidad.")
      : casaSoloPorServicio ? MENSAJE_CASA_SOLO_POR_SERVICIO
      : sinRegistroExigido && TIERS_CON_ADVERTENCIA.includes(tier) && rup.registro_frase ? rup.registro_frase
      // lo sostiene el tipo de contrato que publica SECOP, no el objeto (30-sep-2026, lib/filtros.obraDeclarada)
      : rup.unspsc && (rup.unspsc.obra_declarada || rup.unspsc.consultoria_sin_codigo) && rup.unspsc.mensaje ? rup.unspsc.mensaje
      : (MENSAJE_TIER[tier] || MENSAJE_TIER.ninguno),
  };
}

/* ── P2 · capacidad residual de contratación (K) ─────────────────────────── */
function p2K(lic, perfil) {
  const presupuesto = Number(lic.cuantia_cop ?? lic.precio_base) || 0;
  const crpVal = crp(perfil, presupuesto, salarioDelPliego(lic));
  /* EL ANTICIPO NO PUBLICADO, CON LA MISMA REGLA QUE LA CASCADA (13-sep-2026).
     `calcCRPC(presupuesto, lic.anticipo_pct || 0, …)` convertía aquí la misma
     ausencia en un 0 % medido que P3 dejó de convertir el 12-sep. La regla no
     se reescribe: la pone `lib/rup.cargaK` y la llaman los dos sitios, porque
     si la cascada retira una fila que P2 deja pasar (o al revés) hay dos
     cálculos de K y ninguno sirve para verificar al otro. */
  const { crpc: crpcVal, crpc_minimo, anticipo_sin_publicar } = cargaK(lic, presupuesto);
  const tope = topeEnPesos(perfil);
  /* ¿LA LEY LA PIDE AQUÍ? (27-sep-2026, N19). La misma regla que la cascada
     (lib/rup.evaluarRup → lib/requisitos_ley): si una la aplicara y la otra no,
     la lista retiraría filas que la puerta deja pasar. `exigencia` viaja en
     TODAS las salidas para que la tarjeta, la guía y el simulador lo lean sin
     rehacer la pregunta. */
  const exigencia = requisitosQueAplican(lic).capacidad;
  const conExigencia = (r) => ({ ...r, exigencia });

  /* NO SE PIDE: interventoría, consultoría, concurso de méritos. Va PRIMERO —antes
     que «falta un dato de su empresa» o «sin cuantía»—, porque lo que no se exige
     no se puede incumplir ni hace falta calcularlo para decidir. Pasa limpio y lo
     dice con su fuente; la cifra se conserva solo como dato. Sin cifras del
     perfil en el texto: lib/publico lo sirve tal cual. */
  if (exigencia.exigida === false) {
    return conExigencia({
      pasa: true, no_exigida: true,
      crp: crpVal == null ? null : Math.round(crpVal), crpc: Math.round(crpcVal),
      dentro_de_tope: tope == null ? true : presupuesto <= tope, tope: tope == null ? null : Math.round(tope),
      depende_del_anticipo: false, anticipo_minimo_pct: null, anticipo_tope_legal_pct: null,
      advertencia: false,
      mensaje: notaConFuente(exigencia),
    });
  }

  /* K SIN DATO: el perfil no trae utilidad ni ingreso operacional (perfil
     aproximado de la puerta de entrada). No es «capacidad cero»: es que no se
     puede calcular. Se deja pasar y se dice qué falta para calcularla. */
  if (crpVal == null) {
    /* ⚠️ EL MENSAJE NOMBRA LO QUE DE VERDAD FALTA (27-ago-2026). Con la regla
       de faltantes extendida a los tres indicadores, la K también sale null con
       la utilidad YA cargada y la liquidez (o la experiencia, o el personal)
       ilegible: el mensaje fijo «falta la utilidad operacional» le pedía al
       usuario cargar lo que ya cargó y callaba lo que falta — la familia de
       `msg401`: un diagnóstico falso es peor que uno genérico. Se enumera lo
       ausente mirando el perfil (los integrantes de un plural se recorren:
       la suma tampoco se conoce si a uno le falta algo). */
    /* La lista sale de lib/capacidad.faltantesK, la MISMA que decide que la K no
       se puede calcular (25-sep-2026): con dos listas, la de aquí nombraba como
       ausente una liquidez indeterminada y callaba el total del segmento 72. */
    const FRASE_FALTANTE = {
      co: "la utilidad (o el ingreso) operacional",
      liquidez: "el índice de liquidez",
      experiencia_segmento72: "el valor total de sus contratos de construcción inscritos en el registro",
      profesionales: "el personal profesional",
    };
    const faltan = faltantesK(perfil).map((k) => FRASE_FALTANTE[k] || k);
    const lista = faltan.length ? faltan.join(", ") : "algún indicador del registro";
    return conExigencia({
      pasa: true, sin_dato: true, crp: null, crpc: Math.round(crpcVal),
      dentro_de_tope: tope == null ? true : presupuesto <= tope, tope: tope == null ? null : Math.round(tope),
      mensaje: `Su capacidad de contratación no se puede calcular todavía: falta ${lista} de su empresa. `
        + "Cárguelo en «Mi empresa» para verificar este proceso.",
    });
  }

  // Sin cuantía publicada el K no dice nada: `factorE` devuelve 120 «sin
  // presupuesto no hay ratio» y CRPC = 0 ≤ K, así que la puerta se abriría
  // sobre la nada. Se marca y se deja pasar (regla de faltantes), pero jamás
  // se presenta como capacidad verificada.
  if (presupuesto <= 0) {
    return conExigencia({
      pasa: true, sin_dato: true, crp: Math.round(crpVal), crpc: 0,
      dentro_de_tope: true,
      mensaje: `El proceso no publica cuantía: no se puede verificar si cabe en ${LO_DISPONIBLE}. Confírmelo en el pliego.`,
    });
  }

  const dentroDeK = crpc_minimo <= crpVal;
  /* CUÁNTO FALTA, NO SOLO SI FALTA (5-nov-2026, plan «Detekta a otro nivel», proceso 4.2). Con las MISMAS dos cifras que
     ya dice el mensaje (la carga y lo disponible): la diferencia. Si SECOP II no publica el anticipo, la carga se midió
     sin él, y con el máximo legal faltaría menos: se dicen las dos, porque cuál vale lo dice el pliego. Solo informa —la
     puerta la decide la comparación de arriba—, y sin credencial se tacha como el K (lib/publico): con la carga
     pública, la diferencia despeja la capacidad. */
  const faltaK = () => ({
    falta_cop: Math.max(0, Math.round(crpcVal - crpVal)),
    falta_con_anticipo_maximo_cop: anticipo_sin_publicar && crpc_minimo < crpcVal ? Math.max(0, Math.round(crpc_minimo - crpVal)) : null,
  });
  const fraseFaltaK = () => {
    const f = faltaK();
    if (!(f.falta_cop > 0)) return "";
    return `: le faltan ${cop(f.falta_cop)}${f.falta_con_anticipo_maximo_cop != null ? ` sin anticipo (con el anticipo máximo que permite la ley, ${f.falta_con_anticipo_maximo_cop > 0 ? `faltarían ${cop(f.falta_con_anticipo_maximo_cop)}` : "cabría"})` : ""}`;
  };
  /* NO CONSTA QUE LA PIDAN y no cabe (régimen especial, mínima cuantía, un tipo
     de contrato que no es obra o que no se publica): no se cierra por lo que no
     se sabe —en oportunidades el falso caro es esconder—. Pasa, en ámbar, con la
     cifra y la orden de confirmarlo en el pliego. `supera_si_la_piden` es su
     nombre propio: no es `sin_dato` (la capacidad se calculó) ni
     `depende_del_anticipo` (ni con el anticipo máximo cabe). */
  if (exigencia.exigida === null && !dentroDeK) {
    return conExigencia({
      pasa: true, supera_si_la_piden: true,
      crp: Math.round(crpVal), crpc: Math.round(crpcVal), ...faltaK(),
      dentro_de_tope: tope == null ? true : presupuesto <= tope, tope: tope == null ? null : Math.round(tope),
      depende_del_anticipo: false, anticipo_minimo_pct: null, anticipo_tope_legal_pct: null,
      advertencia: true,
      mensaje: `${exigencia.nota} La carga de este proceso (${cop(crpcVal)}) supera ${LO_DISPONIBLE} (${cop(crpVal)})${fraseFaltaK()}. ${FRASE_CONFIRME_CAPACIDAD}`,
    });
  }
  const dentroDeTope = tope == null ? true : presupuesto <= tope;
  /* PASA SOLO PORQUE NO SE SABE, Y SE DICE. No es `sin_dato` —la K se calculó y
     la cuantía está publicada; quien lee ese campo (lib/publico,
     lib/guia_proceso, la puerta de entrada) diría «falta la utilidad
     operacional» o «el proceso no publica cuantía», que aquí son falsos—: es
     una tercera cosa y lleva su propio nombre. */
  const dependeDelAnticipo = anticipo_sin_publicar && dentroDeK && crpcVal > crpVal;
  /* EL ANTICIPO QUE HARÍA CABER EL PROCESO, redondeado HACIA ARRIBA: con ese
     porcentaje o más la carga cabe de verdad, así que la frase es cierta para
     cualquier anticipo que el pliego declare por encima. Solo se muestra; lo
     que decide es la comparación de arriba, no esta cifra. */
  // − 1e-9: un cociente exacto (K/CRPC = 0,57) da 43,000000001 en coma flotante y subiría a 44 (revisión adversaria)
  const anticipoQueCabe = Math.ceil(100 * (1 - crpVal / (crpcVal || 1)) - 1e-9);
  return conExigencia({
    pasa: dentroDeK,
    crp: Math.round(crpVal),
    crpc: Math.round(crpcVal),
    dentro_de_tope: dentroDeTope,
    tope: tope == null ? null : Math.round(tope),
    depende_del_anticipo: dependeDelAnticipo,
    /* LA CIFRA, COMO CAMPO PROPIO (26-sep-2026): la tarjeta la dice en su línea
       principal —«solo le alcanza si el pliego da un anticipo del 46 % o más»—
       en vez de enterrarla en el mensaje plegado, con jerga, de «Más detalles».
       Con ella el techo legal (Ley 80 de 1993, art. 40, parágrafo: anticipo y
       pago anticipado no pasan del 50 %), para que se vea cuán cerca está. Se
       redacta sin credencial como el K (lib/publico): con la carga pública,
       este porcentaje despeja la capacidad. */
    ...(dentroDeK ? { falta_cop: null, falta_con_anticipo_maximo_cop: null } : faltaK()),
    anticipo_minimo_pct: dependeDelAnticipo ? anticipoQueCabe : null,
    anticipo_tope_legal_pct: dependeDelAnticipo ? topeAnticipoPct() : null,
    /* EL CANAL DE AVISO QUE YA EXISTE, NO UNO NUEVO: la tarjeta baja a ámbar
       con «Cumple los requisitos, con detalles por revisar» ante cualquier
       puerta con `pasa && advertencia` (public/app.js, el mismo camino de P1
       con tier débil), y el mensaje de aquí viaja en el detalle. Una fila que
       pasa solo porque no se sabe el anticipo no puede pintarse en verde. */
    advertencia: dependeDelAnticipo,
    mensaje: dependeDelAnticipo
      ? `SECOP II no publica el anticipo de este proceso. Sin anticipo, la carga de este proceso (${cop(crpcVal)}) `
        + `supera ${LO_DISPONIBLE} (${cop(crpVal)}): solo cabe si el pliego prevé un `
        + `anticipo del ${anticipoQueCabe} % o más. Confírmelo en el pliego antes de decidir.`
      : dentroDeK
        ? (dentroDeTope
          ? `Consume ${(100 * crpcVal / (crpVal || 1)).toFixed(0)} % de ${LO_DISPONIBLE} (${cop(crpcVal)} de ${cop(crpVal)}).`
          : `Cabe en ${LO_DISPONIBLE} (${cop(crpVal)}), pero supera el tope que usted mismo fijó para el tamaño de contrato (${cop(tope)}).`)
        : `La carga de este proceso (${cop(crpcVal)}) supera ${LO_DISPONIBLE} (${cop(crpVal)})${fraseFaltaK()}.`,
  });
}

/* ── P3 · caja: ¿puede financiar la obra hasta que le paguen? ────────────── */
/* LA REGLA DE FALTANTES, ESCRITA UNA SOLA VEZ. P3 tiene DOS ausencias posibles
   —la cuantía que el proceso no publica y el anticipo que el dataset no trae— y
   las dos se resuelven igual: se marca, se dice lo que no se sabe y se DEJA
   PASAR. `sin_dato_de` nombra cuál de las dos es: sin él, quien redacta el
   mensaje aguas abajo (lib/publico, lib/guia_proceso) afirmaría «el proceso no
   publica cuantía» sobre uno que sí la publica. */
function p3SinDato(cual, datos, mensaje) {
  return { pasa: true, sin_dato: true, sin_dato_de: cual, ...datos, mensaje };
}

function p3Caja(lic, perfil) {
  const cuantia = Number(lic.cuantia_cop ?? lic.precio_base) || 0;
  const patrimonio = patrimonioFinanciero(perfil);
  /* `patrimonio_conocido: false` viaja en TODA salida que pasa sin saber el patrimonio
     (revisión adversaria, 27-oct-2026): el recomendador de socios lo lee para no decir
     que una socia sin patrimonio en su registro «aporta el respaldo» (lib/socio_por_proceso). */
  const conocido = patrimonioConocido(perfil);
  const sinPatrimonio = conocido ? {} : { patrimonio: null, patrimonio_conocido: false };
  const suPatrimonioNoEsta = perfil && perfil.integrantes && perfil.integrantes.length
    ? "el patrimonio de alguno de los integrantes no está en su registro" : "su patrimonio no está en su registro";
  const anticipoPct = Math.min(Math.max(Number(lic.anticipo_pct) || 0, 0), 100);
  const anticipo = cuantia * anticipoPct / 100;
  const financiacion = Math.max(0, (cuantia - anticipo) * FRACCION_FINANCIACION);

  if (cuantia <= 0) {
    return p3SinDato("cuantia",
      { patrimonio: Math.round(patrimonio), financiacion_requerida: 0, ...sinPatrimonio },
      "El proceso no publica cuantía: no se puede estimar cuánto habría que financiar.");
  }

  /* EL ANTICIPO NO DECLARADO NO PUEDE CERRAR LA PUERTA (12-sep-2026).
     `anticipo_pct = 0` significaba a la vez «el pliego dice que no hay
     anticipo» y «SECOP II no publica el anticipo». Con el segundo, P3 exigía
     financiar el 20 % del valor ENTERO, cerraba, tumbaba `pasa_todas` y —con
     `solo_viables` encendido, que es el DEFAULT— la fila desaparecía de la
     lista CON EL AVISO DENTRO: el falso NEGATIVO, que en oportunidades es el
     caro. La advertencia NO se pierde (la cifra a financiar viaja igual y el
     mensaje la dice); lo que se deja de hacer es BLOQUEAR con ella.
     Un «no se pagará anticipo» SÍ es un dato declarado y sigue cerrando. */
  if (!anticipoDeclaradoEn(lic)) {
    /* EL HERMANO DE P2: NI CON EL ANTICIPO MÁXIMO (27-oct-2026). P2 deja pasar el
       anticipo sin publicar SOLO si con el máximo que permite la ley la carga cabe
       (`crpc_minimo`); P3 dejaba pasar siempre, y una concesión de
       $10.998.014.000.000 pasaba la caja de una microempresa. Si ni en el mejor caso
       posible alcanza, ya no es un «sin dato»: no pasa, y lo dice. Con el patrimonio
       sin dato no se juzga nada (sin dato no es cero): sigue pasando, marcado. */
    /* EN RÉGIMEN ESPECIAL EL TOPE NO ES DE LA LEY (revisión adversaria, 27-oct-2026). La
       entidad contrata con su propio manual, y el 50 % es el de la Ley 80 de 1993: no se
       cierra con él ni se cita. La fila sigue pasando en ámbar con la cifra que le haría
       falta (`regimen_propio`). Es la misma frontera de lib/requisitos_ley, que en régimen
       especial tampoco da por exigida la capacidad. */
    const regimenPropio = requisitosQueAplican(lic).modalidad === "especial";
    const tope = regimenPropio ? null : topeAnticipoPct();
    const financiacionConTope = tope == null ? null : Math.max(0, (cuantia - cuantia * tope / 100) * FRACCION_FINANCIACION);
    if (tope != null && conocido && patrimonio < financiacionConTope) {
      return {
        pasa: false,
        ni_con_anticipo_maximo: true,
        patrimonio: Math.round(patrimonio),
        financiacion_requerida: Math.round(financiacion),
        financiacion_con_anticipo_maximo: Math.round(financiacionConTope),
        anticipo_pct: anticipoPct,
        anticipo_tope_legal_pct: tope,
        // cuánto falta, con el mejor caso (el anticipo máximo): lo que ni así alcanza (proceso 4.2; se tacha sin credencial)
        falta_cop: Math.max(0, Math.round(financiacionConTope - patrimonio)),
        mensaje: `SECOP II no publica el anticipo de este proceso, y ni con el máximo que permite la ley (${tope} %) `
          + `le alcanza: tendría que financiar ≈ ${cop(financiacionConTope)} antes del primer cobro y su patrimonio es ${cop(patrimonio)}; le faltan ≈ ${cop(financiacionConTope - patrimonio)}.`,
      };
    }
    /* SOLO ALCANZA CON ANTICIPO, Y SE DICE DESDE CUÁL: los mismos nombres que P2
       (`depende_del_anticipo`, `anticipo_minimo_pct`, `anticipo_tope_legal_pct`), porque
       es el mismo hecho en la puerta de al lado. Redondeado hacia arriba, como allí: con
       ese anticipo o más la caja alcanza de verdad. Solo se muestra; lo que decide es la
       comparación. `advertencia` baja la tarjeta a ámbar por el canal que ya existe. */
    // sin el patrimonio no se sabe si depende: null, no false (sin dato no es «no»)
    const dependeDelAnticipo = conocido ? patrimonio < financiacion : null;
    const anticipoQueCabe = dependeDelAnticipo
      // − 1e-9: el mismo cuidado que P2 con un cociente exacto en coma flotante
      ? Math.ceil(100 * (1 - patrimonio / (cuantia * FRACCION_FINANCIACION)) - 1e-9) : null;
    return p3SinDato("anticipo", {
      patrimonio: Math.round(patrimonio),
      financiacion_requerida: Math.round(financiacion),
      anticipo_pct: anticipoPct,
      depende_del_anticipo: dependeDelAnticipo,
      anticipo_minimo_pct: anticipoQueCabe,
      anticipo_tope_legal_pct: dependeDelAnticipo ? tope : null,
      ...(regimenPropio && dependeDelAnticipo ? { regimen_propio: true } : {}),
      advertencia: dependeDelAnticipo === true,
      ...sinPatrimonio,
    }, `SECOP II no publica el anticipo de este proceso${regimenPropio && dependeDelAnticipo ? ", y la entidad contrata con su propio manual" : ""}. `
      + `Si no hubiera ninguno, necesitaría financiar ≈ ${cop(financiacion)} antes del primer cobro`
      + (conocido ? ` y su patrimonio es ${cop(patrimonio)}. ` : `; ${suPatrimonioNoEsta}. `)
      + (dependeDelAnticipo ? `Le alcanzaría con un anticipo del ${anticipoQueCabe} % o más. ` : "")
      + "Confirme el anticipo en el pliego antes de decidir.");
  }

  /* EL PATRIMONIO SIN DATO NO ES CERO (27-oct-2026, el hermano del tope de arriba).
     `patrimonioFinanciero` convierte la ausencia en 0 para poder sumar, y con el anticipo
     DECLARADO la caja cerraba diciendo «su patrimonio es $0» (reproducido con un perfil sin
     patrimonio y un anticipo del 30 %). Sin el dato no se juzga: pasa, marcado, y dice qué
     falta, como P2 cuando la K no se puede calcular. */
  if (!conocido) {
    return p3SinDato("patrimonio", {
      financiacion_requerida: Math.round(financiacion),
      anticipo_pct: anticipoPct,
      ...sinPatrimonio,
    }, `Necesitaría financiar ≈ ${cop(financiacion)} antes del primer cobro, y ${suPatrimonioNoEsta}: `
      + "cárguelo en «Mi empresa» para saber si le alcanza.");
  }

  const pasa = patrimonio >= financiacion;
  return {
    pasa,
    patrimonio: Math.round(patrimonio),
    financiacion_requerida: Math.round(financiacion),
    anticipo_pct: anticipoPct,
    /* cuánto falta (proceso 4.2): la diferencia de las dos cifras del mensaje; solo informa y se tacha sin credencial */
    falta_cop: pasa ? null : Math.max(0, Math.round(financiacion - patrimonio)),
    mensaje: pasa
      ? `Necesitaría financiar ≈ ${cop(financiacion)} (${(100 * FRACCION_FINANCIACION).toFixed(0)} % del valor a ejecutar) y su patrimonio es ${cop(patrimonio)}.`
      : `Necesitaría financiar ≈ ${cop(financiacion)} antes del primer cobro y su patrimonio es ${cop(patrimonio)}: le faltan ≈ ${cop(financiacion - patrimonio)}.`
        + (anticipoPct === 0 ? " El pliego declara que no habrá anticipo: la obra se financia entera hasta el primer cobro." : ""),
  };
}

/* ── P4 · competencia histórica de la entidad ────────────────────────────── */
/* NUNCA bloquea: informa. Un proceso con 20 oferentes sigue siendo viable —
   solo es menos probable, y de eso ya se encarga P(ganar) (lib/probabilidad). */
function p4Competencia(competencia) {
  const c = competencia || {};
  const nivel = c.nivel || "sin_dato";
  const promedio = c.promedio_oferentes != null ? Number(c.promedio_oferentes) : null;
  const procesos = Number(c.total_procesos) || 0;
  const conBase = procesos > 0 && nivel !== "sin_dato" && promedio != null && !isNaN(promedio);
  /* el índice NO SE PUDO LEER (23-sep-2026, lib/indice_competencia.SIN_LECTURA):
     decir «no hay histórico suficiente de esta entidad» sería la misma afirmación
     falsa que el chip de la tarjeta dejó de hacer; y el conteo es null, no 0 */
  const noLeido = !conBase && c.motivo === "no_se_leyo";

  return {
    pasa: true, // por diseño: la competencia no hace inviable un proceso
    /* SIN BASE ES «?», NO «✓» (24-sep-2026). Con `pasa: true` y sin `sin_dato`
       la tarjeta pintaba «Competencia ✓» en verde al lado de «Sin datos de
       cuántos compiten» y de «No se pudo consultar»: un visto bueno sobre un dato
       que nadie midió. `sin_dato` solo cambia el chip (gris «?»); `pasa` sigue en
       true —P4 nunca bloquea— y ningún consumidor lee `sin_dato` de P4 para
       decidir viabilidad o socio (medido con op=listar antes y después). */
    sin_dato: !conBase,
    nivel: conBase ? nivel : "sin_dato",
    promedio_oferentes: conBase ? promedio : null,
    total_procesos: noLeido ? null : procesos,
    advertencia: conBase && nivel === "alta",
    /* LA FRASE NEUTRA (24-sep-2026): «esta entidad no publica cuántos ofertaron»
       se decía también sin índice, con el índice vacío y con un nombre que no
       casa, donde nadie miró qué publica la entidad. Lo cierto en los tres
       casos, y en el de la entidad que de verdad no publica el conteo, es lo
       que le falta a Detekta. Las mismas palabras que FUENTE_P (public/app.js). */
    mensaje: noLeido
      ? "No se pudo consultar la competencia de esta entidad en esta carga: vuelva a cargar. No significa que la entidad no tenga datos."
      : !conBase
      ? "No hay datos suficientes de cuántos compiten en esta entidad."
      : nivel === "alta"
        ? `Competencia alta: promedio ${numCO(promedio, 1)} oferentes en ${procesos} proceso${procesos === 1 ? "" : "s"} del histórico.`
        : `Competencia ${nivel}: promedio ${numCO(promedio, 1)} oferentes en ${procesos} proceso${procesos === 1 ? "" : "s"} del histórico.`,
  };
}

/* ============================ evaluarPuertas ============================== */
/* `opciones`:
     rup           veredicto ya calculado por la cascada (lib/filtros lo memoiza
                   por fila: recalcularlo aquí duplicaría el trabajo caro)
     competencia   resultado de indice_competencia.competenciaDe(indice, lic)
     conocimiento  {equivalencias, vocabulario} — solo si hay que evaluar el RUP
     incluirTextoDebil  abre la ruta de texto sin pertinencia verde */
function evaluarPuertas(lic, perfilId, opciones = {}) {
  const perfil = Object.prototype.hasOwnProperty.call(PERFILES, perfilId) ? PERFILES[perfilId] : null;
  if (!perfil) {
    const cerrada = { pasa: false, mensaje: "perfil desconocido" };
    return {
      p1_rup: { ...cerrada, tier: "ninguno" },
      p2_k: { ...cerrada, crp: 0, crpc: 0 },
      p3_caja: { ...cerrada, patrimonio: 0, financiacion_requerida: 0 },
      p4_competencia: { ...cerrada, nivel: "sin_dato", promedio_oferentes: null },
      pasa_todas: false,
      no_viable_por: ["perfil desconocido"],
    };
  }

  const rup = opciones.rup
    || evaluarRup(lic, perfilId, opciones.conocimiento, { incluirTextoDebil: !!opciones.incluirTextoDebil });

  const p1_rup = p1Rup(rup);
  const p2_k = p2K(lic, perfil);
  const p3_caja = p3Caja(lic, perfil);
  const p4_competencia = p4Competencia(opciones.competencia);

  /* «Pasa todas» son las CUATRO, y P4 siempre pasa: en la práctica manda P1-P3.
     Se conserva P4 en la conjunción para que el día que se decida que la
     competencia alta sí cierre, el cambio sea de una línea y no de un rediseño. */
  const pasa_todas = p1_rup.pasa && p2_k.pasa && p3_caja.pasa && p4_competencia.pasa;

  const no_viable_por = [];
  if (!p1_rup.pasa) no_viable_por.push("RUP");
  if (!p2_k.pasa) no_viable_por.push("K");
  if (!p3_caja.pasa) no_viable_por.push("Caja");

  /* «Técnicamente viable aunque financieramente ajustado»: el objeto es suyo y
     la capacidad alcanza, pero la caja no llega. Se publica aparte de
     `pasa_todas` porque es una categoría de negocio distinta — no es un
     proceso que haya que descartar, es uno que habría que financiar (anticipo,
     línea de crédito o consorcio), y esa es una decisión, no un filtro. */
  const pasa_rup_y_k = p1_rup.pasa && p2_k.pasa;

  return { p1_rup, p2_k, p3_caja, p4_competencia, pasa_todas, pasa_rup_y_k, no_viable_por };
}

module.exports = {
  evaluarPuertas,
  FRACCION_FINANCIACION, TIERS_SOLIDOS, TIERS_CON_ADVERTENCIA, MENSAJE_CASA_SOLO_POR_SERVICIO, mensajeCasaSoloPorServicio,
  patrimonioFinanciero,
  // expuestas para pruebas de unidad
  p1Rup, p2K, p3Caja, p4Competencia,
};
