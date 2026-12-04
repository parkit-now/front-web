/**
 * Paleta categórica de los gráficos de estadísticas.
 *
 * Gemela de la que usa `front-desktop` en
 * `src/features/reports/StatisticsPanel.tsx`: los mismos colores en el mismo
 * orden, para que el dueño vea la misma torta en el escritorio y en la web.
 * Si cambia una, cambia la otra.
 *
 * Es una paleta categórica y no una escala del color de marca porque cada
 * porción es una cosa distinta —un medio de pago, una categoría de vehículo—
 * y no un valor mayor o menor de lo mismo. Con una sola tonalidad, dos medios
 * contiguos se distinguen sólo por opacidad y hay que ir a la leyenda para
 * saber cuál es cuál.
 */
export const CHART_PALETTE = [
  '#1557bf', // azul
  '#13a78a', // verde
  '#e99a22', // ámbar
  '#d95d6c', // rojo
  '#6b71c9', // violeta
  '#688a9c', // azul grisáceo
  '#a47db1', // lila
] as const;

/**
 * Color de una porción por su posición, cicleando si hay más porciones que
 * colores. El gris de «sin dato» no sale de acá: lo resuelve cada gráfico con
 * su token neutro, para que se lea como ausencia de dato y no como una
 * categoría más.
 */
export function paletteColor(index: number): string {
  return CHART_PALETTE[index % CHART_PALETTE.length];
}
