import { useState } from 'react';
import { ExternalLink, Radar, Search } from 'lucide-react';
import { STORES, buildFallbackStoreSearchUrl } from '../constants/stores.ts';
import type { StoreId } from '../types.ts';

interface StoresDirectoryProps {
  onScanSingleStore: (storeId: StoreId, query: string) => void;
}

export function StoresDirectory({ onScanSingleStore }: StoresDirectoryProps) {
  const [quickQuery, setQuickQuery] = useState('');

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Varejistas Monitorados Manualmente
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Acesse rapidamente a busca direta em cada loja ou dispare uma varredura manual focada em apenas um varejista.
            </p>
          </div>

          <div className="w-full md:w-80">
            <label
              htmlFor="directory-quick-query"
              className="block text-xs font-medium text-slate-700"
            >
              Termo rápido para abrir ou varrer (opcional)
            </label>
            <div className="relative mt-1.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="directory-quick-query"
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Ex: RTX 4060, iPhone 15, TV 55..."
                className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {STORES.map((store) => {
          const directHref = quickQuery.trim()
            ? buildFallbackStoreSearchUrl(store.id, quickQuery.trim())
            : `https://www.${store.domain}`;

          return (
            <div
              key={store.id}
              className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5"
            >
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-slate-900">
                    {store.name}
                  </h3>
                  <span className="font-mono text-xs text-slate-500">
                    {store.domain}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-slate-600">{store.specialty}</p>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => onScanSingleStore(store.id, quickQuery.trim())}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Radar className="h-3.5 w-3.5 shrink-0" />
                  <span>Varrer Só Esta Loja</span>
                </button>
                <a
                  href={directHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <span>{quickQuery.trim() ? 'Buscar no Site' : 'Abrir Site'}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
