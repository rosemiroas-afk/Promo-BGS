import { ArrowUpRight, Clock, Trash2 } from 'lucide-react';
import { CATEGORIES } from '../constants/stores.ts';
import type { ScanResponsePayload } from '../types.ts';
import { formatBRL, formatDateTimeBR } from '../utils/formatters.ts';

interface HistoryViewProps {
  history: ScanResponsePayload[];
  onLoadScan: (scan: ScanResponsePayload) => void;
  onClearHistory: () => void;
  onStartNewScan: () => void;
}

export function HistoryView({
  history,
  onLoadScan,
  onClearHistory,
  onStartNewScan,
}: HistoryViewProps) {
  if (history.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white px-6 py-14 text-center">
        <Clock className="mx-auto h-8 w-8 text-slate-400" />
        <h2 className="mt-3 text-base font-semibold text-slate-900">
          Nenhuma varredura manual registrada ainda
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
          Cada vez que você clicar em Iniciar Varredura Manual, o resultado ficará salvo aqui para comparar suas checagens do dia.
        </p>
        <button
          type="button"
          onClick={onStartNewScan}
          className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Ir para Varredura Manual
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Histórico de Varreduras Manuais
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Registro local das suas execuções manuais ({history.length}{' '}
            {history.length === 1 ? 'varredura salva' : 'varreduras salvas'})
          </p>
        </div>

        <button
          type="button"
          onClick={onClearHistory}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" />
          <span>Limpar Histórico</span>
        </button>
      </div>

      <div className="divide-y divide-slate-200">
        {history.map((scan) => {
          const categoryLabel =
            CATEGORIES.find((c) => c.id === scan.category)?.label ?? scan.category;
          const maxDiscount = scan.anomalies.reduce(
            (max, item) => Math.max(max, item.discountPercent),
            0,
          );

          return (
            <div
              key={scan.scanId}
              className="flex flex-col justify-between gap-4 px-6 py-4 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {formatDateTimeBR(scan.scannedAt)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{categoryLabel}</span>
                  {scan.query && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">Busca: “{scan.query}”</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {scan.maxTargetPrice && scan.maxTargetPrice > 0
                      ? `Alvo ≤ ${formatBRL(scan.maxTargetPrice)}`
                      : `Filtro ≥ ${scan.minDiscountPercent ?? 45}%`}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-semibold text-slate-900 font-mono tabular-nums">
                    {scan.anomalies.length}{' '}
                    {scan.maxTargetPrice && scan.maxTargetPrice > 0
                      ? scan.anomalies.length === 1
                        ? 'item no alvo'
                        : 'itens no alvo'
                      : scan.anomalies.length === 1
                        ? 'anomalia detectada'
                        : 'anomalias detectadas'}
                  </span>
                  {maxDiscount > 0 && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        /
                      </span>
                      <span className="font-mono text-xs font-semibold text-red-700 tabular-nums">
                        Maior desvio: -{maxDiscount}%
                      </span>
                    </>
                  )}
                  <span className="text-slate-300" aria-hidden="true">
                    /
                  </span>
                  <span className="text-xs text-slate-500">
                    {scan.storesScanned.length}{' '}
                    {scan.storesScanned.length === 1 ? 'loja consultada' : 'lojas consultadas'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onLoadScan(scan)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-900 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <span>Abrir Resultados</span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
