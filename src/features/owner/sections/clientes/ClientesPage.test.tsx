// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../lib/api/client';
import {
  change,
  click,
  field,
  mount,
  pageText,
  settle,
  unmountAll,
} from '../../../../test/dom';
import type { Client } from '../../services/clients';
import { ClientesPage } from './ClientesPage';

const clients = vi.hoisted(() => ({
  listClients: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  deleteClient: vi.fn(),
}));
const invoices = vi.hoisted(() => ({ lookupTaxpayer: vi.fn() }));
const sucursal = vi.hoisted(() => ({ role: 'owner' }));

vi.mock('../../context/SucursalContext', () => ({
  useSucursal: () => ({
    sucursalId: 'tenant',
    sucursal: { nombre: 'APEX', role: sucursal.role },
  }),
}));
vi.mock('../../../../lib/supabase/useCurrentUserId', () => ({
  useCurrentUserId: () => 'user',
}));
vi.mock('../../services/clients', () => clients);
vi.mock('../../services/invoices', () => invoices);

const NOW = '2026-10-07T15:00:00.000Z';
const CUIT = '20123456781';

function client(overrides: Partial<Client> = {}): Client {
  return {
    id: 'ana',
    name: 'Ana Pérez',
    plates: ['AB123CD'],
    cuit: null,
    email: 'ana@parkit.test',
    phone: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    tenantId: 'tenant',
    version: 1,
    syncSeq: 1,
    plateLinks: [],
    ...overrides,
  };
}

/** La tarjeta del cliente N (desde 1) del diálogo de la patente. */
function card(index: number): HTMLElement {
  return document.querySelectorAll<HTMLElement>('.plate-client-card')[
    index - 1
  ];
}

async function blur(element: HTMLElement) {
  await act(() => {
    element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    return Promise.resolve();
  });
  await settle();
}

const HUSBAND = '20427205208';
const WIFE = '27123456780';
const COMPANY = '30712345671';

describe('ClientesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sucursal.role = 'owner';
    clients.listClients.mockResolvedValue([
      client(),
      client({ id: 'beto', name: null, plates: ['XYZ999'], email: null }),
    ]);
    clients.createClient.mockResolvedValue(client({ id: 'nuevo' }));
    clients.updateClient.mockResolvedValue(client());
    clients.deleteClient.mockResolvedValue(undefined);
    invoices.lookupTaxpayer.mockResolvedValue({
      identified: true,
      razonSocial: 'ACME SA',
    });
  });

  afterEach(async () => {
    await unmountAll();
  });

  it('sólo el dueño ve los clientes', async () => {
    sucursal.role = 'operator';
    await mount(<ClientesPage />);

    expect(pageText()).toBe('');
  });

  it('lista los clientes', async () => {
    await mount(<ClientesPage />);

    expect(pageText()).toContain('Ana Pérez');
    expect(pageText()).toContain('XYZ999');
    expect(clients.listClients).toHaveBeenCalledWith('tenant');
  });

  it('busca en todos los campos por defecto y permite acotar a patentes', async () => {
    clients.listClients.mockResolvedValue([
      client({ plates: ['AB123CD', 'XYZ999'] }),
      client({ id: 'otro', name: 'AB123 comercial', plates: ['OTR111'] }),
    ]);
    const { container } = await mount(<ClientesPage />);
    expect(
      container
        .querySelector('[aria-label="Campo de búsqueda"]')
        ?.getAttribute('title'),
    ).toBe('Buscar en: Todos');
    await change(field('Buscar en la tabla'), 'AB123');
    expect(container.querySelectorAll('tbody .dt-plate__number')).toHaveLength(
      2,
    );
    await click('Campo de búsqueda');
    await click('Patente');
    expect(container.querySelectorAll('tbody .dt-plate__number')).toHaveLength(
      1,
    );
    await change(field('Buscar en la tabla'), 'xyz');
    expect(container.querySelector('tbody')?.textContent).toContain(
      'Ana Pérez',
    );
    expect(container.querySelector('tbody')?.textContent).not.toContain(
      'comercial',
    );
  });

  it('distingue Nombre de Email cuando una consulta coincide en campos diferentes', async () => {
    clients.listClients.mockResolvedValue([
      client({ name: 'Ana Pérez', email: 'otro@parkit.test' }),
      client({
        id: 'email',
        name: 'Carla Gómez',
        email: 'ana@parkit.test',
        plates: ['XY987ZZ'],
      }),
    ]);
    const { container } = await mount(<ClientesPage />);
    const rows = () => container.querySelector('tbody')?.textContent;
    await change(field('Buscar en la tabla'), 'ana');
    expect(rows()).toContain('Ana Pérez');
    expect(rows()).toContain('Carla Gómez');
    await click('Campo de búsqueda');
    expect(
      [...container.querySelectorAll('[role="menuitemradio"]')].map(
        (item) => item.textContent,
      ),
    ).toEqual(['Todos', 'Patente', 'Nombre', 'CUIT', 'Email', 'Teléfono']);
    await click('Nombre');
    expect(rows()).toContain('Ana Pérez');
    expect(rows()).not.toContain('Carla Gómez');
    await click('Campo de búsqueda');
    await click('Email');
    expect(rows()).toContain('Carla Gómez');
    expect(rows()).not.toContain('Ana Pérez');
    expect(field('Buscar en la tabla').value).toBe('ana');
    await click('Limpiar búsqueda');
    expect(
      container
        .querySelector('[aria-label="Campo de búsqueda"]')
        ?.getAttribute('title'),
    ).toBe('Buscar en: Email');
    expect(rows()).toContain('Ana Pérez');
    expect(rows()).toContain('Carla Gómez');
  });

  it('muestra una fila por patente con todos sus clientes', async () => {
    clients.listClients.mockResolvedValue([
      client({
        id: 'juan',
        name: 'Juan Pérez',
        cuit: HUSBAND,
        plateLinks: [
          { plate: 'AB123CD', lastInvoicedAt: '2026-10-01T10:00:00.000Z' },
        ],
      }),
      client({
        id: 'ana',
        name: 'Ana Gómez',
        cuit: WIFE,
        plateLinks: [
          { plate: 'AB123CD', lastInvoicedAt: '2026-10-05T10:00:00.000Z' },
        ],
      }),
    ]);
    const { container } = await mount(<ClientesPage />);

    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    // Primero la última facturada.
    expect(rows[0].textContent).toMatch(
      /Ana Gómez27-12345678-0.*Juan Pérez20-42720520-8/,
    );
  });

  it('agrega una patente con dos CUIT', async () => {
    await mount(<ClientesPage />);

    await click('Agregar patente');
    await change(field('Patente'), 'ac-456-de');
    await change(field('CUIT', card(1)), HUSBAND);
    await change(field('Nombre', card(1)), 'Juan');
    await click('Agregar CUIT');
    await change(field('CUIT', card(2)), WIFE);
    await change(field('Nombre', card(2)), 'Ana');
    await click('Guardar');
    await settle();

    expect(clients.createClient).toHaveBeenCalledTimes(2);
    expect(clients.createClient).toHaveBeenCalledWith(
      'tenant',
      expect.objectContaining({ plates: ['AC456DE'], cuit: HUSBAND }),
    );
    expect(clients.createClient).toHaveBeenCalledWith(
      'tenant',
      expect.objectContaining({ plates: ['AC456DE'], cuit: WIFE }),
    );
    expect(clients.createClient.mock.calls[0][1]).not.toHaveProperty(
      'movePlates',
    );
  });

  it('valida patente, CUIT, repetidos y email antes de guardar', async () => {
    await mount(<ClientesPage />);

    await click('Agregar patente');
    await click('Guardar');
    expect(pageText()).toContain('Ingresá una patente válida.');

    await change(field('Patente'), 'AC456DE');
    await click('Guardar');
    expect(pageText()).toContain('Cada cliente necesita un CUIT o un nombre.');

    await change(field('CUIT', card(1)), '20123456789');
    await click('Guardar');
    expect(pageText()).toContain('Ingresá un CUIT válido.');

    await change(field('CUIT', card(1)), HUSBAND);
    await click('Agregar CUIT');
    await change(field('CUIT', card(2)), HUSBAND);
    await click('Guardar');
    expect(pageText()).toContain('Hay un CUIT repetido.');

    await click('Quitar cliente 2');
    await change(field('Email', card(1)), 'no-es-mail');
    await click('Guardar');
    expect(pageText()).toContain('Ingresá un email válido.');
    expect(clients.createClient).not.toHaveBeenCalled();
  });

  it('completa la razón social a partir del CUIT', async () => {
    await mount(<ClientesPage />);

    await click('Agregar patente');
    const cuit = field('CUIT', card(1));
    await change(cuit, CUIT);
    await blur(cuit);

    expect(invoices.lookupTaxpayer).toHaveBeenCalledWith('tenant', CUIT);
    expect(field('Nombre', card(1)).value).toBe('ACME SA');
  });

  it('reutiliza el cliente de otra patente con el mismo CUIT', async () => {
    clients.listClients.mockResolvedValue([
      client(),
      client({
        id: 'empresa',
        name: 'Empresa SA',
        cuit: COMPANY,
        plates: ['ZZ999ZZ'],
        email: 'admin@empresa.test',
      }),
    ]);
    await mount(<ClientesPage />);

    await click('Editar clientes de AB123CD');
    await click('Agregar CUIT');
    const cuit = field('CUIT', card(2));
    await change(cuit, COMPANY);
    await blur(cuit);
    expect(field('Email', card(2)).value).toBe('admin@empresa.test');
    expect(pageText()).toContain(
      'También es cliente de ZZ999ZZ: sus datos se comparten.',
    );
    await click('Guardar');
    await settle();

    expect(invoices.lookupTaxpayer).not.toHaveBeenCalled();
    expect(clients.createClient).not.toHaveBeenCalled();
    expect(clients.updateClient).toHaveBeenCalledWith(
      'tenant',
      expect.objectContaining({ id: 'empresa' }),
      { plates: ['ZZ999ZZ', 'AB123CD'] },
    );
  });

  it('quitar un cliente le saca la patente, o lo borra si era la última', async () => {
    clients.listClients.mockResolvedValue([
      client({ id: 'juan', name: 'Juan', plates: ['AB123CD'] }),
      client({ id: 'ana', name: 'Ana', plates: ['AB123CD', 'AA111BB'] }),
    ]);
    await mount(<ClientesPage />);

    await click('Quitar AB123CD de sus clientes');
    await click('Quitar');
    await settle();

    expect(clients.deleteClient).toHaveBeenCalledWith(
      'tenant',
      expect.objectContaining({ id: 'juan' }),
    );
    expect(clients.updateClient).toHaveBeenCalledWith(
      'tenant',
      expect.objectContaining({ id: 'ana' }),
      { plates: ['AA111BB'] },
    );
  });

  it('muestra el error si falla al guardar', async () => {
    clients.deleteClient.mockRejectedValue(new ApiError(500, 'boom', null));
    await mount(<ClientesPage />);

    await click('Quitar XYZ999 de sus clientes');
    await click('Quitar');
    await settle();

    expect(clients.deleteClient).toHaveBeenCalledWith(
      'tenant',
      expect.objectContaining({ id: 'beto' }),
    );
    expect(document.querySelector('.toast-error')).toBeTruthy();
  });

  it('avisa si no se pudieron cargar', async () => {
    clients.listClients.mockRejectedValue(new Error('offline'));
    await mount(<ClientesPage />);

    expect(pageText()).toContain('No pudimos cargar los clientes.');
  });
});
