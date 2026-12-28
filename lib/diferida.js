/* lib/diferida.js · Usar una función de otro módulo sin cargarlo hasta que haga falta, y sin buscarlo dos veces
   ─────────────────────────────────────────────────────────────────────────────
   Un `require` escrito dentro de una función evita cerrar un ciclo en la carga. Pero si ese
   módulo entró antes por otro camino, Node no lo recuerda: lo resuelve otra vez en CADA
   llamada, y como el repositorio no tiene package.json sube carpeta por carpeta a buscar uno
   en el disco. Medido el 28-dic-2026: 9.560 búsquedas al abrir una lista de 1.500 procesos
   como la abre producción, y más de una décima parte del tiempo de la suite. Cuáles recuerda
   depende de quién cargó primero; por eso la suite cuenta los pedidos («ninguna fila de la
   lista vuelve a pedir un módulo») y no las búsquedas.

     const modalidadDe = diferida(() => require("./filtros_lista.js").modalidadDe);

   Para lo que corre POR FILA. En lo que corre una vez por consulta, el `require` de siempre
   está bien. El `require` va escrito entero en quien lo usa: Vercel empaca los archivos
   leyendo esas cadenas. */
"use strict";

function diferida(cargar) {
  let f = null;
  return (...args) => {
    if (!f) f = cargar();     // a mitad de un ciclo puede venir sin definir: solo se recuerda lo que ya existe
    return f(...args);
  };
}

module.exports = { diferida };
