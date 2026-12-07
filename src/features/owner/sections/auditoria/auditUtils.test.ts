import { describe, expect, it } from 'vitest';
import type { AuditEvent } from '../../services/audit';
import {
  buildAuditRow,
  buildOwnerAuditRows,
  correctionComparisons,
  isOwnerAuditVisible,
  metadataEntries,
  paymentListLabel,
} from './auditUtils';

function event(overrides: Partial<AuditEvent>): AuditEvent {
  return {
    id: 'audit-1',
    action: 'entry.corrected',
    actorName: 'operador@parkit.test',
    createdAt: '2026-09-08T15:00:00.000Z',
    entityId: 'entry-1',
    entityType: 'entry',
    severity: 'warn',
    ...overrides,
  };
}

describe('audit utils', () => {
  it('maps entry.corrected metadata into a searchable row and comparison detail', () => {
    const row = buildAuditRow(
      event({
        metadata: {
          origin: 'history',
          actorRole: 'operator',
          reason: 'Error de tipeo',
          changedFields: ['plate', 'payments'],
          before: {
            plate: 'ABC123',
            amountPaid: 3000,
            color: 'Rojo',
            ticketNumber: 7,
            cashSessionId: 'cash-1',
            rateSnapshotName: 'Auto',
            vehicleBrand: 'Ford',
            vehicleModel: 'Focus',
            payments: [
              {
                id: 'pay-1',
                paymentMethodId: 'cash',
                paymentMethodName: 'Efectivo',
                amount: 3000,
              },
            ],
          },
          after: {
            plate: 'XYZ999',
            amountPaid: 5000,
            color: 'Azul',
            ticketNumber: 7,
            cashSessionId: 'cash-1',
            rateSnapshotName: 'Auto',
            vehicleBrand: 'Ford',
            vehicleModel: 'Focus',
            payments: [
              {
                id: 'pay-2',
                paymentMethodId: 'cash',
                paymentMethodName: 'Efectivo',
                amount: 3000,
              },
              {
                id: 'pay-3',
                paymentMethodId: 'mp',
                paymentMethodName: 'Mercado Pago',
                amount: 2000,
              },
            ],
          },
        },
      }),
    );

    expect(row.actionKind).toBe('entry.corrected');
    expect(row.originLabel).toBe('Historial');
    expect(row.plate).toBe('XYZ999');
    expect(row.ticketNumber).toBe('7');
    expect(row.moneyImpact).toBe('Cobrado $3.000 -> $5.000');
    expect(row.cashSessionId).toBe('cash-1');
    expect(row.paymentMethodNames).toEqual(['Efectivo', 'Mercado Pago']);
    expect(row.rateNames).toEqual(['Auto']);
    expect(row.vehicleBrands).toEqual(['Ford']);
    expect(row.vehicleModels).toEqual(['Focus']);
    expect(row.colors).toEqual(['Azul', 'Rojo']);
    expect(row.searchText).toContain('Error de tipeo');
    expect(row.searchText).toContain('payments');
    expect(row.searchText).toContain('Mercado Pago');

    const comparisons = correctionComparisons(row);
    expect(comparisons).toContainEqual(
      expect.objectContaining({
        field: 'Pagos',
        after: 'Efectivo: $3.000 · Mercado Pago: $2.000',
        changed: true,
      }),
    );
  });

  it('collapses rate snapshot fields into one Tarifa label', () => {
    const row = buildAuditRow(
      event({
        metadata: {
          origin: 'history',
          changedFields: [
            'rateId',
            'rateSnapshotName',
            'rateSnapshotHourPriceArs',
            'rateSnapshotStayPriceArs',
            'rateSnapshotFractionPriceArs',
            'plate',
          ],
          before: { plate: 'ABC123', rateSnapshotName: 'Pick up día' },
          after: { plate: 'ABC124', rateSnapshotName: 'Día Auto' },
        },
      }),
    );

    expect(row.changedFieldLabels).toEqual(['Tarifa', 'Patente']);
    expect(row.summary).toBe('Corrección de ABC124: Tarifa, Patente');
  });

  it('keeps suggested-only impact out of the impact column', () => {
    const row = buildAuditRow(
      event({
        metadata: {
          origin: 'history',
          changedFields: ['leftAt'],
          economicImpact: {
            suggestedBefore: 2000,
            suggestedAfter: 3000,
            suggestedDelta: 1000,
            chargedBefore: 2000,
            chargedAfter: 2000,
            chargedDelta: 0,
            deltaVsSuggestedAfter: 1000,
          },
          before: {
            plate: 'ABC123',
            amountPaid: 2000,
            leftAt: '2026-09-08T12:00:00.000Z',
          },
          after: {
            plate: 'ABC123',
            amountPaid: 2000,
            leftAt: '2026-09-08T13:00:00.000Z',
          },
        },
      }),
    );

    expect(row.moneyImpact).toBe('-');
    expect(row.impactAmount).toBeNull();
    expect(row.economicImpact?.deltaVsSuggestedAfter).toBe(1000);
  });

  it('detects active-entry corrections for the include base switch', () => {
    const row = buildAuditRow(
      event({
        metadata: {
          origin: 'history',
          changedFields: ['plate'],
          before: {
            plate: 'ABC123',
            enteredAt: '2026-09-08T12:00:00.000Z',
            leftAt: null,
          },
          after: {
            plate: 'ABC124',
            enteredAt: '2026-09-08T12:00:00.000Z',
            leftAt: null,
          },
        },
      }),
    );

    expect(row.isActiveEntry).toBe(true);
    expect(row.enteredAt).toBe('2026-09-08T12:00:00.000Z');
    expect(row.enteredAtLocalDate).toBe('2026-09-08');
    expect(row.leftAt).toBeNull();
    expect(row.leftAtLocalDate).toBe('');
  });

  it('preserves full corrected timestamps separately from day-only filters', () => {
    const row = buildAuditRow(
      event({
        metadata: {
          before: {
            enteredAt: '2026-09-08T12:00:00.000Z',
            leftAt: '2026-09-08T14:00:00.000Z',
          },
          after: {
            enteredAt: '2026-09-08T12:15:00.000Z',
            leftAt: '2026-09-08T14:30:00.000Z',
          },
        },
      }),
    );

    expect(row.enteredAt).toBe('2026-09-08T12:15:00.000Z');
    expect(row.leftAt).toBe('2026-09-08T14:30:00.000Z');
    expect(row.enteredAtLocalDate).toBe('2026-09-08');
    expect(row.leftAtLocalDate).toBe('2026-09-08');

    const previous = buildAuditRow(
      event({
        metadata: { before: { enteredAt: row.enteredAt, leftAt: row.leftAt } },
      }),
    );
    expect(previous.enteredAt).toBe(row.enteredAt);
    expect(previous.leftAt).toBe(row.leftAt);
  });

  it('shows charged economic impact for entry corrections', () => {
    const row = buildAuditRow(
      event({
        metadata: {
          origin: 'history',
          changedFields: ['payments'],
          economicImpact: {
            suggestedBefore: 3000,
            suggestedAfter: 3000,
            suggestedDelta: 0,
            chargedBefore: 3700,
            chargedAfter: 3800,
            chargedDelta: 100,
            deltaVsSuggestedAfter: -800,
          },
          before: { plate: 'ABC123', amountPaid: 3700 },
          after: { plate: 'ABC123', amountPaid: 3800 },
        },
      }),
    );

    expect(row.moneyImpact).toBe('Cobrado $3.700 -> $3.800');
    expect(row.impactAmount).toBe(100);
  });

  it('maps entry.undercharged metadata into anomaly impact', () => {
    const row = buildAuditRow(
      event({
        action: 'entry.undercharged',
        metadata: {
          origin: 'operational_exit',
          actorRole: 'operator',
          plate: 'AA123BB',
          ticketNumber: 12,
          suggestedAmount: 2000,
          chargedAmount: 1800,
          delta: 200,
        },
      }),
    );

    expect(row.actionLabel).toBe('Cobro menor al sugerido');
    expect(row.originLabel).toBe('Panel operativo');
    expect(row.summary).toBe('Cobro bajo en AA123BB: 90% del sugerido');
    expect(row.moneyImpact).toBe('Diferencia $200');
    expect(row.impactAmount).toBe(200);
  });

  it('presenta una baja previa con cobro sin mostrar metadata técnica', () => {
    const row = buildAuditRow(
      event({
        action: 'entry.deleted',
        metadata: {
          plate: 'LIB474',
          ticketNumber: 2,
          cashSessionId: 'cash-1',
          amountPaid: 500,
          paymentTransactionIds: ['payment-1'],
          reason: null,
        },
      }),
    );

    expect(row.actionKind).toBe('entry.deleted');
    expect(row.actionLabel).toBe('Ingreso eliminado');
    expect(row.summary).toBe('Ingreso eliminado de LIB474 (ticket 2)');
    expect(row.actorRole).toBe('Dueño');
    expect(row.originLabel).toBe('Aplicación desktop');
    expect(row.moneyImpact).toBe('Retirado de caja $500');
    expect(row.impactAmount).toBe(-500);
    expect(row.searchText).toContain('LIB474');
    expect(metadataEntries(row)).toEqual([]);
    expect(isOwnerAuditVisible('entry.deleted')).toBe(true);
  });

  it('presenta una baja sin cobro ni ticket y respeta rol, origen y razón', () => {
    const row = buildAuditRow(
      event({
        action: 'entry.deleted',
        metadata: {
          actorRole: 'owner',
          origin: 'desktop',
          plate: 'ABC123',
          amountPaid: 0,
          reason: 'Duplicado',
        },
      }),
    );

    expect(row.summary).toBe('Ingreso eliminado de ABC123');
    expect(row.moneyImpact).toBe('Sin cobro');
    expect(row.impactAmount).toBe(0);
    expect(row.reason).toBe('Duplicado');
    expect(row.searchText).toContain('Duplicado');
  });

  it('keeps unknown generic events usable without exposing raw action text', () => {
    const row = buildAuditRow(
      event({
        action: 'unknown.vendor_warning',
        actorName: null,
        metadata: {
          status: 'needs_review',
          confidence: 0.698,
          internalId: 'x-1',
        },
        severity: 'warn',
      }),
    );

    expect(row.actionKind).toBe('other');
    expect(row.actionLabel).toBe('Evento del sistema');
    expect(row.actorName).toBe('Sistema');
    expect(row.plate).toBe('-');
    expect(row.reason).toBe('-');
    expect(row.summary).toBe('Evento del sistema');
    expect(metadataEntries(row)).toEqual([
      { key: 'Estado', value: 'needs review' },
      { key: 'Confianza', value: '70%' },
    ]);
  });

  describe('auditoría del dueño: sólo lo que puede hacerle perder plata', () => {
    const correction = (
      id: string,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
      overrides: Partial<AuditEvent> = {},
    ) =>
      event({
        id,
        action: 'entry.corrected',
        severity: 'info',
        metadata: { origin: 'history', before, after },
        ...overrides,
      });

    const rate = {
      rateSnapshotName: 'DÍA AUTO',
      rateSnapshotHourPriceArs: 3000,
      rateSnapshotFractionPriceArs: 300,
      rateSnapshotStayPriceArs: 20000,
    };
    const closedEntry = (amount: number, method = 'Efectivo') => ({
      ...rate,
      plate: 'AB123CD',
      enteredAt: '2026-09-08T10:00:00.000Z',
      leftAt: '2026-09-08T12:00:00.000Z',
      amountPaid: amount,
      payments: [{ paymentMethodName: method, amount }],
    });

    it('configuración, reservas, certificados y LPR no son auditables', () => {
      for (const action of [
        'rate.prices_propagated',
        'lpr_event.dismissed',
        'entity.profile_updated',
        'mp_account.token_expired',
        'arca_account.certificate_expired',
        'invoice.cert_expired',
        'reservation.cancelled',
        'entry.reservation_unlinked',
        'unknown.vendor_warning',
      ]) {
        expect(isOwnerAuditVisible(action)).toBe(false);
        expect(buildOwnerAuditRows([event({ action })])).toEqual([]);
      }
    });

    it('un cambio sólo de medio de pago no aparece', () => {
      const rows = buildOwnerAuditRows([
        correction(
          'medio',
          closedEntry(6000),
          closedEntry(6000, 'Transferencia'),
        ),
      ]);
      expect(rows).toEqual([]);
    });

    it('cambios de patente, notas o color tampoco', () => {
      const rows = buildOwnerAuditRows([
        correction(
          'patente',
          { ...closedEntry(6000), notes: 'a', color: 'Rojo' },
          { ...closedEntry(6000), plate: 'AB123CE', notes: 'b', color: 'Azul' },
        ),
      ]);
      expect(rows).toEqual([]);
    });

    it('un monto rebajado aparece como advertencia con su pérdida', () => {
      const [row] = buildOwnerAuditRows([
        correction('rebaja', closedEntry(6000), closedEntry(2000)),
      ]);
      expect(row.id).toBe('rebaja');
      expect(row.loss).toEqual({
        kind: 'chargeReduction',
        amount: 4000,
        projected: false,
      });
      // Los eventos viejos se grabaron como "info" si el campo no era
      // sensible: una pérdida es, como mínimo, advertencia.
      expect(row.severity).toBe('warn');
      expect(row.moneyImpact).toBe('Pérdida $4.000');
      expect(row.summary).toBe('Corrección de AB123CD: Monto: $6.000 → $2.000');
    });

    it('el ingreso movido más tarde con el auto adentro muestra la pérdida proyectada', () => {
      const openEntry = (enteredAt: string) => ({
        ...rate,
        plate: 'AB123CD',
        enteredAt,
        leftAt: null,
        amountPaid: null,
        payments: [],
      });
      const [row] = buildOwnerAuditRows([
        correction(
          'ingreso',
          openEntry('2026-09-08T11:00:00.000Z'),
          openEntry('2026-09-08T13:37:00.000Z'),
          { createdAt: '2026-09-08T15:00:00.000Z' },
        ),
      ]);
      expect(row.loss?.kind).toBe('scheduleOrRate');
      expect(row.loss?.projected).toBe(true);
      expect(row.moneyImpact).toBe('Pérdida $7.500 (proyectada)');
      expect(row.summary).toBe(
        'Corrección de AB123CD: Ingreso 2 h 37 min más tarde',
      );
    });

    it('el cobro bajo que se vuelve a emitir al corregir no se cuenta dos veces', () => {
      const rows = buildOwnerAuditRows([
        event({
          id: 'salida',
          action: 'entry.undercharged',
          metadata: { origin: 'operational_exit', delta: 15000 },
        }),
        event({
          id: 'repetido',
          action: 'entry.undercharged',
          metadata: { origin: 'history', delta: 15000 },
        }),
      ]);
      expect(rows.map((row) => row.id)).toEqual(['salida']);
    });

    it('una estadía borrada cuenta sólo si tenía plata cobrada', () => {
      const rows = buildOwnerAuditRows([
        event({
          id: 'con-cobro',
          action: 'entry.deleted',
          metadata: { amountPaid: 6000 },
        }),
        event({
          id: 'sin-cobro',
          action: 'entry.deleted',
          metadata: { amountPaid: 0 },
        }),
      ]);
      expect(rows.map((row) => row.id)).toEqual(['con-cobro']);
      expect(rows[0].loss).toEqual({
        kind: 'deletedWithCharge',
        amount: 6000,
        projected: false,
      });
    });
  });

  it('normalizes actionable integration labels and summaries', () => {
    const row = buildAuditRow(
      event({
        action: 'payment_intent.refunded',
        metadata: { amount: 2500, status: 'refunded', paymentIntentId: 'pi-1' },
        severity: 'crit',
      }),
    );

    expect(row.actionLabel).toBe('Pago devuelto por Mercado Pago');
    expect(row.summary).toBe('Mercado Pago devolvió $2.500');
    expect(metadataEntries(row)).toEqual([
      { key: 'Importe', value: '$2.500' },
      { key: 'Estado', value: 'refunded' },
      { key: 'Intento de pago', value: 'pi-1' },
    ]);
  });

  it('formats payment lines by method and amount', () => {
    expect(
      paymentListLabel([
        { paymentMethodName: 'Efectivo', amount: 3000 },
        { paymentMethodName: 'Mercado Pago', amount: 2000 },
      ]),
    ).toBe('Efectivo: $3.000 · Mercado Pago: $2.000');
  });

  it('cobro sin factura por certificado vencido: tipo propio, patente y monto sin sumar pérdida', () => {
    const row = buildAuditRow(
      event({
        action: 'invoice.cert_expired',
        metadata: {
          origin: 'operational_exit',
          plate: 'AE123BG',
          ticketNumber: 1,
          chargedAmount: 4200,
          invoiceId: 'inv-1',
        },
      }),
    );

    expect(row.actionKind).toBe('invoice.cert_expired');
    expect(row.actionLabel).toBe('Cobro sin factura');
    expect(row.summary).toBe(
      'Cobro sin factura en AE123BG: certificado de ARCA vencido',
    );
    expect(row.plate).toBe('AE123BG');
    expect(row.impactAmount).toBeNull();
  });

  it('los eventos de ARCA sin vista propia muestran un nombre legible', () => {
    const row = buildAuditRow(
      event({ action: 'arca_account.certificate_expired', severity: 'warn' }),
    );

    expect(row.actionKind).toBe('other');
    expect(row.actionLabel).toBe('Certificado de ARCA vencido');
  });

  describe('reservas', () => {
    const reservation = (
      action: string,
      metadata: Record<string, unknown>,
      overrides: Partial<AuditEvent> = {},
    ) =>
      event({
        action,
        entityType: 'reservation',
        entityId: 'res-1',
        severity: 'info',
        metadata: {
          previousStatus: 'confirmed',
          vehiclePlate: 'AB123CD',
          entryAt: '2026-10-05T13:00:00.000Z',
          ...metadata,
        },
        ...overrides,
      });

    it.each([
      ['reservation.accepted', 'Reserva aceptada'],
      ['reservation.rejected', 'Reserva rechazada'],
      ['reservation.cancelled', 'Reserva cancelada'],
      ['reservation.refund_retried', 'Reembolso reintentado'],
      ['reservation.refund_confirmed', 'Reembolso confirmado'],
      ['reservation.refund_failed', 'Reembolso fallido'],
      ['reservation.late_payment_refunded', 'Pago tardío reembolsado'],
    ])(
      '%s se llama "%s" y no entra en la auditoría de pérdidas',
      (action, label) => {
        const row = buildAuditRow(reservation(action, { actorRole: 'owner' }));

        expect(row.actionLabel).toBe(label);
        expect(isOwnerAuditVisible(action)).toBe(false);
        expect(
          buildOwnerAuditRows([reservation(action, { actorRole: 'owner' })]),
        ).toHaveLength(0);
      },
    );

    it('entry.reservation_unlinked (6c): el dueño ve quién desvinculó y cuánto había pagado', () => {
      const row = buildAuditRow(
        event({
          id: 'unlink',
          action: 'entry.reservation_unlinked',
          entityType: 'entry',
          severity: 'warn',
          metadata: {
            actorRole: 'operator',
            plate: 'AB123CD',
            reservationCode: 'R-4F2K9A',
            prepaidAmount: 4500,
          },
        }),
      );
      expect(row.actionLabel).toBe('Reserva desvinculada en la caja');
      expect(row.plate).toBe('AB123CD');
      expect(row.summary).toBe(
        'Operador desvinculó la reserva R-4F2K9A de AB123CD: se cobra la estadía completa (había pagado $4.500)',
      );
      // Se cobra la estadía completa: no es pérdida.
      expect(isOwnerAuditVisible('entry.reservation_unlinked')).toBe(false);
    });

    it.each([
      ['owner', 'Dueño'],
      ['operator', 'Operador'],
      ['admin', 'Administrador'],
      ['driver', 'Conductor'],
      ['system', 'Sistema'],
    ])('el rol %s se muestra como %s', (role, label) => {
      const row = buildAuditRow(
        reservation('reservation.cancelled', { actorRole: role }),
      );
      expect(row.actorRole).toBe(label);
    });

    it('sin rol en la metadata muestra "-"', () => {
      const row = buildAuditRow(reservation('reservation.cancelled', {}));
      expect(row.actorRole).toBe('-');
    });

    it('cancelación del operador: actor, motivo, patente y monto reembolsado', () => {
      const row = buildAuditRow(
        reservation(
          'reservation.cancelled',
          {
            actorRole: 'operator',
            reason: 'Cierre por mantenimiento',
            refundArs: 9000,
            refundStatus: 'pending',
          },
          { actorName: 'Operador Once' },
        ),
      );

      expect(row.actorName).toBe('Operador Once');
      expect(row.actorRole).toBe('Operador');
      expect(row.summary).toBe(
        'Reserva de AB123CD cancelada por el estacionamiento (Operador)',
      );
      expect(row.plate).toBe('AB123CD');
      expect(row.reason).toBe('Cierre por mantenimiento');
      expect(row.moneyImpact).toBe('Reembolso $9.000');
      expect(row.impactAmount).toBeNull();
      expect(row.searchText).toContain('AB123CD');
      expect(metadataEntries(row)).toEqual(
        expect.arrayContaining([
          { key: 'Patente', value: 'AB123CD' },
          { key: 'Estado anterior', value: 'Confirmada' },
          { key: 'Motivo', value: 'Cierre por mantenimiento' },
          { key: 'Reembolso', value: '$9.000' },
          { key: 'Estado del reembolso', value: 'En curso' },
        ]),
      );
    });

    it('el timeout lo hace el sistema y el código se traduce a motivo', () => {
      const row = buildAuditRow(
        reservation(
          'reservation.rejected',
          {
            actorRole: 'system',
            reasonCode: 'approval_timeout',
            previousStatus: 'pending_approval',
            refundArs: 9000,
          },
          { actorName: null },
        ),
      );

      expect(row.actorName).toBe('Sistema');
      expect(row.actorRole).toBe('Sistema');
      expect(row.reason).toBe('Venció el plazo para responder');
      expect(row.summary).toBe('Sistema rechazó la reserva de AB123CD');
      expect(metadataEntries(row)).toContainEqual({
        key: 'Estado anterior',
        value: 'Esperando aprobación',
      });
    });

    it('el conductor que cancela aparece como Conductor', () => {
      const row = buildAuditRow(
        reservation('reservation.cancelled', { actorRole: 'driver' }),
      );
      expect(row.summary).toBe('Conductor canceló la reserva de AB123CD');
      expect(row.reason).toBe('-');
      expect(row.moneyImpact).toBe('-');
    });

    it('refund_failed muestra el error del reembolso', () => {
      const row = buildAuditRow(
        reservation(
          'reservation.refund_failed',
          {
            actorRole: 'owner',
            refundArs: 4500,
            refundStatus: 'failed',
            refundError: 'Sin saldo en la cuenta',
          },
          { severity: 'warn' },
        ),
      );
      expect(row.summary).toBe('No se pudo reembolsar la reserva de AB123CD');
      expect(metadataEntries(row)).toEqual(
        expect.arrayContaining([
          { key: 'Estado del reembolso', value: 'Falló' },
          { key: 'Error del reembolso', value: 'Sin saldo en la cuenta' },
        ]),
      );
    });
  });
});
