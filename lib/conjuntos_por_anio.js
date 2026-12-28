/* lib/conjuntos_por_anio.js · En qué conjunto de datos abiertos quedó cada año
   ─────────────────────────────────────────────────────────────────────────────
   EL CONJUNTO «VIVO» NO LOS TRAE TODOS (27-dic-2026). SECOP II publica el índice de archivos
   en uno que siempre se llama igual por dentro (`dmgg-8hin`) y, cada tanto, le saca los años
   viejos a otro sin avisar: los de 2025 se fueron a `h4m3-b4e2`, creado el 19-oct-2026. Desde
   entonces la aplicación contestaba «La entidad no publicó informe de evaluación, resolución
   de adjudicación ni acta» de 184 de 240 obras adjudicadas en 2025 (muestra, 77 %) que sí
   tienen al menos uno de los tres.

   El vivo trae lo de DESPUÉS del último año de la tabla. Cuando saquen 2026, falta aquí su
   línea: `node tools/investigacion/revision.js` compara esta tabla con el catálogo oficial y
   lo dice con el código del conjunto nuevo. */
"use strict";

const ARCHIVOS = Object.freeze({
  vivo: "dmgg-8hin",
  por_anio: Object.freeze({ 2022: "kgcd-kt7i", 2023: "3skv-9na7", 2024: "nbae-kzan", 2025: "h4m3-b4e2" }),
});

/* Las ofertas, igual. De estas la aplicación solo le pregunta al vivo. «Sus ofertas» lo dice en la
   pantalla (lib/ofertas_propias); la comparación con los procesos anteriores de la entidad
   (lib/grupo_ofertas) y la ficha de un proceso guardado (lib/handlers/perfil/seguimiento) no lo
   dicen: cuentan bien lo que miran, pero miran menos. Traer las de antes mueve una cifra con que
   se fija el precio: está en los pendientes de la memoria y espera al dueño. */
const OFERTAS = Object.freeze({
  vivo: "wi7w-2nvm",
  por_anio: Object.freeze({ 2022: "bpan-xvj3", 2023: "b28v-edj8", 2024: "b28v-edj8" }),
});
const vivoDesde = (conjunto) => Math.max(...Object.keys(conjunto.por_anio).map(Number)) + 1;

/* Los conjuntos donde pueden estar los archivos de un proceso, del más viejo al más nuevo: los de
   cada año desde que se publicó y SIEMPRE el vivo (un acta o una liquidación se sube años después).
   Se cuenta desde 120 días antes de su fecha más vieja: la fila describe solo la fase vigente, y el
   borrador y los estudios previos se subieron antes. Sin una fecha legible se pregunta a todos:
   preguntar de más cuesta menos de un segundo; de menos, dice que la entidad no publicó. */
const MARGEN_MS = 120 * 86400e3;
function conjuntosDeArchivos(fechas) {
  const ms = (fechas || []).map((f) => (f ? Date.parse(`${String(f).slice(0, 10)}T12:00:00Z`) : NaN)).filter(Number.isFinite);
  const desde = ms.length ? new Date(Math.min(...ms) - MARGEN_MS).getUTCFullYear() : 0;
  return [...Object.keys(ARCHIVOS.por_anio).map(Number).filter((a) => a >= desde).map((a) => ARCHIVOS.por_anio[a]), ARCHIVOS.vivo];
}

module.exports = { ARCHIVOS, OFERTAS, vivoDesde, conjuntosDeArchivos };
