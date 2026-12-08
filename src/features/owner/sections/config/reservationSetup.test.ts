import { describe, expect, it } from 'vitest';
import type { Rate } from '../../services/rates';
import type { ReservationHours, ServiceItem } from '../../services/services';
import {
  buildChecklist,
  buildHoursPut,
  buildPricePreview,
  buildServicePatch,
  categoriesWithoutCashType,
  hoursChanged,
  isDirty,
  needsAttention,
  planSaveSteps,
  readMissingFromProblem,
  splitDuration,
  durationToMinutes,
  formatDuration,
  toReservationForm,
  unreservedSpotsText,
} from './reservationSetup';

const service: ServiceItem = {
  version: 1,
  reservationCategoryRates: (['car', 'suv'] as const).map((category) => ({
    category,
    rateId: 'rate-1',
    available: true,
  })),
  code: 'ADVANCE_RESERVATION',
  enabled: false,
  reservableSpots: 8,
  reservationRateId: 'rate-1',
  reservationVehicleCategories: ['car', 'suv'],
  reservationHoursMode: 'opening',
  acceptanceMode: 'auto',
  approvalWindowMinutes: 15,
  freeCancelMinutes: 60,
  lateCancelRefundPct: 0,
  earlyArrivalMinutes: 15,
  graceMinutes: 30,
  earlyArrivalMaxMinutes: 60,
  readiness: { ready: true, missing: [] },
  upcomingPaidReservations: 0,
};
const hours: ReservationHours = { mode: 'opening', ranges: [] };

const rate = {
  id: 'rate-1',
  name: 'Por hora',
  hourPriceArs: 1500,
  fractionPriceArs: 125,
  mediaEstadiaPriceArs: 0,
  stayPriceArs: 0,
} as Rate;

describe('toReservationForm / isDirty', () => {
  it('copia el DTO y no está sucio', () => {
    const form = toReservationForm(service, hours);
    expect(form.reservableSpots).toBe('8');
    expect(isDirty(form, toReservationForm(service, hours))).toBe(false);
  });

  it('las plazas sin configurar quedan vacías', () => {
    const form = toReservationForm(
      { ...service, reservableSpots: null },
      hours,
    );
    expect(form.reservableSpots).toBe('');
  });

  it('el orden de los vehículos no ensucia', () => {
    const initial = toReservationForm(service, hours);
    expect(isDirty({ ...initial, categories: ['suv', 'car'] }, initial)).toBe(
      false,
    );
    expect(isDirty({ ...initial, categories: ['car'] }, initial)).toBe(true);
  });

  it('en modo opening los rangos no cuentan', () => {
    const initial = toReservationForm(service, hours);
    const edited = {
      ...initial,
      ranges: [{ day: 'monday' as const, openMinute: 480, closeMinute: 600 }],
    };
    expect(isDirty(edited, initial)).toBe(false);
    expect(hoursChanged(edited, initial)).toBe(false);
    expect(hoursChanged({ ...edited, hoursMode: 'custom' }, initial)).toBe(
      true,
    );
  });
});

describe('buildServicePatch', () => {
  const initial = toReservationForm(service, hours);

  it('sin cambios, el patch es vacío', () => {
    expect(buildServicePatch(initial, initial)).toEqual({ patch: {} });
  });

  it('manda sólo lo que cambió', () => {
    const result = buildServicePatch(
      {
        ...initial,
        reservableSpots: '10',
        categories: ['car'],
        acceptanceMode: 'manual',
        lateCancelRefundPct: '50',
      },
      initial,
    );
    expect(result).toEqual({
      patch: {
        reservableSpots: 10,
        reservationCategoryRates: [{ category: 'car', rateId: 'rate-1' }],
        expectedVersion: 1,
        acceptanceMode: 'manual',
        lateCancelRefundPct: 50,
      },
    });
  });

  it('no publica categorías sin tarifa y no copia la tarifa única anterior', () => {
    const pending = toReservationForm(
      { ...service, reservationCategoryRates: [] },
      hours,
    );
    expect(pending.categoryRates).toEqual({});
    expect(buildServicePatch(pending, initial)).toHaveProperty(
      'errors.categoryRates',
    );
    expect(
      buildServicePatch(
        { ...initial, categoryRates: { car: 'rate-1', suv: '' } },
        initial,
      ),
    ).toHaveProperty('errors.categoryRates');
  });

  it('vaciar las plazas manda null', () => {
    expect(
      buildServicePatch({ ...initial, reservableSpots: '' }, initial),
    ).toEqual({ patch: { reservableSpots: null } });
  });

  it('valida los rangos de cada campo', () => {
    const result = buildServicePatch(
      {
        ...initial,
        reservableSpots: '-1',
        approvalWindowMinutes: '3',
        freeCancelValue: '1441',
        freeCancelUnit: 'minutes' as const,
        graceValue: '181',
        graceUnit: 'minutes' as const,
      },
      initial,
    );
    expect(result).toHaveProperty('errors');
    const errors = (result as { errors: Record<string, string> }).errors;
    expect(Object.keys(errors).sort()).toEqual([
      'approvalWindowMinutes',
      'freeCancelMinutes',
      'graceMinutes',
      'reservableSpots',
    ]);
  });
});

describe('llegada anticipada: minutos ↔ horas (6c)', () => {
  it('splitDuration muestra horas justas en horas y el resto en minutos', () => {
    expect(splitDuration(60)).toEqual({ value: '1', unit: 'hours' });
    expect(splitDuration(120)).toEqual({ value: '2', unit: 'hours' });
    expect(splitDuration(45)).toEqual({ value: '45', unit: 'minutes' });
    expect(splitDuration(90)).toEqual({ value: '90', unit: 'minutes' });
    expect(splitDuration(0)).toEqual({ value: '0', unit: 'minutes' });
  });

  it('durationToMinutes convierte y valida', () => {
    expect(durationToMinutes('1', 'hours')).toBe(60);
    expect(durationToMinutes('1,5', 'hours')).toBe(90);
    expect(durationToMinutes('45', 'minutes')).toBe(45);
    expect(durationToMinutes('24', 'hours')).toBe(1440);
    expect(durationToMinutes('0', 'minutes')).toBe(0);
    expect(durationToMinutes('', 'minutes')).toEqual({
      error: 'Completá este valor.',
    });
    expect(durationToMinutes('-5', 'minutes')).toEqual({
      error: 'Tiene que ser un número positivo.',
    });
    expect(durationToMinutes('25', 'hours')).toEqual({
      error: 'Hasta 24 horas.',
    });
    expect(durationToMinutes('1441', 'minutes')).toEqual({
      error: 'Hasta 24 horas.',
    });
    expect(durationToMinutes('10.5', 'minutes')).toEqual({
      error: 'Tiene que ser un número entero.',
    });
    expect(durationToMinutes('0.01', 'hours')).toEqual({
      error: 'Usá horas enteras o en minutos.',
    });
  });

  it('formatDuration para el resumen', () => {
    expect(formatDuration(60)).toBe('1 hora');
    expect(formatDuration(120)).toBe('2 horas');
    expect(formatDuration(45)).toBe('45 minutos');
    expect(formatDuration(90)).toBe('1 h 30 min');
    expect(formatDuration(1)).toBe('1 minuto');
  });

  it('el form arranca con el default de 1 hora', () => {
    const form = toReservationForm(service, hours);
    expect(form.earlyArrivalMaxValue).toBe('1');
    expect(form.earlyArrivalMaxUnit).toBe('hours');
  });

  it('cambiar sólo la unidad (1 hora → 60 minutos) no ensucia ni manda nada', () => {
    const initial = toReservationForm(service, hours);
    const same = {
      ...initial,
      earlyArrivalMaxValue: '60',
      earlyArrivalMaxUnit: 'minutes' as const,
    };
    expect(isDirty(same, initial)).toBe(false);
    expect(buildServicePatch(same, initial)).toEqual({ patch: {} });
  });

  it('manda el tope en minutos', () => {
    const initial = toReservationForm(service, hours);
    expect(
      buildServicePatch(
        {
          ...initial,
          earlyArrivalMaxValue: '45',
          earlyArrivalMaxUnit: 'minutes',
        },
        initial,
      ),
    ).toEqual({ patch: { earlyArrivalMaxMinutes: 45 } });
    expect(
      buildServicePatch({ ...initial, earlyArrivalMaxValue: '2' }, initial),
    ).toEqual({ patch: { earlyArrivalMaxMinutes: 120 } });
  });

  it('si el tope baja de la llegada normal, se manda min(actual, tope)', () => {
    const initial = toReservationForm(service, hours);
    expect(initial.earlyArrivalMinutes).toBe('15');
    expect(
      buildServicePatch(
        {
          ...initial,
          earlyArrivalMaxValue: '10',
          earlyArrivalMaxUnit: 'minutes',
        },
        initial,
      ),
    ).toEqual({
      patch: { earlyArrivalMaxMinutes: 10, earlyArrivalMinutes: 10 },
    });
    // Si el tope sigue siendo >= la llegada normal, ésta no se toca.
    expect(
      buildServicePatch(
        {
          ...initial,
          earlyArrivalMaxValue: '20',
          earlyArrivalMaxUnit: 'minutes',
        },
        initial,
      ),
    ).toEqual({ patch: { earlyArrivalMaxMinutes: 20 } });
  });

  it('cancelación gratis y tolerancia aceptan horas y se mandan en minutos', () => {
    const initial = toReservationForm(service, hours);
    expect(initial.freeCancelValue).toBe('1');
    expect(initial.freeCancelUnit).toBe('hours');
    expect(initial.graceValue).toBe('30');
    expect(initial.graceUnit).toBe('minutes');
    expect(
      buildServicePatch(
        {
          ...initial,
          freeCancelValue: '2',
          graceValue: '1',
          graceUnit: 'hours',
        },
        initial,
      ),
    ).toEqual({ patch: { freeCancelMinutes: 120, graceMinutes: 60 } });
    expect(
      buildServicePatch(
        { ...initial, graceValue: '4', graceUnit: 'hours' },
        initial,
      ),
    ).toEqual({ errors: { graceMinutes: 'Hasta 3 horas.' } });
  });

  it('un valor inválido es un error del campo', () => {
    const initial = toReservationForm(service, hours);
    expect(
      buildServicePatch({ ...initial, earlyArrivalMaxValue: '' }, initial),
    ).toEqual({ errors: { earlyArrivalMax: 'Completá este valor.' } });
  });
});

describe('buildHoursPut', () => {
  it('opening manda rangos vacíos', () => {
    const form = {
      ...toReservationForm(service, hours),
      ranges: [{ day: 'monday' as const, openMinute: 1, closeMinute: 2 }],
    };
    expect(buildHoursPut(form)).toEqual({ mode: 'opening', ranges: [] });
  });

  it('custom manda los rangos ordenados por día', () => {
    const form = {
      ...toReservationForm(service, hours),
      hoursMode: 'custom' as const,
      ranges: [
        { day: 'saturday' as const, openMinute: 540, closeMinute: 780 },
        { day: 'monday' as const, openMinute: 480, closeMinute: 1200 },
      ],
    };
    expect(buildHoursPut(form).ranges.map((r) => r.day)).toEqual([
      'monday',
      'saturday',
    ]);
  });
});

describe('buildChecklist', () => {
  it('devuelve los 5 requisitos en orden y marca lo que falta', () => {
    const items = buildChecklist(['mp_account', 'hours'], ['hours'], true);
    expect(items.map((i) => i.key)).toEqual([
      'mp_account',
      'spots',
      'hours',
      'vehicles',
      'rate',
    ]);
    expect(items.map((i) => i.ok)).toEqual([false, true, false, true, true]);
    expect(items.find((i) => i.key === 'hours')?.failed).toBe(true);
    expect(items.find((i) => i.key === 'mp_account')?.failed).toBe(false);
  });

  it('mp_account lleva a Integraciones y rate sin tarifas a Tarifas', () => {
    const items = buildChecklist(['mp_account', 'rate'], [], false);
    expect(items[0].target).toEqual({
      kind: 'route',
      to: '../../integraciones',
    });
    expect(items[4].target).toEqual({ kind: 'route', to: '../../tarifas' });
  });

  it('un requisito cumplido nunca figura como fallido', () => {
    expect(buildChecklist([], ['spots'], true).some((i) => i.failed)).toBe(
      false,
    );
  });
});

describe('buildChecklist con markAllMissingFailed', () => {
  it('marca como fallidos todos los requisitos faltantes', () => {
    const items = buildChecklist(['mp_account', 'rate'], [], true, true);
    expect(items.map((i) => i.failed)).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
  });
});

describe('needsAttention', () => {
  it('solo cuando está activa y no cumple los requisitos', () => {
    expect(needsAttention(true, false)).toBe(true);
    expect(needsAttention(true, true)).toBe(false);
    expect(needsAttention(false, false)).toBe(false);
    expect(needsAttention(false, true)).toBe(false);
  });
});

describe('planSaveSteps', () => {
  it('manda los horarios antes que la configuración', () => {
    expect(planSaveSteps({ hasPatch: true, hasHours: true })).toEqual([
      'hours',
      'config',
    ]);
  });
  it('omite lo que no cambió', () => {
    expect(planSaveSteps({ hasPatch: true, hasHours: false })).toEqual([
      'config',
    ]);
    expect(planSaveSteps({ hasPatch: false, hasHours: true })).toEqual([
      'hours',
    ]);
    expect(planSaveSteps({ hasPatch: false, hasHours: false })).toEqual([]);
  });
});

describe('readMissingFromProblem', () => {
  it('lee missing y descarta valores desconocidos', () => {
    expect(
      readMissingFromProblem({ missing: ['spots', 'foo', 'rate'] }),
    ).toEqual(['spots', 'rate']);
  });
  it('tolera cualquier otra forma', () => {
    expect(readMissingFromProblem(null)).toEqual([]);
    expect(readMissingFromProblem({ missing: 'x' })).toEqual([]);
  });
});

describe('buildPricePreview', () => {
  it('muestra los cuatro valores configurados sin calcular duraciones', () => {
    expect(
      buildPricePreview({
        ...rate,
        mediaEstadiaPriceArs: 9000,
        stayPriceArs: 15000,
      }),
    ).toEqual([
      { label: 'Hora', price: 1500 },
      { label: 'Fracción (5 min)', price: 125 },
      { label: 'Media estadía', price: 9000, uncapped: false },
      { label: 'Estadía', price: 15000, uncapped: false },
    ]);
  });
  it('distingue los topes ausentes de un precio gratuito', () => {
    expect(
      buildPricePreview(rate)
        .slice(2)
        .every((row) => row.uncapped),
    ).toBe(true);
  });
  it('sin tarifa no hay vista previa', () => {
    expect(buildPricePreview(undefined)).toEqual([]);
  });
});

describe('unreservedSpotsText', () => {
  it('cuenta las plazas que quedan', () => {
    expect(unreservedSpotsText(40, '8')).toBe(
      'Las otras 32 siguen para quien llega sin reserva.',
    );
    expect(unreservedSpotsText(40, '39')).toBe(
      'La otra sigue para quien llega sin reserva.',
    );
    expect(unreservedSpotsText(40, '40')).toBe(
      'No queda ninguna plaza para quien llega sin reserva.',
    );
  });
  it('null si no es válido o excede la capacidad', () => {
    expect(unreservedSpotsText(40, '41')).toBeNull();
    expect(unreservedSpotsText(40, 'x')).toBeNull();
    expect(unreservedSpotsText(undefined, '8')).toBeNull();
  });
});

describe('categoriesWithoutCashType', () => {
  const types = [
    { category: 'car', accepted: true },
    { category: 'suv', accepted: false },
    { category: 'pickup', accepted: true },
  ] as const;

  it('devuelve las elegidas sin ningún tipo aceptado en la caja', () => {
    expect(
      categoriesWithoutCashType(['car', 'suv', 'van', 'motorcycle'], types),
    ).toEqual(['suv', 'van', 'motorcycle']);
  });

  it('con un tipo aceptado por categoría no avisa nada', () => {
    expect(categoriesWithoutCashType(['car', 'pickup'], types)).toEqual([]);
  });

  it('un tipo no aceptado no cubre la categoría, aunque haya otro de otra', () => {
    expect(categoriesWithoutCashType(['suv'], types)).toEqual(['suv']);
  });

  it('sin categorías elegidas no hay aviso', () => {
    expect(categoriesWithoutCashType([], [])).toEqual([]);
  });
});
