import { useId, useMemo, useRef, useState } from 'react';
import { Input } from '../../../../shared/components/ui/Input';
import { SuggestionList } from '../../../../shared/components/ui/SuggestionList';
import { useSuggestionNavigation } from '../../../../shared/components/ui/useSuggestionNavigation';
import type { ArcaTaxCondition } from '../../services/arca';
import type { Client } from '../../services/clients';
import type { InvoiceReceiver } from '../../services/invoices';
import { isValidArcaCuit, normalizeArcaCuit } from '../integraciones/arca/cuit';
import {
  describeTaxpayerLookup,
  formatCuit,
  consumerFinalLetter,
  type ReceiverChoice,
} from './invoiceUtils';
import type { InvoiceReceiverState } from './useInvoiceReceiver';

export const PLATE_CUITS_GROUP = 'Clientes de esta patente';
export const OTHER_CUITS_GROUP = 'Otros CUIT facturados';
const OTHER_CUITS_LIMIT = 8;

export type CuitOption = {
  cuit: string;
  label: string | null;
  group: typeof PLATE_CUITS_GROUP | typeof OTHER_CUITS_GROUP;
};

/**
 * Las opciones de CUIT: primero los clientes de la patente (el último
 * facturado arriba) y, debajo, los demás CUIT ya facturados de la sede. Con
 * texto, solo las que contienen esos dígitos. Gemelo de `cuitOptions` del
 * desktop.
 */
export function cuitOptions(
  plateClients: readonly Client[],
  receivers: readonly InvoiceReceiver[],
  query: string,
): CuitOption[] {
  const digits = normalizeArcaCuit(query);
  const matches = (cuit: string) => !digits || cuit.includes(digits);
  const seen = new Set<string>();
  const own: CuitOption[] = [];
  for (const client of plateClients) {
    if (!client.cuit || !isValidArcaCuit(client.cuit) || seen.has(client.cuit))
      continue;
    seen.add(client.cuit);
    if (matches(client.cuit))
      own.push({
        cuit: client.cuit,
        label: client.name,
        group: PLATE_CUITS_GROUP,
      });
  }
  const others: CuitOption[] = [];
  for (const receiver of receivers) {
    if (seen.has(receiver.cuit) || !matches(receiver.cuit)) continue;
    seen.add(receiver.cuit);
    others.push({
      cuit: receiver.cuit,
      label: receiver.razonSocial ?? null,
      group: OTHER_CUITS_GROUP,
    });
    if (others.length >= OTHER_CUITS_LIMIT) break;
  }
  return [...own, ...others];
}

const OPTIONS: readonly { value: ReceiverChoice; label: string }[] = [
  { value: 'final', label: 'Consumidor Final' },
  { value: 'cuit', label: 'Con CUIT' },
];

/**
 * A quién se factura: consumidor final o el CUIT del cliente. La letra no se
 * elige: con CUIT la decide el padrón de ARCA y se muestra antes de emitir.
 * Gemelo de `InvoiceReceiverChooser` del desktop.
 */
export function InvoiceReceiverChooser({
  receiver,
  emitter,
  disabled,
}: {
  receiver: InvoiceReceiverState;
  /** Condición IVA de la sede: decide la letra a consumidor final. */
  emitter: ArcaTaxCondition | null;
  disabled?: boolean;
}) {
  const listId = useId();
  const cuitRef = useRef<HTMLInputElement | null>(null);
  // Al abrir se muestran todas las opciones, aunque ya haya un CUIT
  // propuesto: lo que filtra es lo que se tipea después.
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const options = useMemo(
    () =>
      open
        ? cuitOptions(receiver.plateClients, receiver.suggestions, query)
        : [],
    [open, receiver.plateClients, receiver.suggestions, query],
  );
  const pick = (option: CuitOption) => {
    receiver.setCuit(option.cuit);
    setOpen(false);
  };
  const nav = useSuggestionNavigation({
    listId,
    items: options,
    open,
    onClose: () => setOpen(false),
    onSelect: pick,
    resetKey: query,
    // Enter sigue confirmando lo tipeado: elegir es con flechas o clic.
    autoHighlight: false,
  });
  const consumerLetter = consumerFinalLetter(emitter);
  const notice =
    receiver.choice === 'cuit' && !receiver.visibleCuitError
      ? describeTaxpayerLookup(receiver.lookup)
      : null;

  return (
    <div className="operation-invoice-receiver">
      <div
        className="operation-invoice-chips"
        role="radiogroup"
        aria-label="Receptor de la factura"
      >
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            className="operation-invoice-chip"
            aria-checked={receiver.choice === option.value}
            disabled={disabled}
            onClick={() => receiver.setChoice(option.value)}
          >
            {option.value === 'final'
              ? `${option.label} (Factura ${consumerLetter})`
              : option.label}
          </button>
        ))}
      </div>
      {receiver.resolvingSuggestion ? (
        <p className="operation-invoice-lookup" role="status">
          Consultando datos del pagador...
        </p>
      ) : null}
      {receiver.source === 'mercadopago' && receiver.choice === 'cuit' ? (
        <p className="operation-invoice-lookup">
          <small>Mercado Pago</small>
        </p>
      ) : null}
      {receiver.choice === 'cuit' ? (
        <>
          {/* `Input` no reenvía refs: la lista se ancla al <input> de adentro. */}
          <div
            ref={(element) => {
              cuitRef.current = element?.querySelector('input') ?? null;
            }}
          >
            <Input
              aria-label="CUIT del cliente"
              placeholder="CUIT del cliente (con o sin guiones)"
              inputMode="numeric"
              maxLength={13}
              autoComplete="off"
              autoFocus
              value={receiver.cuit}
              disabled={disabled}
              onChange={(e) => {
                receiver.setCuit(e.target.value);
                setQuery(e.target.value);
                setOpen(true);
              }}
              onFocus={() => {
                setQuery('');
                setOpen(true);
              }}
              onClick={() => setOpen(true)}
              onBlur={() => {
                setOpen(false);
                receiver.markTouched();
              }}
              onKeyDown={(event) => {
                if (nav.handleKeyDown(event)) return;
                if (
                  !open &&
                  (event.key === 'ArrowDown' || event.key === 'ArrowUp')
                ) {
                  event.preventDefault();
                  setQuery('');
                  setOpen(true);
                }
              }}
              {...nav.comboboxProps}
              error={receiver.visibleCuitError ?? undefined}
            />
          </div>
          <SuggestionList
            id={listId}
            ariaLabel="CUIT sugeridos"
            anchorRef={cuitRef}
            items={options}
            open={open && !disabled}
            highlightedIndex={nav.highlightedIndex}
            getKey={(option) => option.cuit}
            getGroup={(option) => option.group}
            renderItem={(option) => (
              <span className="cuit-suggestion">
                <span className="cuit-suggestion__name">
                  {option.label || 'Sin nombre'}
                </span>
                <span className="cuit-suggestion__cuit">
                  {formatCuit(option.cuit)}
                </span>
              </span>
            )}
            onSelect={pick}
          />
          {notice ? (
            <p
              className={`operation-invoice-lookup is-${notice.tone}`}
              role="status"
            >
              {notice.text}
              {notice.detail ? <small>{notice.detail}</small> : null}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
