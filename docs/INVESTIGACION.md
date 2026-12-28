# Investigar, medir y calibrar lo que Detekta ofrece

> Para: sesión · Estado: referencia · Sustituido por: —

Casi toda cifra que Detekta enseña se puede comparar con lo que pasó después. Aquí está con qué se
compara, con qué reglas y qué ya se sabe, para que cada investigación empiece donde terminó la
anterior. Se usa con la habilidad `/investigar` (`.claude/skills/investigar/SKILL.md`); este documento
es el porqué.

## 1. Las piezas (`tools/investigacion/`)

| Para | Orden | Tarda |
|---|---|---|
| ver qué ofrece Detekta, qué tan bien está y qué sigue | `node tools/investigacion/tablero.js` · con un nombre, la ficha de esa herramienta y lo que ya se probó | al instante |
| saber si algo se venció o cambió por fuera (salario, umbrales, una fuente que se partió, una columna que dejó de llegar llena) | `node tools/investigacion/revision.js` | 3 s |
| bajar los datos abiertos, con su recibo | `node tools/investigacion/datos.js <carpeta> historico dias publicados evaluados` · `ofertas` solo para la referencia de precio | un minuto · entre 14 y 27 más |
| medir todo y comparar con la última vez | `node tools/investigacion/medir.js <carpeta> --guardar` | 40 s |
| probar una idea con el código real y el pasado | `bancada.js` (parte por fecha y construye los índices de la aplicación) y `metricas.js` (intervalos y decisión) | un minuto |
| renovar los dos precios y la opción de ganar en dos casos que Precios muestra en las licitaciones que SECOP II publica como «Obra Publica» (cada tres meses; `revision.js` avisa) | `node tools/investigacion/dos_precios.js <carpeta>` · con `--data` los escribe, y se niega si le faltan datos | 7 s, con `ofertas` y `historico` ya bajados (cerca de media hora) |
| saber si las pruebas notarían que una regla se daña | `node tools/investigacion/mutar.js lib/<archivo>.js` · `--cambio` para lo que se acaba de tocar, pedazo por pedazo | minutos |
| correr cada bloque de la suite suelto, o con el reloj adelantado | `node tools/investigacion/bloques.js --dias 10` | 4 minutos |
| saber si algún botón de la aplicación no responde, o verla con datos inventados | `node tools/investigacion/pantallas.js` · `--fotos <carpeta>` · `--abrir 5000` | unos 6 minutos · con `--solo "Mis procesos"`, dos |

Tres archivos guardan la memoria, y cada dato vive en uno solo: `tablero.json` (qué hay, cómo está, qué
sigue), `mediciones.jsonl` (las cifras; solo se agrega) y `bitacora.jsonl` (cada experimento con su
veredicto, **incluidos los que no sirvieron**: es lo que evita repetirlos). La suite exige que cada
operación de `api/` tenga dueño en el tablero.

## 2. Las reglas, y qué error evita cada una

1. **Primero la línea base, y con el código de la aplicación.** Si la primera corrida no repite la última
   cifra guardada, lo que hay es un cambio en los datos o en el código, y eso se aclara antes de seguir.
2. **La ficha se escribe antes de medir**: qué decisión cambia, qué cifra, qué umbral y qué la descarta.
   Fijar el criterio después de ver el dato es elegir el que confirma lo que uno quería
   (`docs/VALIDACION_MODELOS.md § «4. QUÉ SE HACE SI SALE MAL (decidido ANTES de medir)»`; el formato, en
   `docs/ORGANIZACION_AGENTES.md § «4.9 Reinvención, además de la mejora incremental»`).
3. **Se aprende con el pasado y se prueba con lo que vino después.** Partir al azar deja que el modelo vea
   procesos de la misma entidad y de la misma semana: la mejora sale grande y no existe.
4. **La variante se elige en un año y se prueba UNA vez en el siguiente.** Cada variante mirada en los datos
   de prueba es otra oportunidad de acertar por azar: se cuenta cuántas hubo y se dice.
5. **El intervalo se calcula por entidad, no por proceso** (`metricas.intervalo`): los procesos de una misma
   entidad se parecen, y contarlos como independientes hace pasar el ruido por mejora.
6. **Se mira por proceso y por oferta.** En mínima cuantía, un precio sugerido mejor dejaba 9,55 en vez de
   8,06 de cada 100 de presupuesto contando procesos, y 4,22 en vez de 3,54 contando ofertas (costo del
   80 %, bitácora `e20`): las dos son ciertas y solo la segunda es la del contratista.
7. **Una mejora que no supera el ruido no se queda**, y un empate lo gana lo más simple.
8. **La misma población antes y después, y la verdad se lee aparte.** Un filtro que quita procesos difíciles
   «mejora» cualquier cifra. Y si lo que pasó, o a quién se mide, lo dice la función que se prueba, dañarla
   también «mejora»: con el índice de baja perdiendo a propósito las bajas grandes, la distancia pasaba de 3,90 a
   1,51 puntos. Por eso `pruebas.js` lee las columnas de SECOP II por su cuenta. Y siempre se dice de cuántos: la prueba
   de licitación botaba el proceso entero por una sola oferta fuera de rango, miraba 529 de las 702 de 2026, y las que
   faltaban eran las que peor salían (bitácora `s36`).
9. **Se aprende como aprende la aplicación y se prueba en lo que le importa a quien la usa.** Detekta arma sus
   índices con todos los contratos; quien licita se presenta a obras. Se midió mal de las dos maneras:
   probando con todo, la opción de ganar anunciaba 7 puntos de menos; aprendiendo solo con obra, 3 de menos.
   Como es de verdad, anuncia unos 3 de más por oferta y casi 5 de menos por proceso (bitácora `s23`). Y a quién le sale
   la cifra también se prueba, con la regla de la aplicación: mirando solo contratos de obra, nadie vio que el precio de
   las obras les salía también a 76 licitaciones de 2026 que no lo eran (bitácora `s39`).
10. **«Bien» no es una opinión.** Cada prueba tiene su vara escrita (`acepta`, en `pruebas.js`), y
    `tablero.js --validar` no deja decir `bien` de lo que se sale de ella.
11. **Un resultado falso no se borra: lo desmiente otra línea**, con `corrige`, y la ficha avisa que el viejo ya
    no se usa. Una cifra corregida en silencio se vuelve a encontrar en un informe.
12. **Ningún NIT sale en una consulta** (`datos.sinNit` lo impide): se baja el conjunto y se filtra aquí. El
   repositorio es público: ni NIT, ni nombres de personas, ni datos de las empresas del dueño en un archivo.
13. **Una cifra que decide dinero no se cambia sin el visto bueno del dueño.** Se le lleva lo que ganaría,
    con su intervalo, en su idioma, y lo que cuesta.
14. **Se mide la frase que lee el contratista, no la cuenta que hay detrás.** El orden por competencia acierta y,
    con la misma cuenta, la tarjeta dice en licitación «Compiten unas 2» donde en el caso típico llegan 7
    (bitácora `s26` y `s28`).
15. **El dato con que se arma la muestra tiene que aparecer igual en quien ganó que en quien perdió.** Por el código
    de SECOP II se reconoce al 86 % de los ganadores y al 55 % de los perdedores: quedaban más ganadores de los que
    hubo. Por el nombre exacto, al 99 y al 94 (bitácora, de `s18` a `s22`).
16. **Encontrar algo no es encontrar lo que es.** Escogiendo siempre el primer PDF, «encuentra» la evaluación en
    todas las obras y no acierta en ninguna. Una prueba que cuenta hallazgos necesita otra que mire cuáles, con
    una muestra anotada a mano antes de ver la respuesta (`anotados.json`).
17. **Una tabla que se renueva cada tantos meses se prueba con la que habría estado puesta ese día**, con la edad que
    tendría y sin renovar si ese trimestre no había casos. Calculada al día, la referencia de licitación quedaba en 2024 a
    0,88 puntos del centro de las ofertas en el caso típico; con la tabla que de verdad se habría visto, a 1,00 (bitácora
    `s36`).

## 3. Lo que ya se investigó

- **El manual de matemáticas, la auditoría de las cuentas, las mediciones y las fuentes** están en el Drive
  del dueño, en la carpeta «Detekta · Matemáticas y ciencia de datos 2026-12». Empiece por el archivo de
  correcciones: seis experimentos sobre la opción de ganar armaron el índice solo con obra, y ahí están las
  cifras buenas (en la bitácora, de `s18` a `s24`). Se busca por el nombre de la carpeta con el
  conector de Google Drive. Aquí no va el enlace porque este repositorio es público.
- **Lo que otras sesiones ya habían medido**, con su documento. No se vuelve a empezar:
  - a qué precio ofertar (14-nov-2026): `docs/PLAN_PRECIO.md` y `tools/analisis/plan_precio/`. Lo primero
    que propone el tablero es lo que falta de la tanda 2 de ese plan: menor cuantía;
  - dónde llega poca competencia (11-nov-2026): `docs/PLAN_X20.md` y `tools/analisis/plan_x20/`;
  - si hay una fórmula para ganar (25-oct-2026): no la hay; lo que se repite es el nivel del precio, y baja
    cada año. Nunca se fusionó: está en la carpeta `docs/investigacion` de la rama
    `claude/investigacion-formula-adjudicacion` (`git fetch origin` con ese nombre y `git show FETCH_HEAD:` con
    la ruta);
  - la base nacional de ofertas desde 2020 (oct-2026): `scripts/base_obra/` y
    `docs/ADJUDICACION_FASE0_2026-10-25.md`;
  - el informe semanal del 30-sep-2026: incidencia #234 del repositorio.
- En la bitácora, los `e` son los experimentos del informe del Drive; los `p`, lo medido antes por otras
  sesiones; los `s`, lo que salió después.

## 4. Lo que hay por fuera, revisado el 26-dic-2026

Se adoptó el método y se escribió de nuevo aquí; no se copió código ni se instaló nada. Una pieza de
terceros se lee entera, se le mira la licencia y se anota en esta tabla antes de usarla.

| Fuente | Licencia | Qué se tomó, o por qué no |
|---|---|---|
| [karpathy/autoresearch](https://github.com/karpathy/autoresearch) | MIT | línea base primero, la vara no se toca mientras se experimenta, un registro con lo que se quedó y lo que se botó, y a igual resultado gana lo más simple |
| [johnha912/keeploop](https://github.com/johnha912/keeploop) | MIT | un cambio se queda solo si gana por más que el ruido medido de la propia prueba; una reserva de datos que se usa una vez |
| [ml4t/skills](https://github.com/ml4t/skills) | Apache-2.0 | hipótesis y umbral escritos antes de probar; contar todas las variantes probadas |
| [alchaincyf/darwin-skill](https://github.com/alchaincyf/darwin-skill) | MIT | un empate no se queda |
| [Muminur/autoresearch-skill](https://github.com/Muminur/autoresearch-skill-Andrej-Karpathy) | MIT | solo datos reales; la vara es de solo lectura |
| [shakeebshaan/claude-code-quant-skills](https://github.com/shakeebshaan/claude-code-quant-skills) | MIT | la lista para revisar una prueba con datos del pasado (fuga del futuro, sobrevivientes) |
| [obra/superpowers](https://github.com/obra/superpowers) | MIT | no decir «terminado» sin una comprobación recién corrida; una habilidad se prueba antes de darla por buena |
| [anthropics/skills](https://github.com/anthropics/skills) y la [documentación de habilidades](https://code.claude.com/docs/en/skills) | Apache-2.0 (muchas) | probar una habilidad con encargos reales, con y sin ella; `SKILL.md` corto |
| [stryker-mutator/stryker-js](https://github.com/stryker-mutator/stryker-js) | Apache-2.0 | la idea de `mutar.js`; no se instala porque exige `package.json` |
| [dubzzz/fast-check](https://github.com/dubzzz/fast-check) | MIT | la idea de probar con casos al azar y semilla; tampoco se instala |
| [open-contracting/cardinal-rs](https://github.com/open-contracting/cardinal-rs) | MIT | 11 señales de alerta en compras públicas: ideas para «Mercado». Pide los datos en otro formato (OCDS) |
| [Cespial/propuestas-secop](https://github.com/Cespial/propuestas-secop) | MIT | 22 habilidades para licitar en SECOP; no dice cómo saca la probabilidad de ganar ni la valida |
| [jmontesr/radiografia-secop-colombia](https://github.com/jmontesr/radiografia-secop-colombia) | datos CC BY 4.0; código sin licencia | avisó que al 36 % de los procesos de 2026 les falta el código de actividad: en obra no pasa (bitácora `s2`) |
| [pedronoriega-eng/secop2-agente-ceto](https://github.com/pedronoriega-eng/secop2-agente-ceto) | sin licencia | «no descartar en silencio», que aquí ya es regla; no se copia |
| [martinprad0/licitaciones](https://github.com/martinprad0/licitaciones) | MIT | búsqueda por texto en SECOP I y II a la vez; solo la idea |
| [ledelaespriella/analizador-pliegos-cce](https://github.com/ledelaespriella/analizador-pliegos-cce) | Business Source License 1.1 | **no se copia nada**: su licencia lo impide |
| [trailofbits/skills](https://github.com/trailofbits/skills) | CC-BY-SA-4.0 | solo ideas; la licencia obliga a compartir igual |

También se leyeron, sin nada que no estuviera ya arriba: [dnh33/autoresearch](https://github.com/dnh33/autoresearch),
[K-Dense-AI/claude-scientific-skills](https://github.com/K-Dense-AI/claude-scientific-skills),
[WenyuChiou/ai-research-skills](https://github.com/WenyuChiou/ai-research-skills) y
[dleerdefi/claude-code-construction](https://github.com/dleerdefi/claude-code-construction) (las cuatro MIT). Una habilidad de
precios de subcontratistas de claudeskills.info se descartó: sus precios no dicen país ni fecha.

Ninguno de los proyectos colombianos encontrados publica una opción de ganar o un precio comprobados contra
resultados reales. Vistos en la búsqueda y **sin abrir**: tradermonty/claude-trading-skills,
rekursiv-ai/trackinizer, dzhng/skills, DPI-Systems/licita-ia-plugin, AbrahamHernandezzzz/sicop-monitor.

## 5. Cómo crece

- **Una operación nueva en `api/`**: se le da dueño en `tablero.json` (o se anota en `internas` con el motivo).
- **Una prueba nueva**: una entrada en `pruebas.js` que llame la función real y devuelva `{ titular, cifras }`.
  Antes de creerle, dañe a propósito lo que mide y confirme que la cifra se mueve.
- **Algo que caduca en una fecha**: una fila en `VENCE`, en `revision.js`. Si el archivo ya dice de qué día es, se lee de ahí
  (como la tabla de los dos precios) y no se escribe una fecha aparte.
- **Una cifra de la pantalla que sale de una tabla** (`data/dos_precios_licitacion.json`): no se edita a mano. La hace un
  programa que lleva su propia prueba, y `pruebas.js` mide con la misma función, no con una copia.
- **Un conjunto que datos.gov.co parte por años**: una línea en `lib/conjuntos_por_anio.js`.
- **Una fuente de afuera**: una fila en la tabla de arriba, con su licencia y la fecha.
