import { CheckCircle2, ExternalLink, ShieldAlert, X, XCircle } from 'lucide-react';
import type { ProductAnomaly, VerificationStatus } from '../types.ts';
import { formatBRL } from '../utils/formatters.ts';

interface AnomalyDetailDrawerProps {
  item: ProductAnomaly | null;
  onClose: () => void;
  onUpdateStatus: (id: string, status: VerificationStatus) => void;
}

export function AnomalyDetailDrawer({
  item,
  onClose,
  onUpdateStatus,
}: AnomalyDetailDrawerProps) {
  if (!item) return null;

  const severityLabel =
    item.severity === 'bug_provavel'
      ? 'Bug Provável (Desvio Extremo)'
      : item.severity === 'abaixo_mercado'
        ? 'Muito Abaixo do Mercado'
        : 'Preço de Referência';

  const severityColor =
    item.severity === 'bug_provavel'
      ? 'text-red-700'
      : item.severity === 'abaixo_mercado'
        ? 'text-amber-700'
        : 'text-slate-700';

  const statusLabel =
    item.verificationStatus === 'confirmado'
      ? 'Confirmado manualmente'
      : item.verificationStatus === 'falso_positivo'
        ? 'Descartado (Falso positivo)'
        : 'Aguardando verificação manual';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-product-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-slate-700">{item.storeName}</span>
              <span aria-hidden="true">·</span>
              <span>{item.category}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-medium ${severityColor}`}>{severityLabel}</span>
            </div>
            <h2
              id="drawer-product-title"
              className="mt-1.5 text-lg font-semibold leading-snug text-slate-900"
            >
              {item.productName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel de inspeção"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="grid grid-cols-3 divide-x divide-slate-200 border border-slate-200 rounded-lg bg-slate-50/70">
            <div className="p-4">
              <p className="text-xs text-slate-500">Preço Encontrado</p>
              <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {formatBRL(item.foundPrice)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">Média de Mercado</p>
              <p className="mt-1 font-mono text-lg font-medium text-slate-600 tabular-nums">
                {formatBRL(item.marketAveragePrice)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">Diferença</p>
              <p
                className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                  item.severity === 'bug_provavel' ? 'text-red-600' : 'text-amber-700'
                }`}
              >
                -{item.discountPercent}%
              </p>
              <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                {formatBRL(item.savingsAmount)} menor
              </p>
            </div>
          </div>

          <div className="mt-6 space-y-5 divide-y divide-slate-100">
            <div className="pt-1">
              <h3 className="text-xs font-semibold tracking-wide text-slate-500">
                Motivo do Alerta
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                {item.reason}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Vendedor informado: {item.sellerInfo}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Confiança da captura: {item.confidence === 'alta' ? 'Alta (listagem direta)' : 'Média (agregador/busca)'}
                </span>
              </div>
            </div>

            <div className="pt-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>Checklist de Verificação Manual</span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                {item.riskNotes}
              </p>
              <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
                <li>• Confirme na página oficial se o título corresponde ao produto completo (e não apenas capa, peça ou caixa).</li>
                <li>• Em marketplaces (Mercado Livre, Magalu, Casas Bahia, Ponto Frio), verifique a reputação do lojista parceiro.</li>
                <li>• Confira se a condição é "Novo" (não vitrine/usado/reembalado) e se há estoque para o seu CEP.</li>
              </ul>
            </div>

            <div className="pt-5">
              <h3 className="text-xs font-semibold tracking-wide text-slate-500">
                Status da Sua Auditoria
              </h3>
              <p className="mt-1 text-sm font-medium text-slate-900">{statusLabel}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateStatus(item.id, 'confirmado')}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    item.verificationStatus === 'confirmado'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Confirmar Bug Real</span>
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateStatus(item.id, 'falso_positivo')}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    item.verificationStatus === 'falso_positivo'
                      ? 'border-slate-800 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <XCircle className="h-4 w-4 shrink-0" />
                  <span>Descartar (Falso Positivo)</span>
                </button>
              </div>
            </div>

            {item.sources.length > 0 && (
              <div className="pt-5">
                <h3 className="text-xs font-semibold tracking-wide text-slate-500">
                  Fontes da Varredura na Web
                </h3>
                <ul className="mt-2 space-y-2">
                  {item.sources.map((src) => (
                    <li key={src.url} className="text-xs">
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-blue-700 hover:underline break-all"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        <span>{src.title}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <span className="text-xs text-slate-500">
            {item.isDirectProductUrl
              ? 'Link direto localizado na busca'
              : 'Abre a busca direta na loja'}
          </span>
          <a
            href={item.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <span>Abrir na {item.storeName}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        </div>
      </div>
    </div>
  );
}
