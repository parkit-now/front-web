import type { components } from '../../../generated/api-types';
import { ApiError, apiRequest } from '../../../lib/api/client';
import { getSession } from '../../../lib/supabase/session';

export type Invoice = components['schemas']['InvoiceDto'];
export type InvoiceSummary = components['schemas']['InvoiceSummaryDto'];
export type InvoiceStatus = components['schemas']['InvoiceStatus'];
export type InvoiceBatchResult = components['schemas']['InvoiceBatchItemDto'];
export type Taxpayer = components['schemas']['TaxpayerDto'];
export type InvoiceReceiver = components['schemas']['InvoiceReceiverDto'];
export type InvoiceDocument = components['schemas']['InvoiceDocumentDto'];
export type InvoicePreview = components['schemas']['InvoicePreviewDto'];
type InvoiceChangesResponse =
  components['schemas']['InvoiceChangesResponseDto'];
type InvoiceBatchResponse = components['schemas']['InvoiceBatchResponseDto'];
type Entry = components['schemas']['EntryDto'];

const CHANGES_PAGE_SIZE = 500;
/** Tope del backend por request (`INVOICE_BATCH_MAX`). */
export const INVOICE_BATCH_MAX = 50;

async function bearer(): Promise<string> {
  const session = await getSession();
  if (!session) {
    throw new Error('No active session');
  }
  return session.access_token;
}

export async function getInvoiceReceiverSuggestion(
  tenantId: string,
  entryId: string,
  signal: AbortSignal,
): Promise<components['schemas']['InvoiceReceiverSuggestionDto']> {
  const token = await bearer();
  signal.throwIfAborted();
  return apiRequest({
    method: 'POST',
    path: `/tenants/${encodeURIComponent(tenantId)}/entries/${encodeURIComponent(entryId)}/invoice/receiver-suggestion`,
    body: {} satisfies components['schemas']['InvoiceReceiverSuggestionRequestDto'],
    bearer: token,
    signal,
  });
}

/**
 * Todas las facturas de la sede, por el feed de sync (el mismo que baja el
 * desktop). El Historial las une a las estadías del lado del cliente, igual
 * que los pagos.
 */
export async function listInvoices(tenantId: string): Promise<Invoice[]> {
  const token = await bearer();
  const all: Invoice[] = [];
  let afterSeq = 0;

  while (true) {
    const params = new URLSearchParams({
      afterSeq: String(afterSeq),
      limit: String(CHANGES_PAGE_SIZE),
    });
    const page = await apiRequest<InvoiceChangesResponse>({
      method: 'GET',
      path: `/tenants/${encodeURIComponent(tenantId)}/invoices/changes?${params.toString()}`,
      bearer: token,
    });

    const items = page.items ?? [];
    all.push(...items);
    if (items.length < CHANGES_PAGE_SIZE || page.maxSeq <= afterSeq) break;
    afterSeq = page.maxSeq;
  }

  return all;
}

/**
 * POST /tenants/:tenantId/entries/:entryId/invoice — emite (o reintenta) a
 * consumidor final o, con `receiverCuit`, identificada con ese CUIT (la letra
 * la decide el padrón). Que ARCA esté caída o rechace NO es un error HTTP:
 * vuelve en `status`/`errorCode` de la factura. Sí tiran los conflictos
 * (`INVOICE_ALREADY_ISSUED`, `INVOICE_IN_PROGRESS`, `INVOICE_NOT_INVOICEABLE`,
 * `ARCA_NOT_LINKED`).
 */
export async function issueInvoice(
  tenantId: string,
  entryId: string,
  receiverCuit?: string,
  expectedAmount?: number,
  arcaAccountId?: string,
): Promise<InvoiceSummary> {
  return apiRequest<InvoiceSummary>({
    method: 'POST',
    path: `/tenants/${encodeURIComponent(tenantId)}/entries/${encodeURIComponent(entryId)}/invoice`,
    body: {
      receiverCuit,
      expectedAmount,
      arcaAccountId,
    } satisfies components['schemas']['IssueInvoiceDto'],
    bearer: await bearer(),
  });
}

/**
 * Anula una factura emitida porque ya se hizo la nota de crédito en ARCA,
 * fuera de Parkit. No toca ARCA: libera la estadía para la factura nueva.
 * Solo el dueño.
 */
export async function voidInvoice(
  tenantId: string,
  invoice: Pick<Invoice, 'id' | 'version'>,
  input: { reason: string; creditNoteNumber: string },
): Promise<Invoice> {
  return apiRequest<Invoice>({
    method: 'POST',
    path: `/tenants/${encodeURIComponent(tenantId)}/invoices/${encodeURIComponent(invoice.id)}/void`,
    body: {
      reason: input.reason.trim(),
      creditNoteNumber: input.creditNoteNumber.trim(),
      expectedVersion: invoice.version,
    } satisfies components['schemas']['VoidInvoiceDto'],
    bearer: await bearer(),
  });
}

export async function getInvoicePreview(
  tenantId: string,
  entryId: string,
  arcaAccountId?: string,
): Promise<InvoicePreview> {
  return apiRequest<InvoicePreview>({
    method: 'GET',
    path: `/tenants/${encodeURIComponent(tenantId)}/entries/${encodeURIComponent(entryId)}/invoice/preview${arcaAccountId ? `?${new URLSearchParams({ arcaAccountId })}` : ''}`,
    bearer: await bearer(),
  });
}

/**
 * GET /tenants/:tenantId/arca/taxpayers/:cuit — qué factura sale con este
 * CUIT según el padrón de ARCA (con caché en el backend). 422
 * `ARCA_CUIT_INVALID`, 503 `ARCA_UNAVAILABLE`.
 */
export async function lookupTaxpayer(
  tenantId: string,
  cuit: string,
  arcaAccountId?: string,
): Promise<Taxpayer> {
  return apiRequest<Taxpayer>({
    method: 'GET',
    path: `/tenants/${encodeURIComponent(tenantId)}/arca/taxpayers/${encodeURIComponent(cuit)}${arcaAccountId ? `?${new URLSearchParams({ arcaAccountId })}` : ''}`,
    bearer: await bearer(),
  });
}

/** GET /tenants/:tenantId/invoice-receivers — CUIT ya facturados en la sede. */
export async function listInvoiceReceivers(
  tenantId: string,
): Promise<InvoiceReceiver[]> {
  return apiRequest<InvoiceReceiver[]>({
    method: 'GET',
    path: `/tenants/${encodeURIComponent(tenantId)}/invoice-receivers?limit=20`,
    bearer: await bearer(),
  });
}

/**
 * POST /tenants/:tenantId/invoices/batch, de a `INVOICE_BATCH_MAX` por
 * request y en orden: devuelve el resultado de cada estadía.
 */
export async function issueInvoiceBatch(
  tenantId: string,
  entryIds: readonly string[],
  arcaAccountId?: string,
): Promise<InvoiceBatchResult[]> {
  const token = await bearer();
  const results: InvoiceBatchResult[] = [];
  for (let start = 0; start < entryIds.length; start += INVOICE_BATCH_MAX) {
    const page = await apiRequest<InvoiceBatchResponse>({
      method: 'POST',
      path: `/tenants/${encodeURIComponent(tenantId)}/invoices/batch`,
      body: {
        entryIds: entryIds.slice(start, start + INVOICE_BATCH_MAX),
        arcaAccountId,
      },
      bearer: token,
    });
    results.push(...page.results);
  }
  return results;
}

// El endpoint batch no acepta expectedAmount; cada POST individual respeta el importe confirmado.
export async function issueConfirmedInvoiceBatch(
  tenantId: string,
  entries: readonly { entryId: string; expectedAmount: number }[],
  arcaAccountId?: string,
): Promise<InvoiceBatchResult[]> {
  const results: InvoiceBatchResult[] = [];
  for (const [index, entry] of entries.entries()) {
    let errorCode: string | null;
    try {
      const invoice = await issueInvoice(
        tenantId,
        entry.entryId,
        undefined,
        entry.expectedAmount,
        arcaAccountId,
      );
      errorCode =
        invoice.status === 'issued'
          ? null
          : (invoice.errorCode ?? 'INTERNAL_ERROR');
      results.push({ entryId: entry.entryId, invoice, errorCode });
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        ![404, 409, 422].includes(error.status) ||
        !error.problem?.code
      ) {
        throw error;
      }
      errorCode = error.problem.code;
      results.push({ entryId: entry.entryId, invoice: null, errorCode });
    }
    if (errorCode === 'ARCA_UNAVAILABLE') {
      results.push(
        ...entries.slice(index + 1).map((remaining) => ({
          entryId: remaining.entryId,
          invoice: null,
          errorCode,
        })),
      );
      break;
    }
  }
  return results;
}

/**
 * GET /tenants/:tenantId/invoices/:invoiceId/document — los datos del
 * comprobante para imprimirlo (`invoiceDocument.ts`). 409 `INVOICE_NOT_ISSUED`
 * si todavía no tiene CAE.
 */
export async function getInvoiceDocument(
  tenantId: string,
  invoiceId: string,
): Promise<InvoiceDocument> {
  return apiRequest<InvoiceDocument>({
    method: 'GET',
    path: `/tenants/${encodeURIComponent(tenantId)}/invoices/${encodeURIComponent(invoiceId)}/document`,
    bearer: await bearer(),
  });
}

/**
 * Checkbox «Facturada» de las playas sin ARCA: PATCH de la corrección con
 * optimistic locking (`expectedVersion`). Se permite aunque la caja esté
 * cerrada.
 */
export async function setEntryManuallyInvoiced(
  tenantId: string,
  entry: Pick<Entry, 'id' | 'version'>,
  manuallyInvoiced: boolean,
): Promise<Entry> {
  return apiRequest<Entry>({
    method: 'PATCH',
    path: `/tenants/${encodeURIComponent(tenantId)}/entries/${encodeURIComponent(entry.id)}/correction?expectedVersion=${entry.version}`,
    body: { manuallyInvoiced },
    bearer: await bearer(),
  });
}

export async function setEntryManualInvoiceNumber(
  tenantId: string,
  entry: Pick<Entry, 'id' | 'version'>,
  manualInvoiceNumber: string,
): Promise<Entry> {
  return apiRequest<Entry>({
    method: 'PATCH',
    path: `/tenants/${encodeURIComponent(tenantId)}/entries/${encodeURIComponent(entry.id)}/correction?expectedVersion=${entry.version}`,
    body: { manualInvoiceNumber },
    bearer: await bearer(),
  });
}

export async function setEntryExternalInvoice(
  tenantId: string,
  entry: Pick<Entry, 'id' | 'version'>,
  details:
    | ({
        manualInvoiceType: 'A' | 'B' | 'C';
        manualInvoicePointOfSale: string;
        manualInvoiceNumber: string;
      } & Pick<
        components['schemas']['CorrectEntryDto'],
        | 'manualInvoiceArcaAccountId'
        | 'manualInvoiceIssuerCuit'
        | 'manualInvoiceIssuerName'
      >)
    | null,
): Promise<Entry> {
  const body: components['schemas']['CorrectEntryDto'] = details
    ? { manuallyInvoiced: true, ...details }
    : { manuallyInvoiced: false };
  return apiRequest<Entry>({
    method: 'PATCH',
    path: `/tenants/${encodeURIComponent(tenantId)}/entries/${encodeURIComponent(entry.id)}/correction?expectedVersion=${entry.version}`,
    body,
    bearer: await bearer(),
  });
}
