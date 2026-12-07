import { describe, expect, it } from 'vitest';
import type { EntrySnapshot } from './auditUtils';
import { classifyCorrection, fmtDuration } from './correctionRisk';

/**
 * Los casos salen de las correcciones reales de la playa piloto (noviembre).
 * La pregunta es siempre la misma: ¿esta corrección puede hacerle perder plata
 * al dueño?
 */

const DIA_AUTO = {
  rateId: 'dia-auto',
  rateSnapshotName: 'DÍA AUTO',
  rateSnapshotHourPriceArs: 3000,
  rateSnapshotFractionPriceArs: 300,
  rateSnapshotMediaEstadiaPriceArs: null,
  rateSnapshotStayPriceArs: 20000,
} satisfies EntrySnapshot;

const BYB = {
  rateId: 'byb',
  rateSnapshotName: 'B Y B',
  rateSnapshotHourPriceArs: 2000,
  rateSnapshotFractionPriceArs: 200,
  rateSnapshotMediaEstadiaPriceArs: null,
  rateSnapshotStayPriceArs: 14000,
} satisfies EntrySnapshot;

const NOCHE_ESPECIAL = {
  rateId: 'noche',
  rateSnapshotName: 'Noche Auto especial',
  rateSnapshotHourPriceArs: 5000,
  rateSnapshotFractionPriceArs: 500,
  rateSnapshotMediaEstadiaPriceArs: null,
  rateSnapshotStayPriceArs: 40000,
} satisfies EntrySnapshot;

function closed(
  enteredAt: string,
  leftAt: string,
  amount: number,
  rate = DIA_AUTO,
  method = 'Efectivo',
): EntrySnapshot {
  return {
    ...rate,
    plate: 'AB123CD',
    enteredAt,
    leftAt,
    amountPaid: amount,
    payments: [{ paymentMethodName: method, amount }],
  };
}

function open(enteredAt: string, rate = DIA_AUTO): EntrySnapshot {
  return {
    ...rate,
    plate: 'AB123CD',
    enteredAt,
    leftAt: null,
    amountPaid: null,
    payments: [],
  };
}

describe('classifyCorrection', () => {
  it('ingreso movido 2 h 37 min más tarde con el auto adentro: pérdida proyectada', () => {
    // Entró 08:00, a las 12:00 alguien dice que entró 10:37. Si salía en ese
    // momento, se cobraban 4 h y ahora 1 h 23 min.
    const risk = classifyCorrection(
      open('2026-11-20T11:00:00.000Z'),
      open('2026-11-20T13:37:00.000Z'),
      '2026-11-20T15:00:00.000Z',
    );
    expect(risk).not.toBeNull();
    expect(risk?.kind).toBe('scheduleOrRate');
    expect(risk?.projected).toBe(true);
    // 4 h = 12.000; 1 h 23 min = 3.000 + 5 fracciones = 4.500.
    expect(risk?.amount).toBe(7500);
    expect(risk?.details).toEqual(['Ingreso 2 h 37 min más tarde']);
  });

  it('ingreso movido 3 días ANTES (estadía de fin de semana): sin pérdida', () => {
    const risk = classifyCorrection(
      closed(
        '2026-11-10T10:00:00.000Z',
        '2026-11-11T23:00:00.000Z',
        14000,
        BYB,
      ),
      closed(
        '2026-11-07T10:00:00.000Z',
        '2026-11-11T23:00:00.000Z',
        70000,
        BYB,
      ),
      '2026-11-12T12:00:00.000Z',
    );
    expect(risk).toBeNull();
  });

  it('DÍA AUTO → Noche especial: tarifa más cara, sin pérdida', () => {
    const risk = classifyCorrection(
      open('2026-11-20T23:00:00.000Z', DIA_AUTO),
      open('2026-11-20T23:00:00.000Z', NOCHE_ESPECIAL),
      '2026-11-21T10:00:00.000Z',
    );
    expect(risk).toBeNull();
  });

  it('DÍA AUTO → B Y B: tarifa más barata, pérdida', () => {
    const risk = classifyCorrection(
      open('2026-11-20T10:00:00.000Z', DIA_AUTO),
      open('2026-11-20T10:00:00.000Z', BYB),
      '2026-11-21T09:00:00.000Z',
    );
    expect(risk?.kind).toBe('scheduleOrRate');
    expect(risk?.amount).toBe(6000);
    expect(risk?.details).toEqual(['Tarifa más barata: DÍA AUTO → B Y B']);
  });

  it('cambio sólo del medio de pago: sin pérdida', () => {
    const risk = classifyCorrection(
      closed('2026-11-20T10:00:00.000Z', '2026-11-20T12:00:00.000Z', 6000),
      closed(
        '2026-11-20T10:00:00.000Z',
        '2026-11-20T12:00:00.000Z',
        6000,
        DIA_AUTO,
        'Transferencia',
      ),
      '2026-11-20T13:00:00.000Z',
    );
    expect(risk).toBeNull();
  });

  it('monto bajado: pérdida real, no proyectada', () => {
    const risk = classifyCorrection(
      closed('2026-11-20T10:00:00.000Z', '2026-11-21T09:00:00.000Z', 14000),
      closed('2026-11-20T10:00:00.000Z', '2026-11-21T09:00:00.000Z', 5000),
      '2026-11-21T10:00:00.000Z',
    );
    expect(risk?.kind).toBe('chargeReduction');
    expect(risk?.amount).toBe(9000);
    expect(risk?.projected).toBe(false);
    expect(risk?.details).toEqual(['Monto: $14.000 → $5.000']);
  });

  it('tarifa más barata y monto bajado a la vez: se cuenta UNA vez', () => {
    // Bajar la tarifa para justificar el monto rebajado es el mismo hecho: la
    // pérdida es el mayor de los dos, no la suma.
    const risk = classifyCorrection(
      closed('2026-11-20T10:00:00.000Z', '2026-11-21T09:00:00.000Z', 20000),
      closed(
        '2026-11-20T10:00:00.000Z',
        '2026-11-21T09:00:00.000Z',
        14000,
        BYB,
      ),
      '2026-11-21T10:00:00.000Z',
    );
    expect(risk?.amount).toBe(6000);
    expect(risk?.chargeLoss).toBe(6000);
    expect(risk?.suggestedLoss).toBe(6000);
  });

  it('egreso movido antes con la estadía cerrada: pérdida', () => {
    const risk = classifyCorrection(
      closed('2026-11-20T10:00:00.000Z', '2026-11-20T14:00:00.000Z', 12000),
      closed('2026-11-20T10:00:00.000Z', '2026-11-20T12:00:00.000Z', 12000),
      '2026-11-20T15:00:00.000Z',
    );
    // Se sigue cobrando 12.000 sobre un sugerido que ahora es 6.000: el monto
    // cubre lo que se debía, no hay pérdida.
    expect(risk).toBeNull();

    const conRebaja = classifyCorrection(
      closed('2026-11-20T10:00:00.000Z', '2026-11-20T14:00:00.000Z', 12000),
      closed('2026-11-20T10:00:00.000Z', '2026-11-20T12:00:00.000Z', 6000),
      '2026-11-20T15:00:00.000Z',
    );
    expect(conRebaja?.amount).toBe(6000);
    expect(conRebaja?.details).toEqual([
      'Egreso 2 h más temprano',
      'Monto: $12.000 → $6.000',
    ]);
  });
});

describe('fmtDuration', () => {
  it.each([
    [157, '2 h 37 min'],
    [60, '1 h'],
    [45, '45 min'],
    [1439, '23 h 59 min'],
    [4320, '3 días'],
    [1500, '1 día 1 h'],
  ])('%d min → %s', (minutes, expected) => {
    expect(fmtDuration(minutes)).toBe(expected);
  });
});
