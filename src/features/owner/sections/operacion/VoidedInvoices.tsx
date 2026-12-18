import { fmtMoney } from '../../../../shared/utils/fmt';
import type { Invoice } from '../../services/invoices';
import { voucherLabel } from './invoiceUtils';

const dateTime = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Argentina/Buenos_Aires',
      }).format(new Date(value))
    : '';

/**
 * Las facturas de la estadía que el dueño anuló con una nota de crédito.
 * Siguen existiendo en ARCA: se muestran tachadas, con la nota de crédito y el
 * motivo, para que se entienda por qué la estadía tiene otra factura.
 */
export function VoidedInvoices({
  invoices = [],
}: {
  invoices?: readonly Invoice[];
}) {
  if (invoices.length === 0) return null;
  return (
    <div className="voided-invoices">
      <h4 className="voided-invoices__title">Facturas anuladas</h4>
      <ul>
        {invoices.map((invoice) => (
          <li key={invoice.id} className="voided-invoice">
            <span className="voided-invoice__voucher operation-mono">
              {voucherLabel(invoice) ?? 'Factura'} ·{' '}
              {fmtMoney(invoice.impTotal)}
            </span>
            <span>
              Nota de crédito{' '}
              <span className="operation-mono">{invoice.creditNoteNumber}</span>
              {invoice.voidedAt ? ` · ${dateTime(invoice.voidedAt)}` : ''}
            </span>
            {invoice.voidReason ? (
              <span className="operation-muted">{invoice.voidReason}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
