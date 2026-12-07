import type { AuditLossKind, AuditRow } from './auditUtils';

/**
 * Las métricas de arriba de Auditoría, y el filtro que abren al tocarlas.
 *
 * POR QUÉ ESTE ARCHIVO EXISTE
 *
 * Antes el número de cada card se calculaba con lógica suelta adentro de un
 * `useMemo` de `AuditoriaPage.tsx`. Ahora esas cards además FILTRAN la tabla,
 * y eso hace que haya dos maneras de equivocarse: que el número diga 12 y
 * aparezcan 3 filas, o al revés.
 *
 * La única forma de que no pase es que el número y el filtro salgan de la
 * MISMA función. `metricMatches` decide si una fila entra; `computeRiskMetrics`
 * suma usando exactamente ese predicado. Si alguien cambia la regla, las dos
 * cosas se mueven juntas o no se mueve ninguna.
 *
 * Vive aparte y sin JSX porque en este repo los tests corren sin DOM: si la
 * lógica estuviera en el componente, no se podría testear.
 */

/** Qué card o barra está seleccionada. `null` = sin filtro, se ve todo. */
export type AuditMetricKey =
  /** Card: toda la plata que se puede haber perdido, sumando cada causa. */
  | 'possibleLoss'
  /** Card y barra: correcciones de horario o tarifa que bajan lo que se debía cobrar. */
  | 'suggestedReductionRisk'
  /** Barra: cobros por debajo del sugerido al dar la salida. */
  | 'underchargedLoss'
  /** Barra: correcciones que bajaron lo cobrado. */
  | 'chargeReductionLoss'
  /** Barra: estadías borradas que tenían plata cobrada. */
  | 'deletedWithChargeLoss'
  /**
   * Card: vive en la otra pestaña (patentes descartadas con buena lectura).
   * Es SÓLO un contador: no suma plata. En la playa piloto muchos autos salen
   * a la calle a darse vuelta y el operador los descarta con razón; ponerles
   * un monto inflaría la pérdida con algo que no lo es.
   */
  | 'suspiciousDismissals';

/**
 * Las que filtran la tabla de Eventos. `suspiciousDismissals` queda afuera a
 * propósito: sus datos están en la pestaña de Patentes, no en esta tabla.
 */
export type AuditEventMetricKey = Exclude<
  AuditMetricKey,
  'suspiciousDismissals'
>;

export function isEventMetric(key: AuditMetricKey): key is AuditEventMetricKey {
  return key !== 'suspiciousDismissals';
}

function lossOf(row: AuditRow, kind: AuditLossKind): number {
  return row.loss?.kind === kind ? row.loss.amount : 0;
}

/** Lo que se dejó de cobrar en esta fila por cobrar menos que el sugerido. */
export function underchargedAmount(row: AuditRow): number {
  return lossOf(row, 'undercharged');
}

/** Lo que se dejó de cobrar en esta fila por una corrección a la baja. */
export function chargeReductionAmount(row: AuditRow): number {
  return lossOf(row, 'chargeReduction');
}

/**
 * Lo que dejó de deberse en esta fila por mover horarios o cambiar la tarifa.
 *
 * Antes se mostraba aparte y no sumaba a la pérdida. Ahora suma: si no, mover
 * el ingreso más tarde en un auto que sigue adentro —donde todavía no hay
 * cobro que comparar— no aparecía en ningún lado. Con la estadía abierta el
 * monto es una proyección: el egreso se supone en el momento de corregir.
 */
export function suggestedReductionAmount(row: AuditRow): number {
  return lossOf(row, 'scheduleOrRate');
}

/** Lo que se retiró de caja al borrar una estadía cobrada. */
export function deletedWithChargeAmount(row: AuditRow): number {
  return lossOf(row, 'deletedWithCharge');
}

/** Si esta fila es una de las que cuenta la métrica. */
export function metricMatches(
  row: AuditRow,
  key: AuditEventMetricKey,
): boolean {
  switch (key) {
    case 'underchargedLoss':
      return underchargedAmount(row) > 0;
    case 'chargeReductionLoss':
      return chargeReductionAmount(row) > 0;
    case 'suggestedReductionRisk':
      return suggestedReductionAmount(row) > 0;
    case 'deletedWithChargeLoss':
      return deletedWithChargeAmount(row) > 0;
    case 'possibleLoss':
      // Cada fila tiene UNA sola causa (`row.loss.kind`), así que las barras
      // del desglose suman exactamente el total, sin contar nada dos veces.
      return (row.loss?.amount ?? 0) > 0;
  }
}

/** Las filas que hay que mostrar cuando esa métrica está seleccionada. */
export function filterRowsByMetric(
  rows: AuditRow[],
  key: AuditEventMetricKey | null,
): AuditRow[] {
  if (key === null) return rows;
  return rows.filter((row) => metricMatches(row, key));
}

export type AuditRiskMetrics = {
  chargeReductionLoss: number;
  deletedWithChargeLoss: number;
  periodEvents: number;
  possibleLoss: number;
  suspiciousDismissals: number;
  suggestedReductionRisk: number;
  underchargedLoss: number;
};

/**
 * Los números de las cards, sobre las filas del PERÍODO auditado.
 *
 * Importa que entren `periodRows` y no las filas ya filtradas por la tabla: el
 * período es la autoridad y las cards lo resumen. Si las cards siguieran los
 * filtros de la tabla, tocar una card —que limpia esos filtros— cambiaría el
 * número justo cuando el usuario fue a buscarlo.
 *
 * `suspiciousDismissals` entra como una cantidad y sale igual: no toca la
 * plata.
 */
export function computeRiskMetrics(
  periodRows: AuditRow[],
  suspiciousDismissals: number,
): AuditRiskMetrics {
  let underchargedLoss = 0;
  let chargeReductionLoss = 0;
  let suggestedReductionRisk = 0;
  let deletedWithChargeLoss = 0;

  periodRows.forEach((row) => {
    underchargedLoss += underchargedAmount(row);
    chargeReductionLoss += chargeReductionAmount(row);
    suggestedReductionRisk += suggestedReductionAmount(row);
    deletedWithChargeLoss += deletedWithChargeAmount(row);
  });

  return {
    chargeReductionLoss,
    deletedWithChargeLoss,
    periodEvents: periodRows.length,
    possibleLoss:
      underchargedLoss +
      chargeReductionLoss +
      suggestedReductionRisk +
      deletedWithChargeLoss,
    suspiciousDismissals,
    suggestedReductionRisk,
    underchargedLoss,
  };
}
