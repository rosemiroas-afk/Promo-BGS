import { useState, type FormEvent } from 'react';
import { ExternalLink, SearchCheck, ShieldAlert } from 'lucide-react';
import type { VerifyProductResponse } from '../types.ts';
import { formatBRL, formatDateTimeBR } from '../utils/formatters.ts';

export function AuditPanel() {
  const [productOrUrl, setProductOrUrl] = useState('');
  const [announcedPriceInput, setAnnouncedPriceInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyProductResponse | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!productOrUrl.trim() || loading) return;

    setLoading(true);
    setError(null);

    const normalizedPrice = announcedPriceInput
      .replace(/R\$/gi, '')
      .replace(/\s+/g, '')
      .replace(/\.(?=\d{3}(?:\D|$))/g, '')
      .replace(',', '.');
    const parsedPrice = Number.parseFloat(normalizedPrice);

    try {
      const response = await fetch('/api/verify-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productOrUrl: productOrUrl.trim(),
          announcedPrice: Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : undefined,
        }),
      });

      const rawText = await response.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!response.ok) {
        throw new Error(
          data?.error ||
            'Servidor de auditoria indisponível. Verifique se o backend Node.js está em execução.',
        );
      }

      if (!data || !data.productName) {
        throw new Error('Resposta inválida recebida do servidor de auditoria.');
      }

      setResult(data as VerifyProductResponse);
    } catch (err: any) {
      setError(err?.message || 'Erro de comunicação ao auditar o produto.');
    } finally {
      setLoading(false);
    }
  }

  const verdictConfig: Record<
    VerifyProductResponse['verdict'],
    { label: string; colorClass: string }
  > = {
    bug_provavel: {
      label: 'Bug de Preço Provável (Desconto Extremo)',
      colorClass: 'text-red-700',
    },
    abaixo_mercado: {
      label: 'Significativamente Abaixo do Mercado',
      colorClass: 'text-amber-700',
    },
    preco_normal: {
      label: 'Dentro da Faixa Normal de Mercado',
      colorClass: 'text-emerald-700',
    },
    acima_mercado: {
      label: 'Acima da Média de Mercado',
      colorClass: 'text-slate-700',
    },
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">
          Auditoria Manual de Produto ou Link
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Encontrou uma oferta suspeita navegando manualmente? Cole o link ou digite o nome exato do produto e o preço anunciado para comparar com a média atual do mercado brasileiro.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-7">
            <label
              htmlFor="audit-product-input"
              className="block text-xs font-medium text-slate-700"
            >
              Link do anúncio ou nome exato do produto
            </label>
            <input
              id="audit-product-input"
              type="text"
              value={productOrUrl}
              onChange={(e) => setProductOrUrl(e.target.value)}
              placeholder="Ex: https://www.kabum.com.br/produto/... ou Placa de Vídeo RTX 4070 Super"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              required
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="audit-price-input"
              className="block text-xs font-medium text-slate-700"
            >
              Preço visto (R$, opcional)
            </label>
            <input
              id="audit-price-input"
              type="text"
              inputMode="decimal"
              value={announcedPriceInput}
              onChange={(e) => setAnnouncedPriceInput(e.target.value)}
              placeholder="Ex: 1.499,90"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              disabled={loading || !productOrUrl.trim()}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <SearchCheck className="h-4 w-4 shrink-0" />
              <span>{loading ? 'Auditando...' : 'Verificar Preço'}</span>
            </button>
          </div>
        </form>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
      </div>

      {loading && (
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <div className="space-y-4 animate-pulse">
            <div className="h-5 w-2/3 rounded bg-slate-200" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div className="h-16 rounded bg-slate-100" />
              <div className="h-16 rounded bg-slate-100" />
              <div className="h-16 rounded bg-slate-100" />
              <div className="h-16 rounded bg-slate-100" />
            </div>
            <div className="h-24 rounded bg-slate-100" />
          </div>
        </div>
      )}

      {!loading && result && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{result.storeDetected}</span>
              <span aria-hidden="true">·</span>
              <span>Verificado em {formatDateTimeBR(result.checkedAt)}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${verdictConfig[result.verdict].colorClass}`}>
                {verdictConfig[result.verdict].label}
              </span>
            </div>
            <h3 className="mt-1.5 text-lg font-semibold text-slate-900">
              {result.productName}
            </h3>
          </div>

          <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 border-b border-slate-200 lg:grid-cols-4 lg:divide-y-0">
            <div className="p-5">
              <p className="text-xs text-slate-500">Valor Informado</p>
              <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {result.announcedPrice !== null ? formatBRL(result.announcedPrice) : 'Não informado'}
              </p>
              {result.discountPercent !== null && (
                <p
                  className={`mt-0.5 font-mono text-xs font-medium tabular-nums ${
                    result.discountPercent >= 50
                      ? 'text-red-600'
                      : result.discountPercent >= 25
                        ? 'text-amber-700'
                        : 'text-slate-600'
                  }`}
                >
                  {result.discountPercent >= 0
                    ? `${result.discountPercent}% abaixo da média`
                    : `${Math.abs(result.discountPercent)}% acima da média`}
                </p>
              )}
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-500">Média de Mercado</p>
              <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {formatBRL(result.marketAveragePrice)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-500">Menor Preço Normal</p>
              <p className="mt-1 font-mono text-xl font-medium text-slate-700 tabular-nums">
                {formatBRL(result.marketMinPrice)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-500">Maior Preço Encontrado</p>
              <p className="mt-1 font-mono text-xl font-medium text-slate-700 tabular-nums">
                {formatBRL(result.marketMaxPrice)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <div className="p-6">
              <h4 className="text-xs font-semibold text-slate-500">
                Análise Comparativa
              </h4>
              <p className="mt-2 text-sm leading-relaxed text-slate-700">
                {result.analysis}
              </p>

              {result.riskFlags.length > 0 && (
                <div className="mt-5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>Pontos de Verificação Manual</span>
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                    {result.riskFlags.map((flag, idx) => (
                      <li key={idx}>• {flag}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="p-6">
              <h4 className="text-xs font-semibold text-slate-500">
                Preços Encontrados em Concorrentes
              </h4>
              {result.competitorPrices.length > 0 ? (
                <div className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {result.competitorPrices.map((comp, idx) => (
                    <div
                      key={`${comp.store}-${idx}`}
                      className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-slate-800">{comp.store}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatBRL(comp.price)}
                        </span>
                        {comp.url && (
                          <a
                            href={comp.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Abrir oferta na ${comp.store}`}
                            className="text-blue-700 hover:text-blue-900"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-500">
                  Nenhum concorrente individual extraído nesta consulta. Consulte as fontes abaixo.
                </p>
              )}

              {result.sources.length > 0 && (
                <div className="mt-5">
                  <h4 className="text-xs font-semibold text-slate-500">
                    Fontes Consultadas
                  </h4>
                  <ul className="mt-2 space-y-1.5">
                    {result.sources.map((src) => (
                      <li key={src.url} className="text-xs">
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-blue-700 hover:underline break-all"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span>{src.title}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
