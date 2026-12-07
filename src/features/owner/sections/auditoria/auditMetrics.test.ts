import { describe, expect, it } from 'vitest';
import type { AuditLoss, AuditRow } from './auditUtils';
import {
  chargeReductionAmount,
  computeRiskMetrics,
  deletedWithChargeAmount,
  filterRowsByMetric,
  isEventMetric,
  metricMatches,
  suggestedReductionAmount,
  underchargedAmount,
} from './auditMetrics';

/**
 * El invariante que estos tests protegen: **el número de la card tiene que ser
 * igual a la cantidad de filas que aparecen al tocarla**, y las barras del
 * desglose tienen que sumar exactamente la pérdida posible.
 *
 * Es lo único que hace creíble a la pantalla. Si la card dice 12 y aparecen 3
 * filas, el dueño deja de confiar en los dos números.
 */

function row(loss: AuditLoss | null): AuditRow {
  return { actionKind: 'other', loss } as AuditRow;
}

const cobroBajo = row({ kind: 'undercharged', amount: 500, projected: false });
const montoRebajado = row({
  kind: 'chargeReduction',
  amount: 300,
  projected: false,
});
const ingresoMasTarde = row({
  kind: 'scheduleOrRate',
  amount: 200,
  projected: true,
});
const borradaConCobro = row({
  kind: 'deletedWithCharge',
  amount: 1000,
  projected: false,
});
const sinPerdida = row(null);

const filas = [
  cobroBajo,
  montoRebajado,
  ingresoMasTarde,
  borradaConCobro,
  sinPerdida,
];

describe('importes por fila', () => {
  it('cada importe lee sólo su propia causa', () => {
    expect(underchargedAmount(cobroBajo)).toBe(500);
    expect(chargeReductionAmount(montoRebajado)).toBe(300);
    expect(suggestedReductionAmount(ingresoMasTarde)).toBe(200);
    expect(deletedWithChargeAmount(borradaConCobro)).toBe(1000);

    expect(chargeReductionAmount(cobroBajo)).toBe(0);
    expect(underchargedAmount(ingresoMasTarde)).toBe(0);
  });

  it('una fila sin pérdida no suma en ninguna', () => {
    expect(underchargedAmount(sinPerdida)).toBe(0);
    expect(chargeReductionAmount(sinPerdida)).toBe(0);
    expect(suggestedReductionAmount(sinPerdida)).toBe(0);
    expect(deletedWithChargeAmount(sinPerdida)).toBe(0);
  });
});

describe('metricMatches', () => {
  it('"pérdida posible" junta TODAS las causas, horario/tarifa incluido', () => {
    // Antes el horario/tarifa quedaba afuera: mover el ingreso más tarde en un
    // auto que seguía adentro no aparecía en ningún número de plata.
    for (const fila of [
      cobroBajo,
      montoRebajado,
      ingresoMasTarde,
      borradaConCobro,
    ]) {
      expect(metricMatches(fila, 'possibleLoss')).toBe(true);
    }
    expect(metricMatches(sinPerdida, 'possibleLoss')).toBe(false);
  });

  it('cada barra es un corte de la card, sin solaparse', () => {
    expect(metricMatches(cobroBajo, 'underchargedLoss')).toBe(true);
    expect(metricMatches(cobroBajo, 'chargeReductionLoss')).toBe(false);
    expect(metricMatches(montoRebajado, 'chargeReductionLoss')).toBe(true);
    expect(metricMatches(montoRebajado, 'suggestedReductionRisk')).toBe(false);
    expect(metricMatches(ingresoMasTarde, 'suggestedReductionRisk')).toBe(true);
    expect(metricMatches(borradaConCobro, 'deletedWithChargeLoss')).toBe(true);
  });
});

describe('el número de la card coincide con las filas que muestra', () => {
  it('pérdida posible: 4 filas y $2.000', () => {
    const metrics = computeRiskMetrics(filas, 0);
    expect(metrics.possibleLoss).toBe(2000);
    expect(filterRowsByMetric(filas, 'possibleLoss')).toHaveLength(4);
  });

  it('cada barra filtra exactamente las filas que sumó', () => {
    const metrics = computeRiskMetrics(filas, 0);
    expect(metrics.underchargedLoss).toBe(500);
    expect(filterRowsByMetric(filas, 'underchargedLoss')).toEqual([cobroBajo]);
    expect(metrics.chargeReductionLoss).toBe(300);
    expect(filterRowsByMetric(filas, 'chargeReductionLoss')).toEqual([
      montoRebajado,
    ]);
    expect(metrics.suggestedReductionRisk).toBe(200);
    expect(filterRowsByMetric(filas, 'suggestedReductionRisk')).toEqual([
      ingresoMasTarde,
    ]);
    expect(metrics.deletedWithChargeLoss).toBe(1000);
    expect(filterRowsByMetric(filas, 'deletedWithChargeLoss')).toEqual([
      borradaConCobro,
    ]);
  });

  it('el desglose cierra: las barras suman el total del encabezado', () => {
    const metrics = computeRiskMetrics(filas, 0);
    expect(
      metrics.underchargedLoss +
        metrics.chargeReductionLoss +
        metrics.suggestedReductionRisk +
        metrics.deletedWithChargeLoss,
    ).toBe(metrics.possibleLoss);
  });

  it('los descartes sospechosos son sólo un contador: no suman plata', () => {
    // Decisión del dueño: en la playa piloto muchos autos salen a la calle a
    // darse vuelta y se descartan con razón. Si alguien quiere ponerles un
    // monto, tiene que romper este test a propósito.
    const sinDescartes = computeRiskMetrics(filas, 0);
    const conDescartes = computeRiskMetrics(filas, 37);
    expect(conDescartes.suspiciousDismissals).toBe(37);
    expect(conDescartes.possibleLoss).toBe(sinDescartes.possibleLoss);
  });

  it('"eventos auditables" es el total del período, sin filtrar', () => {
    expect(computeRiskMetrics(filas, 0).periodEvents).toBe(5);
  });

  it('sin métrica seleccionada se devuelven todas', () => {
    expect(filterRowsByMetric(filas, null)).toEqual(filas);
  });

  it('una métrica en cero no tiene filas: por eso la card se deshabilita', () => {
    const metrics = computeRiskMetrics([sinPerdida], 0);
    expect(metrics.possibleLoss).toBe(0);
    for (const key of [
      'possibleLoss',
      'underchargedLoss',
      'chargeReductionLoss',
      'suggestedReductionRisk',
      'deletedWithChargeLoss',
    ] as const) {
      expect(filterRowsByMetric([sinPerdida], key)).toEqual([]);
    }
  });
});

describe('isEventMetric', () => {
  it('los descartes sospechosos NO filtran la tabla de eventos', () => {
    // Sus datos viven en la pestaña de Patentes: por eso tocarla salta de
    // pestaña en vez de filtrar acá.
    expect(isEventMetric('suspiciousDismissals')).toBe(false);
  });

  it('el resto sí', () => {
    expect(isEventMetric('possibleLoss')).toBe(true);
    expect(isEventMetric('deletedWithChargeLoss')).toBe(true);
  });
});
