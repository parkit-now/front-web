import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { translateApiError } from '../../../../lib/api/translate';
import { useToast } from '../../../../lib/notifications/ToastProvider';
import { Button } from '../../../../shared/components/ui/Button';
import { Input } from '../../../../shared/components/ui/Input';
import { Modal } from '../../../../shared/components/ui/Modal';
import { voidInvoice, type Invoice } from '../../services/invoices';
import { formatVoucherNumber, voucherLabel } from './invoiceUtils';

/** Solo los dígitos: `0003-00000123` y `000300000123` valen lo mismo. */
const digits = (value: string) => value.replace(/\D/g, '');

/**
 * Anular una factura emitida porque el dueño ya hizo la nota de crédito en
 * ARCA. Es excepcional y a propósito tiene fricción: aviso de que Parkit no
 * toca ARCA, número de la nota de crédito, motivo y el número de la factura
 * tipeado para confirmar.
 */
export function VoidInvoiceDialog({
  open,
  tenantId,
  invoice,
  onClose,
  onVoided,
}: {
  open: boolean;
  tenantId: string;
  invoice: Invoice;
  onClose: () => void;
  onVoided: (voided: Invoice) => void | Promise<void>;
}) {
  const { showToast } = useToast();
  const [creditNote, setCreditNote] = useState('');
  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCreditNote('');
    setReason('');
    setConfirmText('');
  }, [open, invoice.id]);

  const number = formatVoucherNumber(invoice.ptoVta, invoice.cbteNro) ?? '';
  const label = voucherLabel(invoice) ?? number;
  const confirmed = number !== '' && digits(confirmText) === digits(number);
  const ready = confirmed && creditNote.trim() !== '' && reason.trim() !== '';

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const voided = await voidInvoice(tenantId, invoice, {
        reason,
        creditNoteNumber: creditNote,
      });
      showToast({
        message: `Factura ${label} anulada. Ya podés registrar o emitir la nueva.`,
        kind: 'success',
      });
      await onVoided(voided);
    } catch (error) {
      showToast({
        message: translateApiError(error, { endpoint: 'invoices.void' }),
        kind: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Anular factura con nota de crédito"
      width={560}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={!ready}
            onClick={() => void submit()}
          >
            Anular factura
          </Button>
        </>
      }
    >
      <form
        className="void-invoice-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="void-invoice-warning" role="alert">
          <AlertTriangle size={20} aria-hidden="true" />
          <div>
            <strong>Esto no anula la factura en ARCA.</strong>
            <p>
              Hacelo solo si ya emitiste la nota de crédito en ARCA. Parkit
              marca la factura {label} como anulada y deja la estadía libre para
              registrar o emitir la nueva. Queda registrado quién la anuló y por
              qué.
            </p>
          </div>
        </div>
        <Input
          id="void-invoice-credit-note"
          label="Número de la nota de crédito"
          placeholder="Ej. 0003-00000045"
          value={creditNote}
          maxLength={40}
          autoComplete="off"
          required
          onChange={(event) => setCreditNote(event.target.value)}
        />
        <Input
          id="void-invoice-reason"
          label="Motivo"
          placeholder="Ej. Se facturó 143.000 en vez de 14.000"
          value={reason}
          maxLength={500}
          autoComplete="off"
          required
          onChange={(event) => setReason(event.target.value)}
        />
        <Input
          id="void-invoice-confirm"
          label={`Para confirmar, escribí el número de la factura: ${number}`}
          value={confirmText}
          maxLength={20}
          autoComplete="off"
          inputMode="numeric"
          onChange={(event) => setConfirmText(event.target.value)}
        />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
