import { fmtMoney0 } from '../../../../shared/utils/fmt';
import { paletteColor } from './chartPalette';
import type { PieSlice } from './transform';

interface DonutChartProps {
  slices: PieSlice[];
  total: number;
  size?: number;
  /** Para lectores de pantalla; por defecto, la torta de métodos de pago. */
  title?: string;
  emptyMessage?: string;
}

/**
 * Un color por porción, de la paleta categórica compartida con el escritorio.
 *
 * Antes era una escala de opacidades del color de marca. Se cambió porque
 * cada porción es una categoría distinta y no un valor de la misma serie:
 * con una sola tonalidad había que ir a la leyenda para saber cuál era cuál.
 * La paleta está documentada en `SHARED_STYLE_GUIDE.md` de los tres repos.
 *
 * La porción "sin detalle" sigue en gris neutro, aparte de la paleta: eso la
 * separa de los medios de pago reales y es lo que explica la nota al pie del
 * gráfico. `transform.ts` la deja siempre al final, así que tampoco consume
 * un color de la paleta.
 */
function sliceColor(slice: PieSlice, index: number): string {
  return slice.isUnallocated ? 'var(--text-3)' : paletteColor(index);
}

function sliceOpacity(slice: PieSlice): number {
  return slice.isUnallocated ? 0.45 : 1;
}

export function DonutChart({
  slices,
  total,
  size = 168,
  title = 'Recaudación por método de pago',
  emptyMessage = 'Sin recaudación en el período.',
}: DonutChartProps) {
  const visible = slices.filter((slice) => slice.share > 0);

  if (visible.length === 0 || total <= 0) {
    return (
      <p style={{ fontSize: 13, color: 'var(--text-3)', margin: 0 }}>
        {emptyMessage}
      </p>
    );
  }

  // `pathLength={100}` normaliza la circunferencia a 100, así el largo de cada
  // arco es directamente el porcentaje y no hay que calcular 2πr.
  let cumulative = 0;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 24,
        flexWrap: 'wrap',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: size,
          height: size,
          flex: '0 0 auto',
        }}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 42 42"
          role="img"
          aria-label={`${title}, total ${fmtMoney0(total)}`}
        >
          <circle
            cx="21"
            cy="21"
            r="15.915"
            fill="none"
            stroke="var(--border-soft)"
            strokeWidth="5"
          />
          {visible.map((slice, index) => {
            const length = slice.share * 100;
            const offset = -cumulative;
            cumulative += length;

            return (
              <circle
                key={slice.name}
                cx="21"
                cy="21"
                r="15.915"
                fill="none"
                stroke={sliceColor(slice, index)}
                strokeOpacity={sliceOpacity(slice)}
                strokeWidth="5"
                pathLength={100}
                strokeDasharray={`${length} ${100 - length}`}
                strokeDashoffset={offset}
                transform="rotate(-90 21 21)"
              >
                <title>{`${slice.name}: ${fmtMoney0(slice.amount)}${slice.detail ? ` (${slice.detail})` : ''}`}</title>
              </circle>
            );
          })}
        </svg>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <span style={{ fontSize: 11, color: 'var(--text-3)' }}>Total</span>
          <span
            style={{
              fontSize: 16,
              fontWeight: 700,
              color: 'var(--text-1)',
              fontFamily: 'var(--mono)',
            }}
          >
            {fmtMoney0(total)}
          </span>
        </div>
      </div>

      <ul
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flex: '1 1 200px',
          minWidth: 0,
        }}
      >
        {visible.map((slice, index) => (
          <li
            key={slice.name}
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                flexShrink: 0,
                background: sliceColor(slice, index),
                opacity: sliceOpacity(slice),
              }}
            />
            <span
              style={{
                fontSize: 13,
                color: 'var(--text-2)',
                flex: 1,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={slice.name}
            >
              {slice.name}
              {slice.detail && (
                <span style={{ marginLeft: 6, color: 'var(--text-3)' }}>
                  {slice.detail}
                </span>
              )}
            </span>
            <span
              style={{
                fontSize: 13,
                color: 'var(--text-1)',
                fontFamily: 'var(--mono)',
              }}
            >
              {fmtMoney0(slice.amount)}
            </span>
            <span
              style={{
                fontSize: 12,
                color: 'var(--text-3)',
                width: 44,
                textAlign: 'right',
              }}
            >
              {(slice.share * 100).toFixed(1)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
