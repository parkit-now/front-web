import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Input } from '../../../../shared/components/ui/Input';
import {
  PhoneInput,
  phoneFieldError,
  validatePhone,
} from '../../../../shared/components/PhoneInput';
import { Button } from '../../../../shared/components/ui/Button';
import { AddressPicker } from '../../../../shared/components/AddressPicker/AddressPicker';
import {
  addressFromLocation,
  missingAddressFields,
  toUpdateAddressDto,
  type AddressFormValue,
} from '../../../../shared/components/AddressPicker/addressUtils';
import { useToast } from '../../../../lib/notifications/ToastProvider';
import { translateApiError } from '../../../../lib/api/translate';
import { useSucursal } from '../../context/SucursalContext';
import {
  getEntityProfile,
  updateEntityProfile,
  type EntityProfile,
  type UpdateEntityProfileInput,
} from '../../services/entities';
import { parseCapacityTotal } from './capacity';

interface PerfilForm {
  name: string;
  legalName: string;
  cuit: string;
  email: string;
  phone: string;
  /**
   * Dirección estructurada. Reemplaza al `<Input label="Domicilio">` de una
   * línea: Mercado Pago necesita calle, altura, localidad, provincia y
   * coordenadas SEPARADAS para dar de alta el Store del cobro con QR.
   */
  address: AddressFormValue;
  status: 'active' | 'maintenance';
  /** Plazas totales. String porque es el valor crudo del input. */
  capacityTotal: string;
}

function toForm(p: EntityProfile): PerfilForm {
  return {
    name: p.name,
    legalName: p.legalName ?? '',
    cuit: p.cuit ?? '',
    email: p.email ?? '',
    phone: p.phone ?? '',
    // `p.location` puede venir con todo en `null` (tenants anteriores a la
    // migración 20260913164617, sin backfill). El `p.address` de fallback
    // rescata la dirección vieja de una línea en vez de mostrar vacío.
    address: addressFromLocation(p.location, p.address),
    status: p.status,
    capacityTotal: String(p.capacity.total),
  };
}

export function ConfigPerfil() {
  const { showToast } = useToast();
  const { sucursalId } = useSucursal();
  const queryClient = useQueryClient();

  const { data: profile, isLoading } = useQuery({
    queryKey: ['entity-profile', sucursalId],
    queryFn: () => getEntityProfile(sucursalId),
    enabled: Boolean(sucursalId),
  });

  const [form, setForm] = useState<PerfilForm | null>(null);
  const [addressValidationShown, setAddressValidationShown] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [capacityError, setCapacityError] = useState<string | undefined>(
    undefined,
  );

  // Sync the editable form whenever the active lot's profile (re)loads.
  useEffect(() => {
    if (profile) {
      setForm(toForm(profile));
      setAddressValidationShown(false);
    }
  }, [profile]);

  const mutation = useMutation({
    mutationFn: (body: UpdateEntityProfileInput) =>
      updateEntityProfile(sucursalId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['entity-profile', sucursalId],
      });
      // Name/status changes are reflected in the lot switcher.
      void queryClient.invalidateQueries({ queryKey: ['my-entities'] });
      showToast({
        message: 'Estacionamiento actualizado correctamente.',
        kind: 'success',
      });
    },
    onError: (error) => {
      const phoneMessage = phoneFieldError(error);
      if (phoneMessage) {
        setPhoneError(phoneMessage);
        return;
      }
      showToast({
        message: translateApiError(error, { endpoint: 'entities.update' }),
        kind: 'error',
      });
    },
  });

  function setField<K extends keyof PerfilForm>(
    field: K,
    value: PerfilForm[K],
  ) {
    setForm((prev) => (prev ? { ...prev, [field]: value } : prev));
  }

  /** Sólo para los campos de texto planos; la dirección tiene su propio setter. */
  function textHandler(field: Exclude<keyof PerfilForm, 'address' | 'status'>) {
    return (e: React.ChangeEvent<HTMLInputElement>) =>
      setField(field, e.target.value);
  }

  function handleSave() {
    if (!form) return;

    setAddressValidationShown(true);
    const missing = missingAddressFields(form.address);
    if (missing.length > 0) {
      const labels = {
        streetName: 'calle',
        streetNumber: 'altura',
        stateName: 'provincia',
        cityName: 'localidad',
      };
      showToast({
        message: `Completá el domicilio: falta ${missing.map((field) => labels[field as keyof typeof labels]).join(', ')}.`,
        kind: 'error',
      });
      return;
    }

    // El teléfono se valida sólo si la persona lo cambió: igual que el
    // backend, que acepta el valor viejo (no E.164) mientras no se toque.
    if (form.phone !== (profile?.phone ?? '')) {
      const phoneMessage = validatePhone(form.phone);
      if (phoneMessage) {
        setPhoneError(phoneMessage);
        return;
      }
    }
    setPhoneError(null);

    // La capacidad volvió acá desde la pestaña Servicios: con UN número es una
    // propiedad del estacionamiento, y este formulario ya hace PATCH al
    // endpoint que es dueño de `settings.capacity`. Cuando eran tres números
    // por tipo, cada fila era un PATCH distinto y necesitaba su propio botón.
    const capacity = parseCapacityTotal(form.capacityTotal);
    if ('error' in capacity) {
      setCapacityError(capacity.error);
      return;
    }
    setCapacityError(undefined);

    // Build the payload, omitting fields the backend would reject when empty.
    //
    // Ya no se manda el `address` plano: el backend copia
    // `location.formatted` a la columna `address` (`entities.service.ts`), y
    // mandar los dos sólo abre la puerta a que queden distintos.
    const body: UpdateEntityProfileInput = {
      capacity: { total: capacity.total },
      name: form.name,
      legalName: form.legalName,
      phone: form.phone,
      location: toUpdateAddressDto(form.address),
      status: form.status,
    };
    const cuitDigits = form.cuit.replace(/\D/g, '');
    if (cuitDigits.length > 0) body.cuit = cuitDigits;
    if (form.email.trim().length > 0) body.email = form.email.trim();

    mutation.mutate(body);
  }

  if (isLoading || !form) {
    return (
      <p style={{ color: 'var(--text-3)', fontSize: 14 }}>
        Cargando configuración...
      </p>
    );
  }

  const busy = mutation.isPending;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <h2
        style={{
          margin: 0,
          fontSize: 16,
          fontWeight: 600,
          color: 'var(--text-1)',
        }}
      >
        Datos del estacionamiento
      </h2>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
          gap: 16,
        }}
      >
        <Input
          label="Nombre"
          value={form.name}
          onChange={textHandler('name')}
          disabled={busy}
        />
        <Input
          label="Razón social"
          value={form.legalName}
          onChange={textHandler('legalName')}
          disabled={busy}
        />
        <Input
          label="CUIT"
          value={form.cuit}
          onChange={textHandler('cuit')}
          disabled={busy}
        />
        <Input
          label="Email de contacto"
          type="email"
          value={form.email}
          onChange={textHandler('email')}
          disabled={busy}
        />
        <PhoneInput
          label="Teléfono"
          value={form.phone}
          onChange={(e164) => {
            setField('phone', e164);
            if (phoneError) setPhoneError(null);
          }}
          error={phoneError}
          disabled={busy}
        />
        {/* Un solo número: las plazas no dependen de la carrocería. Qué
            vehículos acepta la playa se configura en Servicios. */}
        <Input
          label="Capacidad total (plazas)"
          type="number"
          min={0}
          inputMode="numeric"
          value={form.capacityTotal}
          error={capacityError}
          onChange={(e) => {
            setField('capacityTotal', e.target.value);
            if (capacityError) setCapacityError(undefined);
          }}
          disabled={busy}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="pk-label">Estado</label>
          <select
            className="pk-input"
            value={form.status}
            onChange={(e) =>
              setField('status', e.target.value as PerfilForm['status'])
            }
            disabled={busy}
          >
            <option value="active">Activo</option>
            <option value="maintenance">En mantenimiento</option>
          </select>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          paddingTop: 12,
          borderTop: '1px solid var(--border-soft)',
        }}
      >
        <h3
          style={{
            margin: 0,
            fontSize: 14,
            fontWeight: 600,
            color: 'var(--text-1)',
          }}
        >
          Domicilio
        </h3>
        <AddressPicker
          value={form.address}
          required
          invalidFields={
            addressValidationShown ? missingAddressFields(form.address) : []
          }
          disabled={busy}
          onChange={(address) => setField('address', address)}
        />
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          paddingTop: 8,
          borderTop: '1px solid var(--border-soft)',
        }}
      >
        <Button variant="primary" onClick={handleSave} loading={busy}>
          Guardar cambios
        </Button>
      </div>
    </div>
  );
}
