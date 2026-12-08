import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Badge } from '../../../../shared/components/ui/Badge';
import { Button } from '../../../../shared/components/ui/Button';
import { ConfirmDialog } from '../../../../shared/components/ui/ConfirmDialog';
import {
  IconPencil,
  IconPlus,
  IconPower,
  IconTrash,
} from '../../../../shared/components/icons';
import { DataTable } from '../../../../features/data-table';
import { dateTimeSorting } from '../../../../features/data-table/utils';
import { useToast } from '../../../../lib/notifications/ToastProvider';
import { ApiError } from '../../../../lib/api/client';
import {
  translateApiError,
  type EndpointKey,
} from '../../../../lib/api/translate';
import { useCurrentUserId } from '../../../../lib/supabase/useCurrentUserId';
import { fmtDateTimeAr, fmtMoney } from '../../../../shared/utils/fmt';
import { generateUuidV7 } from '../../../../shared/utils/uuid';
import { useSucursal } from '../../context/SucursalContext';
import {
  createRate,
  deleteRate,
  listOpenEntriesByRate,
  listRates,
  updateRate,
  type Rate,
  type UpdateRateInput,
} from '../../services/rates';
import { RateFormModal } from './RateFormModal';
import {
  diffRateUpdate,
  hasPriceChange,
  priceDiffRows,
  type RateFormPayload,
} from './validation';
import { RatePropagationDialog } from './RatePropagationDialog';

/**
 * El optimistic locking del backend devuelve 409 cuando la `version` que
 * mandamos quedó vieja. No reintentamos solo: reintentar pisaría el cambio de
 * la otra persona, que es justo lo que el control de versión evita.
 */
const CONFLICT_MESSAGE =
  'La tarifa fue modificada por otra persona. Actualizamos la lista, revisá los datos y volvé a intentar.';

type RateConfirmAction = {
  kind: 'activate' | 'deactivate' | 'delete';
  rate: Rate;
};

function rateStatus(rate: Rate): 'Activa' | 'Inactiva' {
  return rate.isActive ? 'Activa' : 'Inactiva';
}

export function TarifasPage() {
  const { showToast } = useToast();
  const { sucursalId, sucursal } = useSucursal();
  const userId = useCurrentUserId();
  const queryClient = useQueryClient();

  // El ABM es de los dueños del estacionamiento. SucursalContext ya fuerza
  // `role: 'owner'` para el admin global, así que el bypass entra por acá.
  const canManage = sucursal?.role === 'owner';

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Rate | null>(null);
  /** La pregunta pendiente sobre los autos que están adentro. */
  const [propagation, setPropagation] = useState<{
    rate: Rate;
    body: UpdateRateInput;
    openEntries: number;
    rows: { label: string; before: number; after: number }[];
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<RateConfirmAction | null>(
    null,
  );

  // El editor y el diálogo guardan una foto de la tarifa (id y version) del
  // estacionamiento activo. Si se cambia de estacionamiento con alguno abierto,
  // esa foto queda apuntando a otra playa: la validación compara contra tarifas
  // ajenas y el guardado saldría contra el tenant equivocado. Se descartan.
  useEffect(() => {
    setFormOpen(false);
    setEditing(null);
    setConfirmAction(null);
  }, [sucursalId]);

  const queryKey = ['rates', sucursalId, { includeInactive: true }];
  const listQuery = useQuery({
    queryKey,
    // El ABM tiene que ver también las inactivas para poder reactivarlas.
    queryFn: () => listRates(sucursalId, true),
    enabled: Boolean(sucursalId),
  });
  const rates = useMemo(() => listQuery.data ?? [], [listQuery.data]);

  /**
   * Cuántos autos hay adentro con cada tarifa.
   *
   * Va EN PARALELO al listado y no al abrir el formulario, así editar una
   * tarifa no espera un request más. Con 30 s de `staleTime` alcanza: el dato
   * sólo decide si se muestra la pregunta, y el servidor es igual la autoridad
   * sobre a qué estadías alcanza.
   */
  const openEntriesQuery = useQuery({
    queryKey: ['rates', 'open-entries', sucursalId],
    queryFn: () => listOpenEntriesByRate(sucursalId),
    enabled: Boolean(sucursalId),
    staleTime: 30_000,
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({
      queryKey: ['rates', 'open-entries', sucursalId],
    });
  }

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
  }

  function onError(error: unknown, endpoint: EndpointKey) {
    if (error instanceof ApiError && error.status === 409) {
      // `editing` y `confirmAction.rate` son fotos congeladas de la fila: si
      // dejáramos el modal abierto, el próximo intento repetiría la `version`
      // vieja y volvería a chocar.
      closeForm();
      setConfirmAction(null);
      invalidate();
      showToast({ message: CONFLICT_MESSAGE, kind: 'error' });
      return;
    }
    showToast({
      message: translateApiError(error, { endpoint }),
      kind: 'error',
    });
  }

  const saveMutation = useMutation({
    mutationFn: (
      vars:
        | { kind: 'create'; payload: RateFormPayload }
        | { kind: 'update'; rate: Rate; body: UpdateRateInput },
    ) =>
      vars.kind === 'create'
        ? createRate(sucursalId, { id: generateUuidV7(), ...vars.payload })
        : updateRate(sucursalId, vars.rate.id, vars.rate.version, vars.body),
    onSuccess: (_result, vars) => {
      closeForm();
      invalidate();
      showToast({
        message:
          vars.kind === 'create' ? 'Tarifa creada.' : 'Tarifa actualizada.',
        kind: 'success',
      });
    },
    onError: (error, vars) =>
      onError(error, vars.kind === 'create' ? 'rates.create' : 'rates.update'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ rate, isActive }: { rate: Rate; isActive: boolean }) =>
      updateRate(sucursalId, rate.id, rate.version, { isActive }),
    onSuccess: (_result, vars) => {
      setConfirmAction(null);
      invalidate();
      showToast({
        message: vars.isActive ? 'Tarifa reactivada.' : 'Tarifa desactivada.',
        kind: 'success',
      });
    },
    onError: (error) => onError(error, 'rates.update'),
  });

  const deleteMutation = useMutation({
    mutationFn: (rate: Rate) => deleteRate(sucursalId, rate.id, rate.version),
    onSuccess: () => {
      setConfirmAction(null);
      invalidate();
      showToast({ message: 'Tarifa eliminada.', kind: 'success' });
    },
    onError: (error) => onError(error, 'rates.delete'),
  });

  const isBusy =
    saveMutation.isPending ||
    toggleMutation.isPending ||
    deleteMutation.isPending;

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(rate: Rate) {
    setEditing(rate);
    setFormOpen(true);
  }

  function handleFormSubmit(payload: RateFormPayload) {
    if (!editing) {
      saveMutation.mutate({ kind: 'create', payload });
      return;
    }
    const body = diffRateUpdate(payload, editing);
    if (Object.keys(body).length === 0) {
      showToast({ message: 'No hay cambios para guardar.', kind: 'info' });
      return;
    }

    // ¿Hay autos adentro a los que esto les cambiaría el precio?
    //
    // El conteo puede estar hasta 30 s desactualizado, y está bien: si decía 0
    // y ahora hay uno, no se pregunta y el flag queda en false, o sea que el
    // auto conserva el precio de entrada — el comportamiento de siempre. Falla
    // del lado seguro, y el servidor es igual la autoridad sobre a quiénes
    // alcanza.
    const openEntries = hasPriceChange(body)
      ? (openEntriesQuery.data?.counts.find((c) => c.rateId === editing.id)
          ?.openEntries ?? 0)
      : 0;

    if (openEntries > 0) {
      setPropagation({
        rate: editing,
        body,
        openEntries,
        rows: priceDiffRows(body, editing),
      });
      return;
    }

    saveMutation.mutate({ kind: 'update', rate: editing, body });
  }

  function answerPropagation(apply: boolean) {
    if (!propagation) return;
    saveMutation.mutate({
      kind: 'update',
      rate: propagation.rate,
      body: apply
        ? { ...propagation.body, applyToOpenEntries: true }
        : propagation.body,
    });
    setPropagation(null);
  }

  function handleConfirm() {
    if (!confirmAction) return;
    const { kind, rate } = confirmAction;
    if (kind === 'delete') {
      deleteMutation.mutate(rate);
      return;
    }
    toggleMutation.mutate({ rate, isActive: kind === 'activate' });
  }

  const columns = useMemo<ColumnDef<Rate, unknown>[]>(() => {
    const base: ColumnDef<Rate, unknown>[] = [
      {
        id: 'shortcutNumber',
        header: '#',
        accessorKey: 'shortcutNumber',
        size: 56,
        cell: ({ row }) =>
          row.original.shortcutNumber != null ? (
            <Badge variant="brand">{row.original.shortcutNumber}</Badge>
          ) : (
            <span style={{ color: 'var(--text-3)' }}>—</span>
          ),
      },
      {
        id: 'name',
        header: 'Nombre',
        accessorKey: 'name',
        size: 220,
        cell: ({ row }) => (
          <span
            style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}
          >
            {row.original.name}
          </span>
        ),
      },
      {
        id: 'fractionPriceArs',
        header: 'Fracción',
        accessorKey: 'fractionPriceArs',
        size: 140,
        cell: ({ row }) => fmtMoney(row.original.fractionPriceArs),
      },
      {
        id: 'hourPriceArs',
        header: 'Hora',
        accessorKey: 'hourPriceArs',
        size: 130,
        cell: ({ row }) => fmtMoney(row.original.hourPriceArs),
      },
      {
        id: 'mediaEstadiaPriceArs',
        header: 'Media estadía',
        accessorKey: 'mediaEstadiaPriceArs',
        size: 150,
        cell: ({ row }) => fmtMoney(row.original.mediaEstadiaPriceArs),
      },
      {
        id: 'stayPriceArs',
        header: 'Estadía',
        accessorKey: 'stayPriceArs',
        size: 140,
        cell: ({ row }) => fmtMoney(row.original.stayPriceArs),
      },
      {
        id: 'status',
        header: 'Estado',
        accessorFn: (rate) => rateStatus(rate),
        size: 120,
        cell: ({ row }) => (
          <Badge variant={row.original.isActive ? 'ok' : 'default'}>
            {rateStatus(row.original)}
          </Badge>
        ),
      },
      {
        id: 'updatedAt',
        header: 'Actualizada',
        accessorKey: 'updatedAt',
        sortingFn: dateTimeSorting((row) => row.updatedAt),
        size: 170,
        cell: ({ row }) => (
          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
            {fmtDateTimeAr(row.original.updatedAt)}
          </span>
        ),
      },
    ];

    if (!canManage) return base;

    return [
      ...base,
      {
        id: 'actions',
        header: () => <div style={{ textAlign: 'center' }}>Acciones</div>,
        size: 220,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const rate = row.original;
          const inactive = !rate.isActive;
          return (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              <button
                type="button"
                className="pk-btn pk-btn-ghost pk-btn-icon"
                title="Editar tarifa"
                aria-label={`Editar ${rate.name}`}
                disabled={isBusy}
                onClick={() => openEdit(rate)}
              >
                <IconPencil size={16} />
              </button>
              <button
                type="button"
                className="pk-btn pk-btn-ghost pk-btn-icon"
                title={inactive ? 'Reactivar tarifa' : 'Desactivar tarifa'}
                aria-label={`${inactive ? 'Reactivar' : 'Desactivar'} ${rate.name}`}
                disabled={isBusy}
                onClick={() =>
                  setConfirmAction({
                    kind: inactive ? 'activate' : 'deactivate',
                    rate,
                  })
                }
              >
                <IconPower size={16} />
              </button>
              <button
                type="button"
                className="pk-btn pk-btn-ghost pk-btn-icon"
                title="Eliminar tarifa"
                aria-label={`Eliminar ${rate.name}`}
                style={{ color: 'var(--err-text)' }}
                disabled={isBusy}
                onClick={() => setConfirmAction({ kind: 'delete', rate })}
              >
                <IconTrash size={16} />
              </button>
            </div>
          );
        },
      },
    ];
  }, [canManage, isBusy]);

  const confirmCopy = confirmAction
    ? {
        activate: {
          title: `Reactivar "${confirmAction.rate.name}"`,
          message: 'La tarifa volverá a estar disponible para operar.',
          confirmLabel: 'Reactivar',
          destructive: false,
        },
        deactivate: {
          title: `Desactivar "${confirmAction.rate.name}"`,
          message:
            'La tarifa quedará oculta de la operación activa. Si se usa para reservas, se pausarán las categorías asociadas. Las reservas existentes conservarán sus precios. Podés volver a activarla desde la tabla.',
          confirmLabel: 'Desactivar',
          destructive: false,
        },
        delete: {
          title: `Eliminar "${confirmAction.rate.name}"`,
          message:
            'Esta acción es permanente e irreversible. Si la tarifa se usa para reservas, se pausarán las categorías asociadas hasta que les asignes otra tarifa. Las reservas existentes conservarán sus precios.',
          confirmLabel: 'Eliminar',
          destructive: true,
        },
      }[confirmAction.kind]
    : null;

  return (
    <>
      <DataTable<Rate>
        data={rates}
        columns={columns}
        title="Tarifas configuradas"
        subtitle="Filtrá, ordená y guardá vistas para operar más rápido."
        isLoading={listQuery.isLoading}
        emptyMessage={
          // Sin esta rama, una carga fallida se ve igual que "no hay tarifas" y el
          // dueño puede creer que se le borraron las tarifas.
          listQuery.isError
            ? 'No pudimos cargar las tarifas. Probá recargar la tabla.'
            : canManage
              ? 'Creá la primera tarifa para empezar a operar con precios desde la app.'
              : 'Todavía no hay tarifas configuradas para este estacionamiento.'
        }
        searchPlaceholder="Buscar tarifa por nombre..."
        searchableKeys={['name']}
        filterableColumns={['status']}
        filterOptionsByColumn={{
          status: [
            { value: 'Activa', label: 'Activa' },
            { value: 'Inactiva', label: 'Inactiva' },
          ],
        }}
        getRowId={(rate) => rate.id}
        initialPageSize={10}
        onRefresh={() => void listQuery.refetch()}
        refreshDisabled={listQuery.isFetching || isBusy}
        templateScope={
          userId && sucursalId
            ? { userId, tenantId: sucursalId, tableKey: 'rates' }
            : undefined
        }
        headerAction={
          canManage ? (
            <Button
              variant="primary"
              size="sm"
              icon={<IconPlus size={15} />}
              disabled={isBusy}
              onClick={openCreate}
            >
              Nueva tarifa
            </Button>
          ) : (
            <Badge>Solo lectura</Badge>
          )
        }
      />

      <RateFormModal
        open={formOpen}
        rate={editing}
        rates={rates}
        pending={saveMutation.isPending}
        onClose={() => {
          if (!saveMutation.isPending) closeForm();
        }}
        onSubmit={handleFormSubmit}
      />

      {propagation ? (
        <RatePropagationDialog
          open
          rateName={propagation.rate.name}
          openEntries={propagation.openEntries}
          rows={propagation.rows}
          isPending={saveMutation.isPending}
          // Cancelar NO guarda nada: el formulario queda abierto con los
          // cambios sin aplicar, para que el dueño pueda revisarlos.
          onCancel={() => setPropagation(null)}
          onKeepSnapshot={() => answerPropagation(false)}
          onApply={() => answerPropagation(true)}
        />
      ) : null}

      <ConfirmDialog
        open={confirmCopy !== null}
        title={confirmCopy?.title ?? ''}
        message={confirmCopy?.message ?? ''}
        confirmLabel={confirmCopy?.confirmLabel}
        destructive={confirmCopy?.destructive}
        loading={toggleMutation.isPending || deleteMutation.isPending}
        onConfirm={handleConfirm}
        onClose={() => {
          if (!isBusy) setConfirmAction(null);
        }}
      />
    </>
  );
}
