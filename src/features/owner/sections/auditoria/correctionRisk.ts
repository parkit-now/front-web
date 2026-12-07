import { calcStayPrice } from '../../../../shared/pricing/calcStayPrice';
import { fmtMoney0 } from '../../../../shared/utils/fmt';
import type { EntrySnapshot } from './auditUtils';

/**
 * ¿ESTA CORRECCIÓN PUEDE HACERLE PERDER PLATA AL DUEÑO?
 *
 * Una corrección de estadía es auditable sólo si baja lo que se cobró o lo que
 * se debía cobrar. Cambiar el medio de pago, la marca o la patente no mueve la
 * plata; mover el ingreso MÁS TARDE, el egreso MÁS TEMPRANO, elegir una tarifa
 * más barata o rebajar el monto sí.
 *
 * Se decide acá, en el front, a propósito: el backend guarda el estado
 * completo antes y después de cada corrección, así que la clasificación se
 * aplica a todo el historial sin migrar datos.
 *
 * ESTADÍA ABIERTA. Si el auto sigue adentro no hay egreso con qué calcular el
 * precio. Se supone que sale EN EL MOMENTO DE LA CORRECCIÓN: es lo que hubiera
 * costado si se iba ahí, y es el piso de la pérdida. Sin esto, «entró 2 h más
 * tarde» en un auto que está adentro —el fraude típico— no muestra plata.
 */

/** Medio centavo: nada real en pesos cae adentro de esta ventana. */
const EPSILON = 0.005;

export type CorrectionRisk = {
  /** Cuánto bajó lo cobrado (0 si no bajó). */
  chargeLoss: number;
  /** Cuánto bajó lo que se debía cobrar, por horario o tarifa (0 si no bajó). */
  suggestedLoss: number;
  /**
   * La pérdida de la corrección. Es el MAYOR de los dos, no la suma: cuando
   * alguien baja la tarifa y además el monto, es la misma plata contada dos
   * veces.
   */
  amount: number;
  /** De dónde sale principalmente la pérdida. */
  kind: 'chargeReduction' | 'scheduleOrRate';
  /** El sugerido se calculó suponiendo el egreso en el momento de corregir. */
  projected: boolean;
  /** Frases cortas, en el orden en que se leen: «Ingreso 2 h 37 min más tarde». */
  details: string[];
};

function toTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Total cobrado de un lado de la corrección, o null si no hubo cobro. */
export function chargedTotal(snapshot: EntrySnapshot): number | null {
  if (typeof snapshot.amountPaid === 'number') return snapshot.amountPaid;
  if (!snapshot.payments?.length) return null;
  return snapshot.payments.reduce((sum, payment) => sum + payment.amount, 0);
}

/**
 * Lo que se debía cobrar, con los horarios de `times` y la tarifa de `rate`.
 * Mismo cálculo que el backend (`calcSuggestedAmount`): precio de la estadía
 * menos lo prepagado por la reserva.
 */
function suggestedAmount(
  enteredAt: number,
  leftAt: number,
  rate: EntrySnapshot,
): number | null {
  if (leftAt <= enteredAt) return null;
  const stay = calcStayPrice((leftAt - enteredAt) / 60_000, {
    hour: rate.rateSnapshotHourPriceArs ?? 0,
    fraction: rate.rateSnapshotFractionPriceArs ?? 0,
    mediaEstadia: rate.rateSnapshotMediaEstadiaPriceArs ?? 0,
    stay: rate.rateSnapshotStayPriceArs ?? 0,
  });
  const prepaid = rate.prepaidAmountArs ?? 0;
  return roundMoney(Math.max(stay - (prepaid > 0 ? prepaid : 0), 0));
}

/** «2 h 37 min», «3 días», «1 día 4 h». */
export function fmtDuration(totalMinutes: number): string {
  const minutes = Math.round(Math.abs(totalMinutes));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'día' : 'días'}`);
  if (hours > 0) parts.push(`${hours} h`);
  if (rest > 0 && days === 0) parts.push(`${rest} min`);
  return parts.length > 0 ? parts.join(' ') : '0 min';
}

function sameRate(before: EntrySnapshot, after: EntrySnapshot): boolean {
  return (
    (before.rateSnapshotName ?? null) === (after.rateSnapshotName ?? null) &&
    (before.rateSnapshotHourPriceArs ?? null) ===
      (after.rateSnapshotHourPriceArs ?? null) &&
    (before.rateSnapshotFractionPriceArs ?? null) ===
      (after.rateSnapshotFractionPriceArs ?? null) &&
    (before.rateSnapshotStayPriceArs ?? null) ===
      (after.rateSnapshotStayPriceArs ?? null) &&
    (before.rateSnapshotMediaEstadiaPriceArs ?? null) ===
      (after.rateSnapshotMediaEstadiaPriceArs ?? null)
  );
}

/**
 * Clasifica una corrección. Devuelve `null` si no puede generar pérdida: ésa
 * no es un evento auditable.
 */
export function classifyCorrection(
  before: EntrySnapshot,
  after: EntrySnapshot,
  correctedAt: string,
): CorrectionRisk | null {
  const details: string[] = [];

  // 1. Monto rebajado.
  const chargedBefore = chargedTotal(before);
  const chargedAfter = chargedTotal(after);
  const chargeLoss =
    chargedBefore !== null &&
    chargedAfter !== null &&
    chargedBefore - chargedAfter > EPSILON
      ? roundMoney(chargedBefore - chargedAfter)
      : 0;

  // 2. Lo que se debía cobrar, antes y después. Cada lado con sus horarios y
  //    su tarifa; sin egreso, el momento de la corrección.
  let suggestedLoss = 0;
  let projected = false;
  const enteredBefore = toTime(before.enteredAt);
  const enteredAfter = toTime(after.enteredAt) ?? enteredBefore;
  const correctedTime = toTime(correctedAt);
  const leftBeforeReal = toTime(before.leftAt);
  const leftAfterReal = toTime(after.leftAt);
  const leftBefore = leftBeforeReal ?? correctedTime;
  const leftAfter = leftAfterReal ?? correctedTime;

  if (
    enteredBefore !== null &&
    enteredAfter !== null &&
    leftBefore !== null &&
    leftAfter !== null
  ) {
    projected = leftBeforeReal === null || leftAfterReal === null;
    const suggestedBefore = suggestedAmount(enteredBefore, leftBefore, before);
    const suggestedAfter = suggestedAmount(enteredAfter, leftAfter, after);
    if (
      suggestedBefore !== null &&
      suggestedAfter !== null &&
      suggestedBefore - suggestedAfter > EPSILON
    ) {
      // Si después de corregir se cobra igual o más que lo que se debía
      // antes, no se perdió nada aunque el sugerido haya bajado.
      const ceiling =
        chargedAfter === null || leftAfterReal === null
          ? Infinity
          : Math.max(suggestedBefore - chargedAfter, 0);
      suggestedLoss = roundMoney(
        Math.min(suggestedBefore - suggestedAfter, ceiling),
      );
      if (suggestedLoss <= EPSILON) suggestedLoss = 0;
    }

    if (suggestedLoss > 0) {
      const enteredShift = (enteredAfter - enteredBefore) / 60_000;
      if (enteredShift >= 1) {
        details.push(`Ingreso ${fmtDuration(enteredShift)} más tarde`);
      }
      if (leftBeforeReal !== null && leftAfterReal !== null) {
        const leftShift = (leftBeforeReal - leftAfterReal) / 60_000;
        if (leftShift >= 1) {
          details.push(`Egreso ${fmtDuration(leftShift)} más temprano`);
        }
      }
      if (!sameRate(before, after)) {
        // Misma estadía, sólo cambia la tarifa: ¿la nueva es más barata?
        const withOldRate = suggestedAmount(enteredAfter, leftAfter, before);
        const withNewRate = suggestedAmount(enteredAfter, leftAfter, after);
        if (
          withOldRate !== null &&
          withNewRate !== null &&
          withOldRate - withNewRate > EPSILON
        ) {
          const from = before.rateSnapshotName ?? 'sin tarifa';
          const to = after.rateSnapshotName ?? 'sin tarifa';
          details.push(`Tarifa más barata: ${from} → ${to}`);
        }
      }
    }
  }

  if (chargeLoss > 0 && chargedBefore !== null && chargedAfter !== null) {
    details.push(
      `Monto: ${fmtMoney0(chargedBefore)} → ${fmtMoney0(chargedAfter)}`,
    );
  }

  if (chargeLoss <= 0 && suggestedLoss <= 0) return null;

  return {
    amount: Math.max(chargeLoss, suggestedLoss),
    chargeLoss,
    details,
    kind: suggestedLoss > chargeLoss ? 'scheduleOrRate' : 'chargeReduction',
    // Sólo importa si la pérdida sale del sugerido: un monto rebajado es plata
    // real, no una proyección.
    projected: projected && suggestedLoss > chargeLoss,
    suggestedLoss,
  };
}
