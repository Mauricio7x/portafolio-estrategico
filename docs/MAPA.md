<!-- GENERADO por `node tests/mapa.js --escribir` · NO editar a mano: se regenera y se pierde.
     Es una FOTO para leer en GitHub; la fuente de verdad es ejecutar la herramienta. -->

```
== MAPA DE DETEKTA · generado del árbol el 2026-12-28 ==
(no editar a mano: sale de `node tests/mapa.js --escribir`. Para ir a un sitio concreto,
 `node tests/mapa.js <término>` da la ruta, la línea y el sed exacto — más barato que leer esto)

· SUPERFICIE HTTP — 47 op declaradas en los mapas de los routers:
  /api/admin?op=  rup · experiencia · cobertura · cargar-catalogo · exportar · importar · uso · respaldo · espacio · compactar · sesion · entrar · salir · crear-cuenta
  /api/perfil?op=  resumen · diagnostico · entrada · pulso · consorcio · consorcio-simular · seguimiento · cuenta · avisos · empresa-datos · no-es-obra · ofertas-propias
  /api/pliego?op=  extraer-texto · parsear · descargar · formulario1 · diff · cronograma · deducciones · dictamen · documentos · auditoria · evaluacion · observaciones
  /api/procesos?op=  sync · historico · listar · baja · entidades · portada · manifestacion · latido · salud
  (api/apu.js e api/inteligencia.js despachan por accion/vista desde su handler:
   `node tests/estado.js` los enumera midiendo)

· api/ — 6 módulos:
  admin.js                    Router del dominio ADMIN (Fase 0 · consolidación a 6 funciones)
  apu.js                      Router del dominio APU (Fase 0 · consolidación a 6 funciones)
  inteligencia.js             Router del dominio INTELIGENCIA (Fase 0 · 6 funciones)
  perfil.js                   Router del dominio PERFIL (Fase 0 · consolidación a 6 funciones)
  pliego.js                   Router del dominio PLIEGO (Fase 0 · consolidación a 6 funciones)
  procesos.js                 Router del dominio PROCESOS (Fase 0 · consolidación a 6 funciones)

· lib/ — 126 módulos:
  accesibilidad.js            Accesibilidad operativa de la zona de la obra
  adendas.js                  Vigía de adendas · lo que el DATASET dice que cambió (Fase 5)
  almacen.js                  Esquema de claves Redis + compresión de chunks
  apu_catalogo.js             Tipologías de obra e ítems del catálogo APU
  apu_descargar.js            Traer el PDF de un pliego para que pdf.js pueda leerlo
  apu_extraer.js              Del texto de un pliego a la lista de ítems y cantidades
  apu_mapeo.js                De la descripción del pliego al ítem del catálogo APU
  apu_ocr.js                  OCR de páginas escaneadas vía OCR.space (respaldo, no vía principal)
  apu_pliego.js               Extraer ítem + unidad + cantidad de la tabla de un pliego
  auditoria_lectura.js        ¿LO QUE DETEKTA DICE HABER LEÍDO SE PUEDE LEER DE VERDAD? (20-oct-2026)
  auth.js                     Un solo guardián para los endpoints protegidos
  autollamada.js              El servidor llamándose a sí mismo: que la llamada salga y que se sepa cómo le fue (18-oct-2026)
  aviso_salud.js              El correo cuando la salud se pone en rojo, y cuando vuelve (30-sep-2026)
  baja_maxima.js              hasta dónde puede bajar el dueño en CADA proceso (A4)
  capacidad.js                K de contratación (capacidad residual) — FÓRMULA ÚNICA
  capital_trabajo.js          EL CAPITAL DE TRABAJO QUE EXIGE EL PLIEGO (27-sep-2026, N31)
  causa_descarga.js           LA CAUSA REAL DE UN FALLO DE LECTURA (19-oct-2026) — capa PURA, sin red ni Redis.
  causales_rechazo.js         Las causales de rechazo de ESE pliego, y cuáles revisa la aplicación antes de radicar
  censo_ingesta.js            Por qué NO entró un proceso al corpus
  cobertura_rup.js            ¿Qué códigos UNSPSC le FALTAN al RUP?
  codigos_experiencia.js      Los CÓDIGOS con que el pliego pide la experiencia
  columnas_historicas.js      ¿Qué columnas trae DE VERDAD el corpus histórico?
  compactar.js                La base de datos deja de llenarse (30-sep-2026)
  competencia_detalle.js      Los procesos que SOSTIENEN el badge de competencia
  competencia_por_tamano.js   ¿Cuántas ofertas llegan a los procesos de este tamaño en esta entidad?
  config_rup.js               Validación del RUP que sube el dueño (archivo JSON)
  conjuntos_por_anio.js       En qué conjunto de datos abiertos quedó cada año
  consorcio.js                Consorcio a la medida (Fase 10 · Detekta v4)
  contexto_vercel.js          El contexto de la petición de Vercel, o null (9-nov-2026)
  contratos_en_ejecucion.js   Los contratos que un perfil tiene en obra, también los de sus consorcios
  convocatoria_limitada.js    ¿La convocatoria quedó limitada a Mipyme, a qué territorio, y hay sorteo?
  copia_datos.js              Copia de los datos que introduce el usuario (6-sep-2026, M-INF-15)
  correo.js                   Transporte de correo por REST — sin SDK, sin dependencias
  costos.js                   el motor de costo real vive en public/costos.js (UMD) y aquí
  cronograma.js               Cronograma del proceso con avisos T-7 / T-3 / T-1 (Fase 5)
  cronograma_excel.js         EL CRONOGRAMA EN HOJA DE CÁLCULO, LEÍDO CON PUERTA (3-nov-2026)
  cuentas.js                  La infraestructura de las cuentas de usuario (la parte PURA)
  cuerpo.js                   Leer el cuerpo JSON de una petición, una sola vez
  datos_publicos_empresa.js   Los datos de los formatos que ya son públicos, por NIT (6-nov-2026)
  deducciones.js              Qué le van a descontar de cada pago, leído del PLIEGO
  dictamen.js                 Dictamen del pliego (proyecto «Don Héctor», 2-sep-2026) — PURO
  dictamen_reglas.js          EL DICTAMEN POR REGLAS, SIN MODELO (proyecto «Don Héctor», 3-sep-2026)
  diferida.js                 Usar una función de otro módulo sin cargarlo hasta que haga falta, y sin buscarlo dos veces
  diff.js                     Vigía de adendas · texto del pliego (Fase 5 del plan v3)
  documentos_proceso.js       LOS DOCUMENTOS DE UN PROCESO, LEÍDOS SOLOS (3-sep-2026)
  docx.js                     El texto de un documento de Word (.docx), sin dependencias
  dos_precios_licitacion.js   En licitación de obra, dos precios de referencia según cuántas ofertas lleguen
  ejecucion.js                Cómo EJECUTA sus contratos de obra una entidad (jbjy-vk9h)
  entregables.js              LO QUE EL PLIEGO PIDE ENTREGAR CON LA OFERTA, CON SU PÁGINA (3-nov-2026)
  entregar.js                 «LO QUE TIENE QUE ENTREGAR»: UNA SOLA LISTA POR PROCESO, ARMADA EN EL SERVIDOR (3-nov-2026)
  equivalencias.js            Qué clases UNSPSC son AFINES en el mercado real
  error_interno.js            La respuesta JSON de un fallo que nadie capturó (6-sep-2026)
  espacio.js                  Qué ocupa la base de datos, medido desde la aplicación (30-sep-2026)
  estadistica.js              La ÚNICA mediana de la aplicación
  evaluacion.js               La CAPTURA de las evaluaciones de una entidad (Nivel 3, 26-oct-2026). PURO: sin red ni Redis.
  experiencia.js              La experiencia REALMENTE ejecutada como vocabulario
  filtros.js                  Filtros canónicos: estado, modalidad, objeto y PERTINENCIA
  filtros_lista.js            Aplicación en el SERVIDOR de los siete filtros del
  formato_entidad.js          LLENAR EL FORMATO QUE PUBLICÓ LA ENTIDAD (27-sep-2026)
  formulario1.js              Guardián del Formulario 1 (Fase 4 del plan v3)
  formulario_excel.js         EL FORMULARIO 1 DE UN .xlsx, LEÍDO SOLO Y CON PUERTA (19-oct-2026)
  formulario_oferta.js        SU OFERTA ESCRITA EN EL FORMULARIO DE EXCEL QUE PUBLICÓ LA ENTIDAD (PLAN_X20, pieza 6.7, 12-nov-
  foto_indice.js              Los índices enteros, servidos desde el almacén de archivos
  frecuencia_precio.js        Cuántas ofertas ganaron a cada precio, dicho junto al precio
  ganancia.js                 ¿CUÁNTA PLATA DEJA ESTE CONTRATO?
  garantia_seriedad.js        EL PORCENTAJE DE LA GARANTÍA DE SERIEDAD QUE FIJA EL PLIEGO (28-sep-2026)
  glosario.js                 la marca y el glosario viven en public/glosario.js (UMD) y
  grupo_ofertas.js            ¿Dónde habría quedado su precio frente a TODAS las ofertas de los procesos anteriores de la enti
  guia_proceso.js             LA GUÍA «DON HÉCTOR» DE UN PROCESO GUARDADO (sep 2026)
  habiles.js                  Días hábiles y festivos de Colombia (Fase 9 · Detekta v4)
  huella_fila.js              La huella por proceso: el delta no reescribe lo que no cambió (28-sep-2026)
  indice_baja.js              ¿Cuánto descuentan los ganadores frente al presupuesto?
  indice_competencia.js       ¿En qué entidades se presenta menos gente?
  invitados.js                ¿Cuántos proveedores fueron invitados a ofertar? (menor cuantía)
  latido.js                   El reloj que termina solas las cargas cortadas (27-sep-2026)
  lenguaje_pantalla.js        las cercas de lenguaje y el número es-CO, en una sola copia
  manifestacion.js            La MANIFESTACIÓN DE INTERÉS de la selección abreviada de
  medidor_redis.js            Cuánto ancho de banda de Upstash gasta cada operación
  metodos_ponderacion.js      Los 4 métodos de ponderación económica del documento tipo
  modo.js                     EL INTERRUPTOR, y vive en un solo sitio
  negocio.js                  Reglas de negocio: enriquecer(licitacion)
  objetos.js                  El almacén de archivos (compatible con S3), sin dependencias
  observaciones.js            Las observaciones al pliego, redactadas (5-nov-2026)
  ofertas.js                  CON CUÁNTO OFERTARON TODOS (27-sep-2026, R-11)
  ofertas_propias.js          SUS OFERTAS EN SECOP II Y CÓMO LE FUE (PLAN_X20, tanda 13, pieza 6.8, 12-nov-2026)
  paa.js                      Plan Anual de Adquisiciones (dataset Socrata `9sue-ezhx`)
  paa_acierto.js              ¿Cuánto de lo que el PAA anuncia acaba saliendo?
  paginas.js                  la PÁGINA viaja con el texto del pliego (ago 2026)
  parametros.js               Parámetros normativos del costo real, VERSIONADOS (Fase 1)
  participacion.js            Lo que el pliego dice del REPARTO de un consorcio
  perfil_dinamico.js          Perfiles creados por onboarding (RUP subido en PDF)
  perfil_manual.js            Perfil APROXIMADO desde tres datos (Fase 2)
  perfil_resolver.js          el perfil que pide una petición, resuelto en UN solo sitio
  perfiles.js                 FUENTE ÚNICA DE VERDAD del perfil del dueño y de sus socias
  portada.js                  El pulso del mercado y la manifestación de interés (Fase 9 · Detekta v4)
  presupuesto.js              El reloj de una tanda REANUDABLE (7-sep-2026)
  presupuesto_pliego.js       El presupuesto que DICE el pliego (17-oct-2026, Fase 2)
  probabilidad.js             P(ganar) estimada con lo que YA hay en Redis
  probabilidad_desglose.js    POR QUÉ ese 23 %, paso por paso
  proponentes.js              Quiénes se PRESENTAN a los procesos de una entidad
  proyeccion.js               De fila cruda de Socrata a registro guardable
  publico.js                  lib/publico · Qué puede ver un cliente SIN credencial
  puertas.js                  Las cuatro puertas de viabilidad de un proceso
  puntaje_pliego.js           Los puntos fuera del precio, uno por uno: cuáles da el pliego y cuáles puede acreditar usted
  rastreo.js                  «¿Por qué no está este proceso?»
  recalculo_informe.js        ¿CALCULÓ BIEN LA ENTIDAD EL PUNTAJE DE PRECIO? (PLAN_X20, tanda 14, pieza 6.6, 12-nov-2026)
  redis.js                    Cliente mínimo de Upstash Redis vía API REST — sin SDK ni deps
  reparto.js                  ¿Con qué porcentaje se queda el dueño en ESTE consorcio?
  requisitos_ley.js           Qué requisito pide la LEY según el tipo de contrato y la modalidad
  respaldo.js                 La copia nocturna, fuera de Upstash (27-sep-2026)
  rup.js                      Validación RUP por perfil → rup_valido(licitacion, perfil)
  rup_pdf.js                  Extraer un perfil de RUP del TEXTO de un certificado en PDF
  rutina.js                   despertar una rutina de Claude Code por HTTP (26-sep-2026)
  salario_minimo.js           El salario mínimo de cada año, con su decreto, y cuál le toca a cada proceso
  secop1.js                   Los procesos de obra que SECOP I tiene convocados (5-nov-2026)
  seguimiento.js              MIS PROCESOS: guardar, seguir y estudiar a la competencia (ago 2026)
  semantica.js                Clasificación semántica del objeto contractual
  sesion.js                   La sesión del DUEÑO: una cuenta, una cookie, un límite de intentos
  socio.js                    Verifique a su socio antes de firmar (due diligence de 20 minutos)
  socio_por_proceso.js        ¿Con cuál de mis socios conviene ESTE proceso?
  socrata.js                  Acceso al dataset p6dx-8zbt de SECOP II (API Socrata / SoQL)
  tabla_experiencia.js        LA TABLA DE EXPERIENCIA QUE PUBLICA EL PLIEGO TIPO (27-sep-2026)
  telegram.js                 El aviso al teléfono por Telegram — sin SDK, sin dependencias
  texto_unspsc.js             El OBJETO como co-señal cuando el código no alcanza
  unspsc.js                   Whitelists de los RUP + MATCHING JERÁRQUICO por niveles
  uso.js                      MEDIR EL USO, SIN ANALÍTICA DE TERCEROS (27-sep-2026)

· lib/apu/ — 23 módulos:
  biblioteca.js               Los APU que el usuario ya aceptó vuelven solos (10-nov-2026)
  calculo.js                  Del costo directo al precio de oferta
  catalogo.js                 Catálogo de precios APU en Redis
  epc_items.js                LOS APU DE EPC COMO ÍTEMS COSTEABLES (ago 2026)
  ffie_items.js               EL PRECIO TOPE DE EDIFICACIÓN DEL FFIE (ago 2026)
  fuentes.js                  De dónde sale cada precio, con su URL y su vigencia
  iccu_items.js               LA LISTA DE PRECIOS DEL ICCU (Cundinamarca, ago 2026)
  idu_items.js                LOS PRECIOS DE REFERENCIA DEL IDU COMO ÍTEMS COSTEABLES (ago 2026)
  importar.js                 Filas de un Excel importado → ítems del catálogo de PRECIOS
  inferencia.js               Del objeto del proceso a los ítems de obra
  invias.js                   Referencia oficial INVIAS por insumo, por provincia
  invias_items.js             LOS APU DE REFERENCIA DEL INVIAS COMO ÍTEMS COSTEABLES (ago 2026)
  modelo_abierto.js           El APU de un ítem NUEVO con un modelo abierto, sin Claude (10-nov-2026)
  normativa.js                Qué hay DETRÁS de los factores que multiplican el APU
  optimizador.js              ¿A QUÉ PRECIO HAY QUE OFERTAR?
  piso_techo.js               (sin cabecera)
  precios.js                  La cascada de fuentes de precio
  precios_ia.js               Los APU generados por una SESIÓN de Claude Code (4-sep-2026)
  referencia_entidades.js     Lo que presupuestaron las entidades por ítem, en los procesos guardados (1-nov-2026)
  rentabilidad.js             Precio competitivo, flujo de caja, VEG y payback
  retail.js                   Techo de tienda y de lista de fabricante, por insumo
  tipologias.js               Las 22 tipologías de obra y el mapa departamento→región
  validaciones.js             Las cinco puertas de control del presupuesto

· lib/handlers/admin/ — 11 módulos:
  cargar_catalogo.js          Puebla Redis con el catálogo de precios APU
  cobertura.js                Qué códigos UNSPSC le faltan al RUP
  compactar.js                /api/admin?op=compactar · QUE LA BASE DE DATOS NO SE VUELVA A LLENAR (30-sep-2026)
  espacio.js                  /api/admin?op=espacio · QUÉ OCUPA LA BASE DE DATOS (30-sep-2026)
  experiencia.js              Los contratos que el dueño YA ejecutó
  exportar.js                 (sin cabecera)
  importar.js                 (sin cabecera)
  respaldo.js                 (sin cabecera)
  rup.js                      Cargar, consultar y eliminar el RUP del dueño (archivo JSON)
  sesion.js                   (sin cabecera)
  uso.js                      /api/admin?op=uso · CUÁNTO SE USA DETEKTA, POR PERFIL (27-sep-2026)

· lib/handlers/apu/ — 2 módulos:
  accion.js                   Qué acción pide una llamada a /api/apu (9-nov-2026)
  editor.js                   (sin cabecera)

· lib/handlers/inteligencia/ — 1 módulos:
  detalle.js                  Consultas de SOLO LECTURA sobre el mercado

· lib/handlers/perfil/ — 11 módulos:
  avisos.js                   /api/perfil?op=avisos (6-sep-2026, M-COMP-03)
  consorcio.js                /api/perfil?op=consorcio | op=consorcio-simular (Fase 10)
  cuenta.js                   (sin cabecera)
  diagnostico.js              ¿En qué paso de la cascada se pierden los procesos?
  empresa_datos.js            (sin cabecera)
  entrada.js                  /api/perfil?op=diagnostico (POST) · PUERTA DE ENTRADA DE 60 SEGUNDOS (Fase 2)
  no_es_obra.js               (sin cabecera)
  ofertas_propias.js          (sin cabecera)
  pulso.js                    GET /api/perfil?op=pulso&perfil=… (ago 2026)
  resumen.js                  El dashboard: ¿qué SON los procesos que hoy se ven?
  seguimiento.js              /api/perfil?op=seguimiento (ago 2026)

· lib/handlers/pliego/ — 9 módulos:
  auditoria.js                /api/pliego?op=auditoria · ¿LO QUE DETEKTA DICE HABER LEÍDO SE PUEDE LEER DE VERDAD? (20-oct-202
  cronograma.js               /api/pliego?op=cronograma (Fase 5)
  deducciones.js              /api/pliego?op=deducciones · Qué le van a descontar, leído del pliego
  dictamen.js                 /api/pliego?op=dictamen (proyecto «Don Héctor», 2-sep-2026)
  diff.js                     /api/pliego?op=diff (Fase 5 · vigía del TEXTO del pliego)
  documentos.js               /api/pliego?op=documentos (3-sep-2026)
  evaluacion.js               /api/pliego?op=evaluacion (Nivel 3, 26-oct-2026)
  formulario1.js              POST /api/pliego?op=formulario1 (Fase 4)
  observaciones.js            /api/pliego?op=observaciones (5-nov-2026)

· lib/handlers/procesos/ — 9 módulos:
  baja.js                     El índice de baja de mercado, completo o por entidad
  entidades.js                GET /api/procesos?op=entidades&q=alcald
  historico.js                Backfill del corpus histórico + índice de competencia
  latido.js                   (sin cabecera)
  listar.js                   Consulta de oportunidades viables desde la caché Redis
  manifestacion.js            GET /api/procesos?op=manifestacion&estado=abierto|proximo
  portada.js                  GET /api/procesos?op=portada
  salud.js                    ¿La sincronización está viva? (GET /api/procesos?op=salud · público, solo lee)
  sync.js                     Sincronización SECOP II → Upstash Redis (full + delta, reanudable)

· FRONTEND public/ — 21 módulos:
  app.js                      Frontend unificado (una página, tres pestañas)
  apu_libro.js                El presupuesto calculado → libro Excel con formato Nogal
  calendario.js               EL CALENDARIO DE CIERRES (encargo del ingeniero, 31-ago-2026)
  casillero.js                EL CASILLERO DE MIS PROCESOS (encargo del dueño, 7-sep-2026)
  costos.js                   Motor de costo de mano de obra y costos indirectos (Fase 1)
  empresa_libro.js            Los datos de su empresa → libro Excel para copiarlos
  expediente.js               EL EXPEDIENTE DE UN PROCESO (encargo del dueño, 7-sep-2026)
  filtros.js                  Vocabulario y estado de los SIETE filtros (Fase 8 · Detekta v4)
  frases.js                   LAS FRASES DE LA PORTADA (ago 2026)
  ganancia.js                 LA CUENTA DE «CUÁNTA PLATA DEJA ESTE CONTRATO»
  glosario.js                 Marca y glosario (Fase 7 · Detekta v4)
  justificacion.js            Justificación del valor de la oferta — documento exportable (Fase 3, ago 2026).
  lista_libro.js              La lista filtrada de licitaciones → libro Excel
  onboarding.js               Onboarding — subir el RUP en PDF y salir con un perfil andando
  pliego.js                   APU — lectura del formulario de cantidades de un pliego
  portada.js                  La portada: el pulso del mercado (Fase 9 · Detekta v4)
  pulso.js                    EL PULSO PERSONALIZADO del tablero (ago 2026)
  pdf.min.js                  (sin cabecera)
  pdf.worker.min.js           (sin cabecera)
  xlsx.js                     Escritor .xlsx (OOXML) propio, sin dependencias
  xlsx_lectura.js             Lector .xlsx / .csv propio, sin dependencias

· MEMORIA · docs/MEMORIA.md — 498 secciones (65 con marcador de superación; el índice entero, derivado: docs/MEMORIA_INDICE.md). Las 10 más nuevas:
  L 22588  Sus ofertas sin NIT ni código, por el nombre exacto de su consorcio; la causa de sus derrot…
  L 22609  El plan de precio: dónde se puede decir un precio casi exacto y dónde no, el número de invi…
  L 22641  El número de invitados en Precios, el índice de archivos entero y tres arreglos de la audit…
  L 22673  Lo que no se buscó ni se midió no se presenta como resultado (27-dic-2026)
  L 22687  La más baja, «Sus ofertas» y la línea «Comprobado» (28-dic-2026)
  L 22702  El salario mínimo tiene año: una sola tabla y, a cada proceso, el que le toca (27-dic-2026)
  L 22717  SECOP II reparte los archivos por año en varios conjuntos, y la aplicación solo miraba el ú…
  L 22736  Un laboratorio para investigar sin empezar de cero, y la habilidad `/investigar` (27-dic-20…
  L 22761  Chrome del dueño, el conector de Vercel y el lector que SECOP II deja sin documentos (28-di…
  L 22773  En licitación, dos precios según cuántas ofertas lleguen, y no uno (28-dic-2026)

· DOCUMENTOS docs/ — 80 (y 3 en docs/archivo/, superados: `--archivo` los lista):
  ACCESIBILIDAD.md                        Accesibilidad de la zona · metodología (ago 2026)
  ADJUDICACION_FASE0_2026-10-25.md        Probabilidad de adjudicación · Fase 0: qué datos abiertos hay para saber quién gana 
  ADJUDICACION_NIVEL3_DISENO_2026-10-26.md  Probabilidad de adjudicación · Nivel 3: capturar quién quedó hábil para poder calcul
  APU_BANCO_PRUEBA.md                     Banco de prueba · el APU parecido, medido sin Claude
  APU_DIAGNOSTICO.md                      Diagnóstico del módulo APU frente a la especificación «APU profesional»
  APU_FUENTES.md                          Fuentes de precio del APU · qué se intentó, qué respondió y qué falta
  APU_INFORME_COMPLETO.md                 APU automatizado y rentabilidad real de contratos de obra pública en Colombia
  APU_Y_RENTABILIDAD.md                   APU y rentabilidad — investigación de fuentes de precios
  ARQUITECTURA_MULTITENANT.md             Anexo C · Arquitectura multi-inquilino, escalabilidad y datos
  ATRACTIVIDAD.md                         Atractividad de una licitación — análisis iterativo y diseño
  AUDITORIA_INTEGRAL.md                   Auditoría integral · Detekta
  AUDITORIA_MODULO_APU.md                 Consultoría y auditoría del módulo APU (24-ago-2026)
  BANCO_PRECIOS_2026-08-26.md             Banco de Precios Verificable · censo y contraste del informe del 26-ago-2026
  CALIBRACION_APU.md                      Calibración del catálogo APU con el Presupuesto Nogal 4 (ago 2026)
  CHECKLIST_PRODUCCION.md                 Anexo F · Lista de verificación previa a producción
  COMPLEMENTO_ANALISTA_LICITACIONES.md    Complemento crítico al Manual del Analista de Licitaciones
  CONFIGURACION_TOKENS.md                 Tokens y variables de entorno · guía desde cero
  CONSULTORIA_2026-09-04_RESUMEN.md       Consultoría integral sobre Detekta · resumen para el dueño (antes → mejora)
  CONTRATACION_ESTATAL_FUENTES.md         Contratación estatal de obra en Colombia · índice de fuentes
  CONTRATACION_ESTATAL.md                 Contratación estatal de obra en Colombia · base de conocimiento
  datos.md                                Inventario de fuentes de datos y auditorías de la Fase 0
  DICTAMEN_DESDE_CLAUDE_CODE.md           Dictamen del pliego con la suscripción de Claude Code (sin clave de API) · 3-sep-202
  DIFERENCIAS_APU.md                      Diferencias declaradas · APU generado vs archivos de referencia (ago 2026)
  DON_HECTOR_DICTAMEN_DEL_PLIEGO.md       Don Héctor · el dictamen del pliego (investigación y diseño · 2-sep-2026)
  EMPEZAR_AQUI.md                         EMPEZAR AQUÍ · Guía de cero para convertir Detekta en un negocio
  ESTRUCTURA_ORGANIZACIONAL.md            Detekta como empresa: la estructura que su funcionamiento exige
  GUIA_ANALISTA_LICITACIONES.md           Manual del Analista de Licitaciones
  GUIA_MODELOS_Y_ESFUERZO.md              Guía: qué modelo y qué esfuerzo usar en cada pregunta
  INFRAESTRUCTURA_2026-09-27.md           Infraestructura de Detekta · lo que hay, lo que se propone y cuánto tarda llegar (27
  insumos_2026_pendiente/LEEME.md         Insumos de precios 2026 · las FUENTES de los bancos del módulo APU
  INSUMOS_2026.md                         Insumos de precios 2026 · censo, contraste y qué hacer con ellos
  INVESTIGACION_COMPETENCIA_APU.md        Investigación de competencia del módulo APU · cómo operan, de dónde sacan los datos 
  INVESTIGACION_DISENO_WEB.md             Investigación · Cómo están hechas las mejores páginas web del mundo (4-sep-2026)
  INVESTIGACION_LICITANTE.md              Investigación · Qué mira primero quien licita obra, y las cinco cosas falsas que la 
  INVESTIGACION_MERCADO_LICITADOR.md      Investigación de mercado · Qué necesita de verdad quien licita obra en Colombia, y l
  INVESTIGACION_PLATAFORMAS_LICITACIONES.md  Investigación · Las cinco mejores plataformas de licitación pública del mundo
  INVESTIGACION.md                        Investigar, medir y calibrar lo que Detekta ofrece
  LEGAL_COLOMBIA.md                       Anexo A · Frente jurídico y regulatorio (Colombia)
  marca.md                                Marca · Detekta (Fase 7 del plan maestro v4 · ago 2026)
  metodologia.md                          Metodología de cálculo del costo real (Fase 1 · Detekta v3)
  ORGANIZACION_AGENTES.md                 Detekta como organización de agentes: cómo funciona, cómo mejora y cómo se construye
  PERFILES.md                             El perfil del dueño y sus socias — resumen técnico
  PLAN_DE_ACCION.md                       PLAN DE ACCIÓN · Detekta, de herramienta interna a producto por suscripción
  PLAN_PRECIO.md                          PLAN PRECIO · A qué precio ofertar, por modalidad (14-nov-2026)
  PLAN_REFORMA_DATOS.md                   PLAN · Reforma de los datos que Detekta enseña (13-sep-2026)
  PLAN_SAAS.md                            PLAN SaaS · De herramienta interna a producto por suscripción
  PLAN_X20.md                             PLAN X20 · Adjudicar más contratos con Detekta (11-nov-2026)
  PRECIO_Y_UNIT_ECONOMICS.md              Anexo B · Modelo de negocio, precio y economía unitaria
  PRECIOS_DESDE_CLAUDE_CODE.md            Precios · cómo funciona «Buscar» y quién lo atiende
  PROBABILIDAD_MEJORADA.md                Probabilidad de ganar — auditoría de la fórmula vigente y propuesta de mejora
  PROMPT_CONSULTORIA_SAAS.md              PROMPT MAESTRO · CONSEJO CONSULTOR DE DETEKTA
  PROMPT_INICIAL.md                       PROMPT INICIAL DE DETEKTA · protocolo vivo
  PROPONENTE_PLURAL.md                    Proponente plural: la norma vigente, 241 pliegos reales y las cifras de los RUP
  RAMAS_RETIRADAS.md                      Ramas superadas al unificar en `main` (21-ago-2026)
  reforma_datos/A1-inventario-tarjeta.md  A1 · Inventario de la tarjeta de una licitación (13-sep-2026)
  reforma_datos/A2-perfil-competidor.md   A2 · Perfil del competidor («dónde más gana, cuántas veces, por cuánto»)
  reforma_datos/A3-recomendador-socio.md  A3 · Recomendador de socio: «¿conviene con Génesis, con PRODIAC LTDA o solo?» en CAD
  reforma_datos/A4-datos-no-explotados.md  A4 · Datos disponibles y no explotados — censo (13-sep-2026)
  reforma_datos/A5-necesidades-ingeniero.md  A5 · Las necesidades del ingeniero civil que licita (experimentado y sin experiencia
  reforma_datos/A6-restricciones-y-plan-v4.md  A6 · Restricciones del árbol y cola de trabajo viva
  reforma_datos/D-73-a-79-verificacion.md  Verificación adversaria de D-73 … D-79 (14-sep-2026)
  reforma_datos/D-dueno.md                D · Lente «dueño» · La tarjeta que ayuda a adjudicar más, y con quién ir (13-sep-202
  reforma_datos/D-experimentado.md        D · La tarjeta reformada, vista por un ingeniero civil con quince años licitando obr
  reforma_datos/D-sin_experiencia.md      D · Reforma de los datos de la tarjeta · lente «sin experiencia» (13-sep-2026)
  reforma_datos/D-sintesis.md             D · Síntesis de la reforma de la tarjeta · una sola lista sin duplicados (13-sep-202
  reforma_datos/V-D01-D04-verificacion.md  Verificación adversaria · D-01, D-02, D-03, D-04 (tanda 1) · 13-sep-2026
  reforma_datos/V-D01-D08-verificacion.md  Verificación adversaria · D-01 a D-08 (13/14-sep-2026)
  reforma_datos/V-D05-D08.md              Verificación adversaria · D-05, D-06, D-07, D-08 (13-sep-2026)
  reforma_datos/V-D09-D16.md              Verificación adversaria · D-09 … D-16 (14-sep-2026)
  reforma_datos/V-D17-D24-verificacion.md  Verificación adversaria · D-17 a D-24 (13/14-sep-2026)
  reforma_datos/V-D25-D32-verificacion.md  V · Verificación adversaria de D-25 … D-32 (13/14-sep-2026)
  reforma_datos/V-D33-D40-verificacion.md  Verificación adversaria · D-33 … D-40 (14-sep-2026)
  reforma_datos/V-D41-D48-verificacion.md  Verificación adversaria · D-41 … D-48 (13-sep-2026)
  reforma_datos/V-D49-D56-verificacion.md  Verificación adversaria · D-49 … D-56 · 14-sep-2026
  reforma_datos/V-D57-D64-verificacion.md  Verificación adversaria de D-57 … D-64 (13/14-sep-2026)
  reforma_datos/V-D65-D72-verificacion.md  Verificación adversaria · D-65 a D-72 (13/14-sep-2026)
  RIESGOS.md                              Anexo G · Registro de riesgos
  RUTINAS.md                              Rutinas programadas · qué pueden hacer, qué no, y cómo se crea una que funcione
  SEGURIDAD_Y_CUENTAS.md                  Anexo D · Identidad, autorización, seguridad y cobro
  VALIDACION_MODELOS.md                   Anexo E · Ciencia de datos: calibración, validación y vigilancia
```
