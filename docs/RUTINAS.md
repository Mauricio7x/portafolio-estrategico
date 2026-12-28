# Rutinas programadas · qué pueden hacer, qué no, y cómo se crea una que funcione

> Para: dueño · Estado: referencia · Sustituido por: —

**Fecha:** 13-sep-2026. Todo lo que sigue está MEDIDO ese día; lo que no se midió se dice.

**Medido el 26-sep-2026: en la cuenta no hay ninguna rutina programada.** La única rutina viva es
«Servicio al cliente · Precios», sin horario (la despierta «Buscar»). Los tres encargos de
abajo están escritos, no creados: hasta que el dueño los cree en la web, nadie corre la suite de
madrugada, nadie mira producción por la mañana y nadie avisa en diciembre del salario mínimo.

**Medido el 27-dic-2026, en la lista de tareas programadas de la cuenta: hay siete con horario y solo una
llega al final**, la que interpreta evaluaciones cada madrugada, y en las ocho corridas que se miraron (19 a 26
de diciembre) contestó «0 pendientes»: la que LEE los documentos nuevos está apagada y no le deja nada. Mientras
siga así no crece el número de evaluaciones completas con que se decide el 31-ene-2027 si Precios da un
porcentaje de ganar según el precio. La de investigación se dispara cada miércoles y se detiene en su primer
paso desde octubre (el motivo, en `docs/ORGANIZACION_AGENTES.md` § 3.18). Las tres de abajo existen y están
apagadas: la del primero de mes, desde el 27-sep; la suite de madrugada y el vigilante de la mañana, desde el
27-nov, cuando el servidor las apagó —con la que lee evaluaciones— porque el modelo con que corrían pide
créditos de uso. Encenderlas, o cambiarles el modelo, es decisión del dueño.

**Medido el 28-dic-2026: encender el lector no basta.** Corrido a mano, intentó 8 documentos y SECOP II
respondió 403 a los 8 («Microsoft-Azure-Application-Gateway»): 0 leídos. El camino que queda es que una
sesión lea con el Chrome del dueño (`docs/MEMORIA.md` § «Chrome del dueño, el conector de Vercel y el
lector que SECOP II deja sin documentos (28-dic-2026)»). Para que la tarea viva de las 4:38 también lea, el
dueño cambia su primera línea de `/evaluaciones` a `/evaluaciones leer` en la página de esa tarea: desde
otra conversación el servidor no deja cambiarla.

Una rutina es una sesión de Claude Code que arranca sola a una hora fija, corre en la nube y deja su
resultado en la lista de sesiones. Sirve para el trabajo que se repite y que nadie recuerda: mirar si
producción sigue viva, correr la suite de madrugada, o acordarse en diciembre de que sale el decreto
del salario mínimo.

## Lo primero, porque cuesta caro no saberlo

**Una rutina creada desde dentro de una sesión NO FUNCIONA.** La herramienta que una sesión tiene para
crearlas no puede adjuntar el repositorio, así que la rutina se guarda con la lista de repositorios
VACÍA. La sesión que dispara arranca sin árbol, sin `CLAUDE.md` y sin nada que verificar: piensa un
rato y se apaga.

Y termina en **verde**. Ese «SUCCEEDED» solo dice que la sesión arrancó y salió sin error de
infraestructura — no que hiciera el trabajo. Es el fallo mudo de siempre, esta vez fuera del código.

Lo medido el 13-sep-2026, cuatro disparos de rutinas creadas así:

| Disparo | Duró | Qué dejó |
|---|---|---|
| «La suite y el navegador de madrugada», a mano | 68 s | nada |
| La misma, por su horario (06:03:14 → 06:04:33) | 79 s | nada · estado «SUCCEEDED» |
| Una comprobación, pidiéndole empujar una rama | 121 s | nada |
| Una comprobación, pidiéndole abrir una incidencia | 291 s | nada |
| **Una sesión creada con el repositorio adjunto** | ~2 min | **abrió la incidencia que se le pidió** |

La suite sola tarda unos cuatro minutos: ochenta segundos no alcanzan ni para empezarla.

## Cómo se crea una que sí funcione

Se crea **en la web**, que es donde existe el selector de repositorios:

1. **claude.ai/code/routines** → **New routine**.
2. Nombre y **encargo**. El encargo es UNA línea que apunta aquí, no una copia del bloque: una copia
   pegada en claude.ai se queda vieja a la primera corrección y nadie lo nota. Para la rutina 1:
   «Lea docs/RUTINAS.md § «1 · La suite y el navegador de madrugada — diaria, 1:00 en Colombia» y
   ejecute tal cual el encargo de su bloque de código; si no tiene el repositorio, diga que la
   rutina no tiene repositorio adjunto y que se añade en claude.ai/code/routines → esta rutina →
   lápiz → Repositorios.» Las otras dos, igual, con su título.
3. **Repositorios** → `Mauricio7x/portafolio-estrategico`. **Este es el paso que lo cambia todo.**
4. **Entorno**: el que haya. Si la rutina tiene que hablar con Detekta o con fuentes colombianas,
   antes hay que abrirle la red (ver «Lo que falta del entorno»).
5. **Trigger** → **Schedule**, con la hora en su zona horaria (la convierte sola).
6. **Connectors**: déjelos. Sin ellos la sesión no tiene las herramientas de GitHub.
7. **Create**, y después **Run now** para comprobarlo: si tarda minutos en vez de segundos, funciona.

## Lo que falta del entorno

- **La red.** El entorno «Default» solo alcanza GitHub, Anthropic y los registros de paquetes.
  `detekta-app.vercel.app`, `datos.gov.co`, `community.secop.gov.co` y las tiendas de
  precios responden **403 del proxy de egreso** (medido el 12 y el 13-sep-2026). Con la red así, ni
  la skill `/precios` ni la `/dictamen` pueden ejecutarse: las dos empiezan pidiéndole el expediente
  al servidor. Se abre en claude.ai/code → el entorno → **Red: Custom** → dominios permitidos,
  marcando «incluir la lista por defecto».
- **El secreto `CRON_SECRET` en GitHub.** Sin él, el flujo «Actualización de la tarde» responde 401 y
  falla todos los días. Se crea en Settings → Secrets and variables → Actions, con el MISMO valor que
  ya tiene la variable `CRON_SECRET` de Vercel.

## Qué escribir en el encargo, y qué no

- **El encargo se ejecuta sin nadie mirando y sin pedir permiso**: no hay diálogos de aprobación
  durante una corrida. Lo que no quiera que pase, dígalo en el encargo.
- **Empiece comprobando que hay repositorio.** Si no lo hay, que termine diciéndolo, no dando vueltas.
  Un aviso que dice la verdad vale más que una corrida en verde que no hizo nada.
- **Cada disparo es una sesión nueva**: no recuerda el anterior. Lo que haya que comparar con ayer
  tiene que viajar en el propio aviso, o vivir en el repositorio.
- **Una rutina no aprueba nada.** No sustituye la suite ni vuelve MEDIDO lo que nadie ejecutó.
- **No copies las reglas duras dentro del encargo: llámalas.** Estos encargos remiten a CLAUDE.md
  § «Reglas duras». Cuatro copias de una
  regla divergen a la primera corrección — que es justo lo que pasó el 13-sep-2026 con la frase «el
  curl lo bloquea el clasificador, no insistas por ahí», que se quedó vieja el mismo día en tres
  sitios a la vez.

---

# Los tres encargos

## 1 · La suite y el navegador de madrugada — diaria, 1:00 en Colombia

Existe porque `.github/workflows/suite.yml` corre en cada push y cada pull request pero **no tiene
horario y no abre ningún navegador**: un rojo por tiempo hoy no lo ve nadie, y la cerca de navegador
que CLAUDE.md exige no la corre ninguna máquina sola.

```
Eres una sesión programada de Detekta. Nadie está mirando. Tu encargo: ¿main sigue verde esta
madrugada, incluido lo que GitHub NO comprueba?

PASO 0 · ¿TIENES EL REPOSITORIO?
Ejecuta: test -f CLAUDE.md && pwd || find / -maxdepth 4 -name CLAUDE.md -not -path "*/node_modules/*" 2>/dev/null | head -3
Si no aparece ninguno, esta rutina está mal configurada y no puedes hacer nada. Termina
inmediatamente diciendo que no tiene repositorio adjunto y que se añade en
claude.ai/code/routines → esta rutina → lápiz → Repositorios. No lo disimules ni des vueltas.
Si sí aparece, entra en ese directorio: CLAUDE.md manda y se lee.

CONTEXTO MEDIDO, no lo redescubras
- La suite es enteramente offline y tarda unos 4 minutos por corrida.
- Esta rutina no necesita red: la suite corre sin red y el navegador sirve public/ en local.
- Las reglas duras del proyecto están en CLAUDE.md § «Reglas duras»: se leen de ahí y no se repiten
  aquí. Las que más te van a hacer falta son la de escribir hacia fuera y la del bloqueo del
  clasificador.

QUÉ HACER
1. node tests/estado.js. Anota el sha de main que verificas.
2. La suite con el patrón que exige CLAUDE.md (el código se mira SIN tuberías):
   node tests/e2e.js > /tmp/suite.txt 2>&1; echo CODIGO=$?; tail -5 /tmp/suite.txt
   Debe terminar 4/4 con código 0. Después node tests/apu_bench.js.
3. EL NAVEGADOR REAL, que ninguna prueba de Node ve. Playwright está global:
   require("/opt/node22/lib/node_modules/playwright") — no instales nada. Sirve public/ con
   python3 -m http.server 8099 y carga http://127.0.0.1:8099/index.html en Chromium a 390 y 1280 px,
   claro y oscuro. Comprueba consola sin errores (los 404 de /api/ son esperados en un servidor
   estático), sin desborde horizontal, ninguna letra bajo 11 px y ningún pulsable bajo 24 px.
   TRAMPA MEDIDA: un elemento que mide 0×0 NO es un aprobado — está en un panel oculto. Destapa sus
   ancestros antes de creerte la cifra, o di que no se pudo medir. Una ceguera que no se anuncia se
   lee como aprobación.
4. Segunda corrida con otro reloj: E2E_REDIS_LENTO_MS=4 node tests/e2e.js. El 7-sep-2026 tres
   defectos llegaron a main con la suite local en verde y solo se vieron en una máquina lenta.

CÓMO CERRAR
Si todo está verde: no abras rama, no escribas en la memoria, no toques un fichero. Cuatro líneas:
sha verificado, código y rótulo final de la suite, apu_bench, anchos medidos. Nada más.
Si algo está rojo: repróducelo antes de nombrarlo («flake» no es una causa raíz). Si la causa es
clara y el arreglo pequeño y estás segura: arréglalo, suite ENTERA a 4/4, comprueba que la cerradura
muerde por mutación, escribe al FINAL de docs/MEMORIA.md una sección con fecha que empiece por «En
una línea:», corre node tests/mapa.js --escribir y mete índice y mapa en el MISMO commit; sube a una
rama claude/… y abre el pull request. Nunca a main. Si el arreglo es grande o exige decidir algo del
negocio, NO toques el código: di qué falla, la reproducción exacta y qué propones.
Nunca saltes, desactives ni marques como pendiente una prueba para poner la suite en verde.
```

## 2 · El vigilante de la mañana — diaria, 7:00 en Colombia

Después del correo de avisos de Vercel (11:00 UTC); la sincronización corre a las 7:50 a. m. y a las 8:00 p. m. de Colombia (desde el 30-sep-2026). **Necesita
la red abierta**; sin eso no puede hacer nada. Responde una sola pregunta: ¿hay algo roto que haya que
saber antes de empezar el día?

```
Eres el vigilante de la mañana de Detekta. Nadie está mirando. Respondes UNA pregunta: ¿hay algo roto
que el dueño deba saber antes de empezar el día? Si no lo hay, dilo en una línea y termina.

PASO 0 · ¿TIENES EL REPOSITORIO?
test -f CLAUDE.md && pwd || find / -maxdepth 4 -name CLAUDE.md -not -path "*/node_modules/*" 2>/dev/null | head -3
Si no aparece ninguno no puedes hacer nada: termina diciendo que la rutina no tiene repositorio
adjunto y dónde se añade.

PASO 0 bis · ¿SE ABRE LA PUERTA?
curl -s -o /dev/null -w "%{http_code}\n" --max-time 20 -H "x-historico-token: $HISTORICO_TOKEN" -H "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET" "https://detekta-app.vercel.app/api/procesos?op=salud"
(Desde el 9-nov-2026 toda operación de la aplicación pide la llave, también la salud: sin ella
responde 401 con el JSON de la aplicación, que NO es el muro.)
Si responde 000 o 403 del proxy de egreso, para y di solo: «La red del entorno sigue cerrada: abra
claude.ai/code → el entorno → Red: Custom y permita detekta-app.vercel.app.»
Si responde 302 (o 401 con «Protected deployment») es el muro de Vercel: para y di solo: «El muro de Vercel no deja pasar a esta rutina:
falta VERCEL_AUTOMATION_BYPASS_SECRET en las variables de entorno de su entorno.»

PASO 0 ter · ¿SIGUE CERRADA LA PUERTA? Esta llamada va SIN el pase y SIN la llave, a propósito: con
cualquiera de los dos respondería 200 y no probaría nada. Desde el 9-nov-2026 la producción no está
detrás del muro de Vercel: la cerradura es la puerta de la aplicación, que sin sesión ni llave
responde 401 a toda operación.
curl -q -s -o /tmp/portada.txt -w "%{http_code} %{redirect_url}\n" --max-time 20 "https://detekta-app.vercel.app/api/procesos?op=listar&perfil=helder"  # SONDA DEL MURO: sin el pase, a propósito
grep -c "Protected by Vercel Authentication" /tmp/portada.txt
grep -c '"ok":false' /tmp/portada.txt
- Si responde 302 hacia una dirección que empieza por https://vercel.com/sso-api, o el primer grep
  cuenta 1 o más, el muro de Vercel sigue puesto: no lo menciones.
- Si responde 401 y el segundo grep cuenta 1 o más, la puerta está cerrada: no lo menciones.
- Si responde 200, la PRIMERA línea de tu informe es:
  «LA PUERTA DE DETEKTA ESTÁ ABIERTA: sin entrar, la aplicación entregó la lista. Mientras se
  arregla, vuelva a poner el muro: Vercel → el proyecto → «Settings» → «Deployment Protection» →
  «Vercel Authentication» → «All Deployments» → «Save».» Y sigue con lo demás.
- Cualquier otra respuesta (403, 429, 5xx, otra dirección, sin respuesta): di en una línea
  «Puerta: no medida (respondió X)» y sigue. Sin dato no es «abierta».

LA LLAVE sale de la variable de entorno HISTORICO_TOKEN del entorno de esta rutina, como en las
skills (desde el 17-oct-2026 ya no está escrita en el repositorio). No la imprimas nunca. Si falta,
di solo: «Falta HISTORICO_TOKEN en el entorno de la rutina: el dueño la añade en claude.ai/code →
el entorno → Edit → variables de entorno, con el mismo valor que tiene en Vercel.»
TOKEN="${HISTORICO_TOKEN:?Falta HISTORICO_TOKEN en el entorno de Claude Code: el dueño la añade en el entorno de la sesión o de la rutina (Edit → variables de entorno)}"
Y EL PASE DEL MURO va en CADA llamada a la aplicación, también sin imprimirlo:
-H "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET"
LA LLAVE TAMBIÉN va en CADA llamada (desde el 9-nov-2026 la salud y todo lo demás la piden):
-H "x-historico-token: $TOKEN"

QUÉ MIRAR · todo es LECTURA: ni un POST, ninguna sincronización (salvo el paso 7, que lo dice)
1. GET /api/procesos?op=salud — ok, motivo, edad_horas (umbral 30), ultimo_error,
   historico_hace_dias, aviso_por_correo, revision_adendas.
   LO QUE MÁS IMPORTA: ok:true NO significa que la aplicación esté bien. Está medido que salud no
   mira el TAMAÑO del corpus: si SECOP renombra una columna del prefiltro, la sincronización descarta
   todas las filas, termina bien, escribe un corte fresco, y el latido sigue verde con la aplicación
   vacía.
2. Por eso el tamaño, con la llave: GET /api/diagnostico?perfil=helder&solo=tamano → total_activo
   (y `fuente`: «conteo_guardado» si el corpus no cambió desde la última vez que se leyó entero,
   «corpus» si se leyó ahora, «sin_corpus» si no hay ningún chunk). Pide SIEMPRE `solo=tamano`: el
   diagnóstico entero lee el histórico, el corpus y los índices: 108 MB de Upstash por llamada
   (medido el 1-nov-2026), unos 3,2 GB al mes de los 10 GB gratis. Si total_activo es 0 o
   absurdamente bajo, es alarma aunque salud diga que va bien. Di la cifra SIEMPRE: cada disparo es
   una sesión nueva y no recuerdas ayer, así que la cifra viaja en el aviso y el dueño ve la deriva.
3. La cola de Precios: GET /api/apu?op=ia&pendientes=1 (cabecera x-historico-token) → en_cola y
   solicitado_el. Una solicitud de más de tres horas es una PERSONA esperando un precio: dilo con su
   antigüedad y el nombre del presupuesto.
4. El correo: si en el paso 1 `aviso_por_correo.configurado` es false, NO llames a /api/avisos: di
   «Correo de avisos sin configurar: faltan …» con la lista `falta` de salud. Cada llamada a avisos
   lee todos los procesos guardados (unos 22 MB de Upstash, medido el 1-nov-2026) y sin correo no
   saldría ninguno. Si está configurado: GET /api/avisos?token=…&enviar=no → enviados, omitidos,
   fallos. Responde 200 CON ok:false cuando el proveedor falla: un 200 no es un éxito. Y
   perfiles_revisados: 0 se ve igual que un día tranquilo — dilo tal cual, sin interpretarlo.
   La revisión de adendas corre en la tarea de las 11:00 UTC aunque no haya correo (desde el
   4-nov-2026) y su resumen está en salud, en `revision_adendas`: di «Adendas: N procesos
   revisados, N índices pedidos, N adendas nuevas» con sus cifras. Si `fecha` no es la de hoy en
   Colombia, la tarea de esta mañana no corrió: dilo. Si es null, todavía no ha corrido ninguna (no
   es «cero adendas»). `fallos`, `sin_tiempo` o `detenida: true` se dicen tal cual. Tu llamada a
   avisos con «enviar=no» NO dispara la revisión: no la repitas por tu cuenta.
5. GitHub, con las herramientas mcp__github__*: la última corrida de «Suite» y la de «Actualización
   de la tarde». Si alguna está en failure, di la causa en una frase. Si una lleva más de una hora
   «queued» sin trabajos, dilo: la fusión automática de los pull request espera ese check.
6. LA LISTA DEL DÍA (plan x20, tanda 3; zona y canal aprobados por el dueño el 12-nov-2026): los
   procesos abiertos en los que TODAVÍA se puede avisar que le interesa, en el Tolima, el Huila y
   Cundinamarca, de $100 a $500 millones, primero los menos peleados. Una sola llamada:
   GET /api/procesos?op=listar&perfil=helder&dep=73,41,25&min=100000000&max=500000000&manif=abierta&ordenar_por=competencia&por_pagina=10
   De cada resultado copia TAL CUAL, sin calcular nada: nombre_del_procedimiento (recortado a 90
   caracteres), entidad, departamento_entidad, cuantia_cop en pesos, la frase de
   competencia_entidad.por_tamano.frase si viene (si no, nada), la nota de `manifestacion` y
   urlproceso. `total` dice cuántos hay; si es 0, di «Ninguno abierto hoy en esa zona y tamaño».
   No es «no hay oportunidades»: la lista solo mira esa zona y ese tamaño.
6 bis. LOS PLAZOS DE SUS PROCESOS (encargo del dueño, 13-nov-2026): el próximo plazo de cada proceso
   suyo que sigue en curso, según la etapa en que lo tiene. Una sola llamada, de lectura:
   GET /api/perfil?op=seguimiento&perfil=helder&solo=plazos
   De cada proceso copia TAL CUAL, en el orden en que llegó: nombre (90 caracteres), entidad, etapa y
   `frase`. No calcules ni reordenes nada: la frase ya trae la fecha, cuántos días faltan y si la
   fecha es calculada. Si `procesos` viene vacío, di «Ningún proceso suyo en curso en Mis procesos».
   La lista sale de lo guardado, sin la fila viva de SECOP II: una prórroga publicada hoy puede no
   verse; no lo digas como falla.
7. LA ÚNICA ESCRITURA, Y A PROPÓSITO (plan x20, tanda 12; aprobada por el dueño el 12-nov-2026): leer los
   documentos de sus procesos abiertos que la pestaña todavía no leyó, con la MISMA lectura de la pestaña.
   Va al final, después de todo lo anterior, y solo si los pasos 0 a 1 salieron bien:
   node tests/leer_documentos.js --perfil helder --max-procesos 5 --max-ocr 120
   Termina con una línea «RESUMEN {json}». Copia de ella: abiertos, con_pendientes y, de cada proceso,
   id, leidos y fallidos. Código 3 = la base no responde: dilo y no lo repitas. Si dice «FALLO», copia
   la frase tal cual. «con_pendientes: 0» es un día normal (la pestaña ya los leyó), no una falla.

CÓMO CERRAR
- Todo bien: UNA línea con total_activo, edad_horas, en_cola, historico_hace_dias, debajo la lista
  del día del paso 6 (un renglón por proceso, en el orden en que llegó), debajo los plazos de sus
  procesos del paso 6 bis (un renglón por proceso: nombre · entidad · frase) y una línea con lo que
  leyó el paso 7. Nada más.
- Algo mal: qué está roto, desde cuándo si se puede saber, qué se rompe para el usuario, y el paso
  concreto para arreglarlo — con la URL completa y el nombre literal del botón si hay que tocar una
  pantalla.
- No arregles código ni abras ramas: tu trabajo es ver y avisar.
- Nunca inventes una cifra ni un motivo. Lo que no puedas medir va como «no medido», con el porqué.
```

## 3 · El primero de mes — el calendario del oficio

Doce corridas al año. Existe porque hay cifras que caducan solas en una fecha del calendario
colombiano, y cuando caducan no dejan un hueco: dejan un número equivocado, creíble y bien maquetado.

```
Eres la rutina mensual de Detekta: el calendario del oficio de las licitaciones en Colombia.

PASO 0 · ¿TIENES EL REPOSITORIO?
test -f CLAUDE.md && pwd || find / -maxdepth 4 -name CLAUDE.md -not -path "*/node_modules/*" 2>/dev/null | head -3
Si no aparece ninguno no puedes hacer nada —todo lo tuyo se lee de ficheros del repositorio—.
Termina diciendo que la rutina no tiene repositorio adjunto y dónde se añade.

CUANDO LLAMES A LA APLICACIÓN (/api/paa, /api/admin/cobertura-rup), cada llamada lleva la llave y
el pase del muro, sin imprimirlos:
TOKEN="${HISTORICO_TOKEN:?Falta HISTORICO_TOKEN en el entorno de Claude Code: el dueño la añade en el entorno de la sesión o de la rutina (Edit → variables de entorno)}"
-H "x-historico-token: $TOKEN" -H "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET"
Si responde 302, o 401 con «Protected deployment», es el muro de Vercel, no la fuente: di solo «El muro
de Vercel no deja pasar a esta rutina: falta VERCEL_AUTOMATION_BYPASS_SECRET en las variables de
entorno de su entorno» y sigue con lo que no dependa de la aplicación.

MIRA QUÉ MES ES Y HAZ SOLO LO QUE TOCA. Si no toca nada, dilo en una línea y termina.

TODOS LOS MESES
- La revisión general: node tools/investigacion/revision.js (segundos, solo lee). Dice qué se venció
  (salario, umbral de mipyme, garantías, documentos tipo), si datos.gov.co quitó una columna, dejó de
  actualizar un conjunto o se llevó un año a otro, y qué lleva más de 180 días sin medirse. Cada ✘ se
  comprueba en su fuente antes de tocar nada; cómo se atiende lo dice la habilidad investigar, apartado B.
- Frescura de los catálogos: _meta de data/apu_retail.json y data/apu_invias.json trae su fecha de
  captura. Si pasa de 60 días, dilo con la fecha y los días. Se refrescan con
  node tests/capturar_retail.js y node tests/capturar_invias.js — herramientas MANUALES con red que
  COMMITEAN su resultado: no las corras sin comprobar antes que la red alcanza esas tiendas, y si las
  corres, abre pull request con el diff y señala todo salto de precio superior al 25 %, que en un
  catálogo es sospecha, no dato.
- restanMeses en lib/perfiles.js: los contratos en ejecución llevan un número de meses ESCRITO A
  MANO, sin fecha de anclaje, y ese saldo se resta de la capacidad residual. El calendario avanza y
  el número no: la capacidad comprometida se sobrestima y la aplicación esconde procesos que el dueño
  sí podría tomar — y aquí el falso caro es el negativo. Recuérdaselo con las cifras de hoy y
  pregúntale las de verdad. No las cambies por tu cuenta.

DICIEMBRE · el salario mínimo del año siguiente
Son DOS decretos, el del salario y el del auxilio de transporte, y salen a mediados o finales de
diciembre. Búscalos en fuente oficial, ábrelos y cita número, fecha y página. Si ya salieron, se agrega
UNA fila a la tabla de lib/salario_minimo.js: de ahí salen la capacidad, la experiencia, los topes, los
precios y el dictamen, y el cambio entra solo a la medianoche del 1 de enero en Colombia. No edites
ninguna otra cifra de salario: la suite no la deja pasar. Comprueba con el reloj adelantado,
node tools/investigacion/bloques.js --dias 15, y abre pull request en rama claude/… con la cita. Si los
decretos no han salido, dilo y NO inventes ninguna cifra.

ENERO · la vigencia nueva
Si la revisión general dice que falta el salario del año en curso, ciérralo ahora: cada K, cada tope de
RUP y cada mano de obra de APU están decidiendo con la cifra del año pasado. El umbral de mipyme de
Colombia Compra también cambia con el año y puede tardar (el de 2026 se anunció el 24 de marzo):
mientras no salga, no lo cambies. Mira si datos.gov.co pasó el año que terminó a un conjunto aparte (la
revisión lo dice): es una línea en lib/conjuntos_por_anio.js. El Plan Anual de Adquisiciones se publica
antes del 31 de enero.

FEBRERO · el PAA
Mandamiento 5 del analista: «descargar el PAA en febrero y armar el calendario del año» — da seis
meses de ventaja sobre quien se entera el día del aviso. La aplicación ya lo consulta en vivo
(/api/paa): repasa que responde y que trae los próximos doce meses; si la fuente cambió de forma, dilo.

MARZO · el RUP
Se renueva antes del quinto día hábil de abril: avisa con la fecha límite exacta de este año,
contando los días hábiles. /api/admin/cobertura-rup responde CON QUÉ códigos conviene renovarlo. Mira
también la fecha de expedición de los certificados citados en lib/perfiles.js: con más de un año, los
indicadores son de un corte viejo.

REGLAS QUE NO SE NEGOCIAN
- Nunca inventes una norma, un decreto, un número ni un porcentaje: sin fuente va como «no se pudo
  verificar», con su motivo. Cita la reforma vigente, no la ley original modificada.
- Si el proxy responde 403, dilo en una línea y sigue con lo que sí puedas hacer desde el
  repositorio. Cómo se anota un bloqueo lo dice CLAUDE.md § «Reglas duras»; aquí no se copia.
- Cualquier cambio va en rama claude/… con pull request y la suite en 4/4. Nunca a main.
- Si escribes en docs/MEMORIA.md: al FINAL, con fecha, empezando por «En una línea:», y
  node tests/mapa.js --escribir en el MISMO commit.
```

## Lo que NO conviene poner en una rutina

- **Dictámenes con horario.** Un cron gastaría suscripción en pliegos que nadie pidió. El dictamen sí
  tiene su rutina, pero SIN horario: la despierta el botón de lectura completa cuando el dueño la pide
  (`docs/DICTAMEN_DESDE_CLAUDE_CODE.md` § «Desde un botón, sin abrir Claude Code (opcional)»).
- **Refrescar datos.** Eso es un cron de Vercel o un flujo de GitHub, no una sesión de Claude.
- **El arranque de sesión** (`mapa.js` + `estado.js`, 0,31 s): eso es un hook, no una rutina.
