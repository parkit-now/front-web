import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { createVehicleSearchModes, DataTable } from '../../../data-table';
import { PlateCell } from '../../../data-table/components/PlateCell';
import { Button } from '../../../../shared/components/ui/Button';
import { Input } from '../../../../shared/components/ui/Input';
import { Modal } from '../../../../shared/components/ui/Modal';
import { ConfirmDialog } from '../../../../shared/components/ui/ConfirmDialog';
import { useCurrentUserId } from '../../../../lib/supabase/useCurrentUserId';
import { useToast } from '../../../../lib/notifications/ToastProvider';
import { translateApiError } from '../../../../lib/api/translate';
import { generateUuidV7 } from '../../../../shared/utils/uuid';
import { useSucursal } from '../../context/SucursalContext';
import {
  createClient,
  deleteClient,
  listClients,
  updateClient,
  type Client,
} from '../../services/clients';
import { lookupTaxpayer } from '../../services/invoices';
import { formatCuit } from '../operacion/invoiceUtils';
import { normalizeArcaCuit } from '../integraciones/arca/cuit';
import {
  clientWithCuit,
  draftFromClient,
  emptyDraft,
  planPlateSave,
  validatePlateForm,
  type PlateClientDraft,
  type PlateSaveOp,
} from './plateClientForm';
import {
  clientsForPlate,
  groupClientsByPlate,
  type PlateClientGroup,
} from './plateClients';
import './clientes.css';

const SEARCH_MODES = createVehicleSearchModes<PlateClientGroup>({
  plate: (row) => row.plate,
  fields: [
    { id: 'name', label: 'Nombre', searchableKeys: ['names'] },
    { id: 'cuit', label: 'CUIT', searchableKeys: ['cuits'] },
    { id: 'email', label: 'Email', searchableKeys: ['emails'] },
    { id: 'phone', label: 'Teléfono', searchableKeys: ['phones'] },
  ],
});
const FIELD_LABELS = {
  cuit: 'CUIT',
  name: 'Nombre',
  email: 'Email',
  phone: 'Teléfono',
} as const;
const normalizePlate = (value: string) =>
  value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
const dateLabel = (value: string) =>
  value
    ? new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(value))
    : '—';

/** Una línea por cliente de la patente, alineadas entre columnas. */
function Stack({
  clients,
  value,
}: {
  clients: readonly Client[];
  value: (client: Client) => ReactNode;
}) {
  return (
    <div className="client-stack">
      {clients.map((client) => (
        <span key={client.id}>{value(client) || '—'}</span>
      ))}
    </div>
  );
}

async function runOps(tenantId: string, ops: readonly PlateSaveOp[]) {
  // De a una: cada mutación lleva su propia versión (control de concurrencia).
  for (const op of ops) {
    if (op.kind === 'create')
      await createClient(tenantId, { ...op.body, id: generateUuidV7() });
    else if (op.kind === 'update')
      await updateClient(tenantId, op.row, op.body);
    else await deleteClient(tenantId, op.row);
  }
}

export function ClientesPage() {
  const { sucursalId, sucursal } = useSucursal();
  if (!sucursalId || sucursal?.role !== 'owner') return null;
  return <ClientesTenantPage key={sucursalId} tenantId={sucursalId} />;
}

/**
 * Clientes: una fila por patente con sus clientes. Una patente puede tener
 * varios (un auto compartido), cada uno con su CUIT, nombre y contacto.
 * Facturar a un CUIT nuevo lo agrega solo; acá el dueño los edita, agrega o
 * quita. Gemelo de `PlateClientsPanel.tsx` del desktop.
 */
function ClientesTenantPage({ tenantId }: { tenantId: string }) {
  const userId = useCurrentUserId();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ['clients', tenantId], [tenantId]);
  const list = useQuery({ queryKey, queryFn: () => listClients(tenantId) });
  const clients = useMemo(
    () => (list.data ?? []).filter((client) => !client.deletedAt),
    [list.data],
  );
  const groups = useMemo(() => groupClientsByPlate(clients), [clients]);

  const [open, setOpen] = useState(false);
  /** La patente que se edita; `null` al agregar una. */
  const [editing, setEditing] = useState<string | null>(null);
  const [plate, setPlate] = useState('');
  const [drafts, setDrafts] = useState<PlateClientDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<PlateClientGroup | null>(null);

  const begin = useCallback((group?: PlateClientGroup) => {
    setEditing(group?.plate ?? null);
    setPlate(group?.plate ?? '');
    setDrafts(
      group
        ? group.clients.map((client) => draftFromClient(client))
        : [emptyDraft()],
    );
    setError(null);
    setOpen(true);
  }, []);

  const updateDraft = (key: string, patch: Partial<PlateClientDraft>) =>
    setDrafts((current) =>
      current.map((draft) =>
        draft.key === key ? { ...draft, ...patch } : draft,
      ),
    );

  /**
   * Al salir del CUIT: si ya es cliente (de otra patente) se usa esa ficha; si
   * no, se busca el nombre en ARCA.
   */
  const resolveCuit = (draft: PlateClientDraft) => {
    const cuit = normalizeArcaCuit(draft.cuit);
    if (cuit.length !== 11) return;
    const existing = clientWithCuit(clients, cuit);
    if (existing && !draft.clientId) {
      updateDraft(draft.key, {
        clientId: existing.id,
        name: draft.name || existing.name || '',
        email: draft.email || existing.email || '',
        phone: draft.phone || existing.phone || '',
      });
      return;
    }
    if (draft.name.trim()) return;
    void lookupTaxpayer(tenantId, cuit)
      .then((result) => {
        if (!result.identified || !result.razonSocial) return;
        setDrafts((current) =>
          current.map((item) =>
            item.key === draft.key &&
            !item.name.trim() &&
            normalizeArcaCuit(item.cuit) === cuit
              ? { ...item, name: result.razonSocial ?? '', nameAutomatic: true }
              : item,
          ),
        );
      })
      .catch(() => undefined);
  };

  const execute = async (ops: readonly PlateSaveOp[]) => {
    setBusy(true);
    try {
      await runOps(tenantId, ops);
      return true;
    } catch (caught) {
      showToast({ message: translateApiError(caught), kind: 'error' });
      return false;
    } finally {
      setBusy(false);
      // También tras un error: puede haber quedado aplicada una parte.
      void queryClient.invalidateQueries({ queryKey });
    }
  };

  const save = async () => {
    if (busy) return;
    const problem = validatePlateForm(plate, drafts);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const ops = planPlateSave({
      plate: normalizePlate(plate),
      drafts,
      original: editing ? clientsForPlate(clients, editing) : [],
      clients,
    });
    if (await execute(ops)) setOpen(false);
  };

  const columns = useMemo<ColumnDef<PlateClientGroup>[]>(
    () => [
      {
        accessorKey: 'plate',
        header: 'Patente',
        size: 150,
        cell: ({ row }) => <PlateCell plate={row.original.plate} />,
      },
      {
        id: 'names',
        accessorKey: 'names',
        header: 'Clientes',
        size: 260,
        cell: ({ row }) => (
          <Stack
            clients={row.original.clients}
            value={(client) => (
              <>
                {client.name || 'Sin nombre'}
                {client.cuit ? (
                  <span className="client-stack__cuit">
                    {formatCuit(client.cuit)}
                  </span>
                ) : null}
              </>
            )}
          />
        ),
      },
      {
        id: 'emails',
        accessorKey: 'emails',
        header: 'Email',
        cell: ({ row }) => (
          <Stack
            clients={row.original.clients}
            value={(client) => client.email}
          />
        ),
      },
      {
        id: 'phones',
        accessorKey: 'phones',
        header: 'Teléfono',
        cell: ({ row }) => (
          <Stack
            clients={row.original.clients}
            value={(client) => client.phone}
          />
        ),
      },
      {
        accessorKey: 'updatedAt',
        header: 'Actualización',
        filterFn: 'dateRange',
        cell: ({ row }) => dateLabel(row.original.updatedAt),
      },
      {
        id: 'actions',
        header: 'Acciones',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="client-actions">
            <Button
              size="sm"
              variant="ghost"
              icon={<Pencil size={16} />}
              title="Editar clientes de la patente"
              aria-label={`Editar clientes de ${row.original.plate}`}
              onClick={() => begin(row.original)}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash2 size={16} />}
              title="Quitar la patente de sus clientes"
              aria-label={`Quitar ${row.original.plate} de sus clientes`}
              onClick={() => setDeleting(row.original)}
            />
          </div>
        ),
      },
    ],
    [begin],
  );

  const sharedNotice = (draft: PlateClientDraft): string | null => {
    if (!draft.clientId) return null;
    const client = clients.find((row) => row.id === draft.clientId);
    const others =
      client?.plates.filter(
        (item) => item !== normalizePlate(plate) && item !== editing,
      ) ?? [];
    return others.length
      ? `También es cliente de ${others.join(', ')}: sus datos se comparten.`
      : null;
  };

  return (
    <>
      <DataTable
        data={groups}
        columns={columns}
        title="Clientes"
        isLoading={list.isLoading}
        emptyMessage={
          list.isError
            ? 'No pudimos cargar los clientes.'
            : 'No hay clientes registrados.'
        }
        searchPlaceholder="Buscar por patente, nombre, CUIT o contacto..."
        searchableKeys={['plate', 'names', 'cuits', 'emails', 'phones']}
        searchModes={SEARCH_MODES}
        filterableColumns={['plate', 'names', 'emails', 'phones', 'updatedAt']}
        getRowId={(row) => row.plate}
        initialPageSize={10}
        templateScope={
          userId ? { tenantId, userId, tableKey: 'clients' } : undefined
        }
        onRefresh={() => void list.refetch()}
        refreshDisabled={list.isFetching || busy}
        headerAction={
          <Button size="sm" icon={<Plus size={17} />} onClick={() => begin()}>
            Agregar patente
          </Button>
        }
      />
      <Modal
        open={open}
        title={editing ? `Patente ${editing}` : 'Agregar patente'}
        width={680}
        bodyStyle={{ padding: '24px 28px' }}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        footer={
          <Button loading={busy} onClick={() => void save()}>
            Guardar
          </Button>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Input
            id="plate-clients-plate"
            label="Patente"
            value={plate}
            maxLength={30}
            readOnly={Boolean(editing)}
            autoFocus={!editing}
            autoComplete="off"
            onChange={(event) => setPlate(event.target.value.toUpperCase())}
          />
          <p className="client-plate-hint">
            Un auto compartido puede tener varios clientes. Se factura por
            defecto al último CUIT facturado; al facturar a uno nuevo, se agrega
            solo.
          </p>
          <ol className="plate-client-list">
            {drafts.map((draft, index) => {
              const notice = sharedNotice(draft);
              return (
                <li key={draft.key} className="plate-client-card">
                  <div className="plate-client-card__header">
                    <span className="pk-label">Cliente {index + 1}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<X size={16} />}
                      title="Quitar cliente de la patente"
                      aria-label={`Quitar cliente ${index + 1}`}
                      disabled={busy}
                      onClick={() =>
                        setDrafts((current) =>
                          current.filter((item) => item.key !== draft.key),
                        )
                      }
                    />
                  </div>
                  <div className="client-form">
                    {(['cuit', 'name', 'email', 'phone'] as const).map(
                      (key) => (
                        <Input
                          key={key}
                          id={`plate-client-${draft.key}-${key}`}
                          label={FIELD_LABELS[key]}
                          type={
                            key === 'email'
                              ? 'email'
                              : key === 'phone'
                                ? 'tel'
                                : 'text'
                          }
                          inputMode={key === 'cuit' ? 'numeric' : undefined}
                          autoComplete="off"
                          value={draft[key]}
                          onChange={(event) =>
                            updateDraft(draft.key, {
                              [key]: event.target.value,
                              ...(key === 'name' && { nameAutomatic: false }),
                            })
                          }
                          onBlur={
                            key === 'cuit'
                              ? () => resolveCuit(draft)
                              : undefined
                          }
                        />
                      ),
                    )}
                  </div>
                  {notice ? (
                    <p className="client-plate-hint">{notice}</p>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus size={16} />}
            disabled={busy}
            onClick={() => setDrafts((current) => [...current, emptyDraft()])}
          >
            Agregar CUIT
          </Button>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" hidden />
        </form>
      </Modal>
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Quitar patente"
        message={`¿Quitar ${deleting?.plate ?? 'la patente'} de sus ${deleting?.clients.length ?? 0} cliente(s)? Los que no tengan otra patente se eliminan y sus contactos no aparecerán al facturar.`}
        confirmLabel="Quitar"
        destructive
        loading={busy}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          void execute(
            planPlateSave({
              plate: deleting.plate,
              drafts: [],
              original: deleting.clients,
              clients,
            }),
          ).then((done) => {
            if (done) setDeleting(null);
          });
        }}
      />
    </>
  );
}
