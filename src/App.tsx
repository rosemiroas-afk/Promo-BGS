import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Clock,
  Download,
  ExternalLink,
  ListPlus,
  Menu,
  Plus,
  Radar,
  RefreshCw,
  Search,
  SearchCheck,
  Store,
  X,
} from 'lucide-react';
import { AnomalyDetailDrawer } from './components/AnomalyDetailDrawer.tsx';
import { AuditPanel } from './components/AuditPanel.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { StoresDirectory } from './components/StoresDirectory.tsx';
import { CATEGORIES, STORE_MAP, STORES, buildFallbackStoreSearchUrl } from './constants/stores.ts';
import {
  analyzePriceObservation,
  buildClientScanPayload,
  buildComparatorUrls,
  checkBackendAvailable,
  detectStoreFromUrl,
  getLowestPricePerStore,
  parseBatchObservations,
  parsePriceNumber,
} from './services/priceAnalyzer.ts';
import type {
  CategoryId,
  ProductAnomaly,
  ScanResponsePayload,
  StoreId,
  VerificationStatus,
} from './types.ts';
import { escapeCsvCell, formatBRL, formatDateTimeBR, formatTimeBR } from './utils/formatters.ts';

type ActiveTab = 'scan' | 'audit' | 'history' | 'stores';
type SortOption = 'price_asc' | 'discount_desc' | 'savings_desc';
type SeverityFilter = 'all' | 'bug_provavel' | 'abaixo_mercado' | 'confirmado';

const HISTORY_STORAGE_KEY = 'radar_bugs_manual_history_v1';
const OBSERVED_POOL_STORAGE_KEY = 'radar_bugs_observed_pool_v1';
const MAX_HISTORY_ENTRIES = 20;

const TAB_TITLES: Record<ActiveTab, string> = {
  scan: 'Varredura Manual',
  audit: 'Auditar Anúncio',
  history: 'Histórico do Dia',
  stores: 'Diretório de Lojas',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scan');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Manual scan form state
  const [selectedStores, setSelectedStores] = useState<StoreId[]>(
    STORES.map((s) => s.id),
  );
  const [category, setCategory] = useState<CategoryId>('all');
  const [query, setQuery] = useState('');
  const [maxTargetPriceInput, setMaxTargetPriceInput] = useState<string>('1500');

  // Scan execution & client-side mode state
  const [backendAvailable, setBackendAvailable] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [currentScan, setCurrentScan] = useState<ScanResponsePayload | null>(null);

  // Client-side observation entry state (works 100% static on GitHub Pages)
  const [entryMode, setEntryMode] = useState<'single' | 'batch'>('single');
  const [obsProductName, setObsProductName] = useState('');
  const [obsStoreId, setObsStoreId] = useState<StoreId>('mercadolivre');
  const [obsFoundPrice, setObsFoundPrice] = useState('');
  const [obsMarketPrice, setObsMarketPrice] = useState('');
  const [obsUrl, setObsUrl] = useState('');
  const [obsBatchText, setObsBatchText] = useState('');
  const [obsError, setObsError] = useState<string | null>(null);

  // Local manual history (persisted across sessions, strictly user-triggered)
  const [history, setHistory] = useState<ScanResponsePayload[]>(() => {
    try {
      const saved = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (entry): entry is ScanResponsePayload =>
              Boolean(entry) &&
              typeof entry.scanId === 'string' &&
              typeof entry.scannedAt === 'string' &&
              Array.isArray(entry.anomalies) &&
              Array.isArray(entry.references) &&
              Array.isArray(entry.storesScanned),
          );
        }
      }
    } catch {
      // ignore invalid storage
    }
    return [];
  });

  // Client-side pool of observed products (persisted so changing filters/thresholds re-partitions cleanly)
  const [observedPool, setObservedPool] = useState<ProductAnomaly[]>(() => {
    try {
      const saved = localStorage.getItem(OBSERVED_POOL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (item): item is ProductAnomaly =>
              Boolean(item) &&
              typeof item.id === 'string' &&
              typeof item.productName === 'string' &&
              typeof item.foundPrice === 'number',
          );
        }
      }
    } catch {
      // ignore invalid storage
    }
    return [];
  });

  // Table filtering & inspection state
  const [tableSearch, setTableSearch] = useState('');
  const [storeFilter, setStoreFilter] = useState<StoreId | 'all'>('all');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('price_asc');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  useEffect(() => {
    checkBackendAvailable().then(setBackendAvailable);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // ignore storage quota error
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(OBSERVED_POOL_STORAGE_KEY, JSON.stringify(observedPool));
    } catch {
      // ignore storage quota error
    }
  }, [observedPool]);

  function toggleStore(storeId: StoreId) {
    setSelectedStores((prev) =>
      prev.includes(storeId)
        ? prev.filter((id) => id !== storeId)
        : [...prev, storeId],
    );
  }

  function upsertScanIntoHistory(payload: ScanResponsePayload) {
    setCurrentScan(payload);
    setHistory((prev) => {
      const exists = prev.some((h) => h.scanId === payload.scanId);
      if (exists) {
        return prev.map((h) => (h.scanId === payload.scanId ? payload : h));
      }
      return [payload, ...prev].slice(0, MAX_HISTORY_ENTRIES);
    });
  }

  function runClientScan(storesToUse: StoreId[], queryToUse: string, parsedTarget: number) {
    const mergedMap = new Map<string, ProductAnomaly>();
    for (const item of observedPool) {
      mergedMap.set(item.id, item);
    }
    if (currentScan) {
      for (const item of [...currentScan.anomalies, ...currentScan.references]) {
        mergedMap.set(item.id, item);
      }
    }

    const localScan = buildClientScanPayload({
      stores: storesToUse,
      category,
      query: queryToUse.trim(),
      maxTargetPrice: parsedTarget,
      items: Array.from(mergedMap.values()),
    });

    setObsStoreId(storesToUse[0]);
    if (queryToUse.trim() && !obsProductName.trim()) {
      setObsProductName(queryToUse.trim());
    }
    upsertScanIntoHistory(localScan);
    setStoreFilter('all');
    setSeverityFilter('all');
    setTableSearch('');
  }

  async function executeManualScan(overrideStores?: StoreId[], overrideQuery?: string) {
    const storesToUse = overrideStores ?? selectedStores;
    const queryToUse = overrideQuery !== undefined ? overrideQuery : query;
    const parsedTarget = parsePriceNumber(maxTargetPriceInput);

    if (storesToUse.length === 0 || isScanning) return;

    if (parsedTarget <= 0) {
      setScanError('Informe um Valor Máximo Alvo (R$) válido maior que zero.');
      return;
    }

    setIsScanning(true);
    setScanError(null);
    setSelectedItemId(null);

    if (!backendAvailable) {
      runClientScan(storesToUse, queryToUse, parsedTarget);
      setIsScanning(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25000);

    try {
      const response = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          stores: storesToUse,
          category,
          query: queryToUse.trim(),
          maxTargetPrice: parsedTarget,
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      const rawText = await response.text();
      let data: any = null;
      if (contentType.includes('application/json') || rawText.trim().startsWith('{')) {
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
      }

      if (
        !response.ok ||
        !data ||
        !Array.isArray(data.anomalies) ||
        !Array.isArray(data.references) ||
        !Array.isArray(data.storesScanned)
      ) {
        setBackendAvailable(false);
        runClientScan(storesToUse, queryToUse, parsedTarget);
        return;
      }

      const payload = data as ScanResponsePayload;
      setObservedPool((prev) => {
        const merged = new Map<string, ProductAnomaly>();
        for (const item of [...payload.anomalies, ...payload.references, ...prev]) {
          merged.set(item.id, item);
        }
        return Array.from(merged.values()).slice(0, 200);
      });
      upsertScanIntoHistory(payload);
      setStoreFilter('all');
      setSeverityFilter('all');
      setTableSearch('');
    } catch {
      setBackendAvailable(false);
      runClientScan(storesToUse, queryToUse, parsedTarget);
    } finally {
      window.clearTimeout(timeoutId);
      setIsScanning(false);
    }
  }

  function appendItemsToCurrentScan(newItems: ProductAnomaly[]) {
    if (newItems.length === 0) return;

    setObservedPool((prev) => {
      const merged = new Map<string, ProductAnomaly>();
      for (const item of [...newItems, ...prev]) {
        merged.set(item.id, item);
      }
      return Array.from(merged.values()).slice(0, 200);
    });

    const baseStores =
      currentScan?.storesScanned.map((s) => s.storeId) ??
      (selectedStores.length > 0 ? selectedStores : [newItems[0].storeId]);

    const existingItems = currentScan
      ? [...currentScan.anomalies, ...currentScan.references]
      : [];
    const combined = [...newItems, ...existingItems];

    const parsedTarget =
      currentScan?.maxTargetPrice && currentScan.maxTargetPrice > 0
        ? currentScan.maxTargetPrice
        : parsePriceNumber(maxTargetPriceInput) || newItems[0].foundPrice;

    const updated = buildClientScanPayload({
      stores: baseStores,
      category: currentScan?.category ?? category,
      query: currentScan?.query ?? query,
      maxTargetPrice: parsedTarget,
      items: combined,
    });

    const finalScan: ScanResponsePayload = currentScan
      ? { ...updated, scanId: currentScan.scanId, scannedAt: currentScan.scannedAt }
      : updated;

    upsertScanIntoHistory(finalScan);
  }

  function handleAddSingleObservation(e: FormEvent) {
    e.preventDefault();
    setObsError(null);

    const found = parsePriceNumber(obsFoundPrice);
    const market = parsePriceNumber(obsMarketPrice);
    const target = parsePriceNumber(maxTargetPriceInput);

    if (!obsProductName.trim() || found <= 0) {
      setObsError('Preencha o nome/código do produto e o preço encontrado.');
      return;
    }

    const detected = obsUrl.trim() ? detectStoreFromUrl(obsUrl.trim()) : null;
    const item = analyzePriceObservation({
      productName: obsProductName.trim(),
      storeId: detected?.id ?? obsStoreId,
      category,
      foundPrice: found,
      marketAveragePrice: market > 0 ? market : undefined,
      maxTargetPrice: target > 0 ? target : undefined,
      productUrl: obsUrl.trim(),
    });

    if (!item) {
      setObsError('Não foi possível registrar o produto com os valores informados.');
      return;
    }

    appendItemsToCurrentScan([item]);
    setObsProductName('');
    setObsFoundPrice('');
    setObsMarketPrice('');
    setObsUrl('');
  }

  function handleAddBatchObservations(e: FormEvent) {
    e.preventDefault();
    setObsError(null);

    const target = parsePriceNumber(maxTargetPriceInput);
    const parsedItems = parseBatchObservations(
      obsBatchText,
      obsStoreId,
      category,
      target,
    );

    if (parsedItems.length === 0) {
      setObsError(
        'Nenhuma linha válida encontrada. Use: Produto | Loja | Preço (R$) | Link (opcional)',
      );
      return;
    }

    appendItemsToCurrentScan(parsedItems);
    setObsBatchText('');
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    executeManualScan();
  }

  function handleScanSingleStore(storeId: StoreId, quickQuery: string) {
    setSelectedStores([storeId]);
    setQuery(quickQuery);
    setActiveTab('scan');
    executeManualScan([storeId], quickQuery);
  }

  function handleUpdateItemStatus(itemId: string, status: VerificationStatus) {
    if (!currentScan) return;

    const updateList = (list: ProductAnomaly[]) =>
      list.map((item) =>
        item.id === itemId ? { ...item, verificationStatus: status } : item,
      );

    const updatedScan: ScanResponsePayload = {
      ...currentScan,
      anomalies: updateList(currentScan.anomalies),
      references: updateList(currentScan.references),
    };

    setCurrentScan(updatedScan);
    setObservedPool((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, verificationStatus: status } : item,
      ),
    );
    setHistory((prev) =>
      prev.map((h) => (h.scanId === updatedScan.scanId ? updatedScan : h)),
    );
  }

  function handleExportCsv() {
    if (!currentScan) return;
    const rowsToExport = [...currentScan.anomalies, ...currentScan.references];
    if (rowsToExport.length === 0) return;

    const headers = [
      'Produto',
      'Categoria',
      'Loja',
      'Preco_Encontrado_BRL',
      'Media_Mercado_BRL',
      'Desconto_Percent',
      'Economia_BRL',
      'Classificacao',
      'Status_Auditoria',
      'Motivo',
      'Link',
    ];

    const lines = [
      headers.join(','),
      ...rowsToExport.map((item) =>
        [
          escapeCsvCell(item.productName),
          escapeCsvCell(item.category),
          escapeCsvCell(item.storeName),
          item.foundPrice.toFixed(2),
          item.marketAveragePrice.toFixed(2),
          item.discountPercent,
          item.savingsAmount.toFixed(2),
          escapeCsvCell(item.severity),
          escapeCsvCell(item.verificationStatus),
          escapeCsvCell(item.reason),
          escapeCsvCell(item.productUrl),
        ].join(','),
      ),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `varredura-precos-${currentScan.scannedAt.slice(0, 16).replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const activeTargetPrice = useMemo(() => {
    if (currentScan?.maxTargetPrice && currentScan.maxTargetPrice > 0) {
      return currentScan.maxTargetPrice;
    }
    return parsePriceNumber(maxTargetPriceInput);
  }, [currentScan, maxTargetPriceInput]);

  // Lista 1 (Superior): tudo com preço igual ou abaixo do Valor Máximo Alvo, ordenado do menor para o maior preço
  const list1Items = useMemo(() => {
    if (!currentScan) return [];
    const scannedStoreIds = new Set(currentScan.storesScanned.map((s) => s.storeId));
    const allItems = [...currentScan.anomalies, ...currentScan.references];

    return allItems
      .filter((item) => {
        if (!scannedStoreIds.has(item.storeId)) return false;
        if (activeTargetPrice > 0 && item.foundPrice > activeTargetPrice) return false;
        if (storeFilter !== 'all' && item.storeId !== storeFilter) return false;
        if (severityFilter === 'bug_provavel' && item.severity !== 'bug_provavel')
          return false;
        if (
          severityFilter === 'abaixo_mercado' &&
          item.severity !== 'abaixo_mercado'
        )
          return false;
        if (
          severityFilter === 'confirmado' &&
          item.verificationStatus !== 'confirmado'
        )
          return false;

        if (tableSearch.trim()) {
          const term = tableSearch.trim().toLowerCase();
          return (
            item.productName.toLowerCase().includes(term) ||
            item.storeName.toLowerCase().includes(term) ||
            item.category.toLowerCase().includes(term)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'discount_desc') return b.discountPercent - a.discountPercent;
        if (sortBy === 'savings_desc') return b.savingsAmount - a.savingsAmount;
        return a.foundPrice - b.foundPrice || b.discountPercent - a.discountPercent;
      });
  }, [currentScan, activeTargetPrice, storeFilter, severityFilter, tableSearch, sortBy]);

  // Lista 2 (Inferior): menor preço atual encontrado em cada loja associada quando acima do valor alvo
  const list2Items = useMemo(() => {
    if (!currentScan) return [];
    const scannedStoreIds = new Set(currentScan.storesScanned.map((s) => s.storeId));
    const allItems = [...currentScan.anomalies, ...currentScan.references];

    const aboveTarget = allItems.filter((item) => {
      if (!scannedStoreIds.has(item.storeId)) return false;
      if (activeTargetPrice > 0 && item.foundPrice <= activeTargetPrice) return false;
      if (storeFilter !== 'all' && item.storeId !== storeFilter) return false;
      if (
        severityFilter === 'confirmado' &&
        item.verificationStatus !== 'confirmado'
      )
        return false;

      if (tableSearch.trim()) {
        const term = tableSearch.trim().toLowerCase();
        return (
          item.productName.toLowerCase().includes(term) ||
          item.storeName.toLowerCase().includes(term) ||
          item.category.toLowerCase().includes(term)
        );
      }
      return true;
    });

    return getLowestPricePerStore(aboveTarget);
  }, [currentScan, activeTargetPrice, storeFilter, severityFilter, tableSearch]);

  const lowestFoundPrice = useMemo(() => {
    if (!currentScan) return 0;
    const all = [...currentScan.anomalies, ...currentScan.references];
    if (all.length === 0) return 0;
    return all.reduce((min, item) => Math.min(min, item.foundPrice), all[0].foundPrice);
  }, [currentScan]);

  const selectedItem = useMemo(() => {
    if (!currentScan || !selectedItemId) return null;
    return (
      currentScan.anomalies.find((i) => i.id === selectedItemId) ??
      currentScan.references.find((i) => i.id === selectedItemId) ??
      null
    );
  }, [currentScan, selectedItemId]);

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof Radar }> = [
    { id: 'scan', label: 'Varredura Manual', icon: Radar },
    { id: 'audit', label: 'Auditar Anúncio', icon: SearchCheck },
    { id: 'history', label: 'Histórico do Dia', icon: Clock },
    { id: 'stores', label: 'Diretório de Lojas', icon: Store },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('scan');
              setMobileMenuOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Radar de Bugs
          </a>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Fechar menu"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Navegação principal">
          {navItems.map((nav) => {
            const Icon = nav.icon;
            const isActive = activeTab === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => {
                  setActiveTab(nav.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  isActive
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-blue-700' : 'text-slate-400'
                  }`}
                />
                <span>{nav.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 px-6 py-4">
          <p className="text-xs font-medium text-slate-700">Operação 100% Manual</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Nenhuma varredura automática é executada em segundo plano. A busca ocorre somente quando você aciona o botão.
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="flex h-16 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu lateral"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-500 sm:inline whitespace-nowrap">
                Radar de Bugs
              </span>
              <span className="hidden text-slate-300 sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-semibold text-slate-900">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeTab === 'scan' &&
              currentScan &&
              currentScan.anomalies.length + currentScan.references.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span>Exportar CSV</span>
                </button>
              )}

            {activeTab === 'scan' && (
              <button
                type="button"
                onClick={() => executeManualScan()}
                disabled={isScanning || selectedStores.length === 0}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <Radar className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {isScanning
                    ? 'Varrendo Lojas...'
                    : backendAvailable
                      ? 'Iniciar Varredura Manual'
                      : 'Abrir Painel de Varredura'}
                </span>
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {activeTab === 'scan' && (
            <div className="space-y-6">
              {/* Scan Configuration Surface */}
              <form
                onSubmit={handleFormSubmit}
                className="rounded-lg border border-slate-200 bg-white p-6"
              >
                <div className="flex flex-col justify-between gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Parâmetros da Varredura Manual
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-600">
                      Selecione os varejistas, defina o foco e acione a verificação sob demanda na web.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedStores(STORES.map((s) => s.id))}
                      className="font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
                    >
                      Selecionar Todas
                    </button>
                    <span className="text-slate-300" aria-hidden="true">
                      /
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedStores([])}
                      className="font-medium text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                {/* Store Toggles */}
                <div className="mt-4">
                  <span className="block text-xs font-medium text-slate-700">
                    Varejistas Alvo ({selectedStores.length} de {STORES.length} selecionados)
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {STORES.map((store) => {
                      const active = selectedStores.includes(store.id);
                      return (
                        <button
                          key={store.id}
                          type="button"
                          onClick={() => toggleStore(store.id)}
                          aria-pressed={active}
                          className={`inline-flex min-h-[40px] items-center rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                            active
                              ? 'border-blue-700 bg-blue-50 text-blue-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                          }`}
                        >
                          {store.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Category, Query & Max Target Price */}
                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
                  <div className="md:col-span-3">
                    <label
                      htmlFor="scan-category"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Categoria
                    </label>
                    <select
                      id="scan-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as CategoryId)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-5">
                    <label
                      htmlFor="scan-query"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Nome ou código/número do produto
                    </label>
                    <div className="relative mt-1.5">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        id="scan-query"
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Ex: RTX 4070, iPhone 15, SKU 984210..."
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  <div className="md:col-span-4">
                    <label
                      htmlFor="scan-max-target-price"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Valor Máximo Alvo (R$)
                    </label>
                    <div className="relative mt-1.5">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-medium text-slate-500">
                        R$
                      </span>
                      <input
                        id="scan-max-target-price"
                        type="text"
                        inputMode="decimal"
                        value={maxTargetPriceInput}
                        onChange={(e) => setMaxTargetPriceInput(e.target.value)}
                        placeholder="Ex: 1500,00"
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 font-mono text-sm font-medium text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                        required
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex flex-col justify-between gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
                  <p className="text-xs text-slate-500">
                    {backendAvailable
                      ? 'Consulta as lojas selecionadas e filtra tudo com preço igual ou abaixo do Valor Máximo Alvo (R$).'
                      : 'Consulta as lojas associadas e exibe todos os resultados iguais ou abaixo do Valor Máximo Alvo (R$) diretamente no navegador.'}
                  </p>
                  <button
                    type="submit"
                    disabled={isScanning || selectedStores.length === 0}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  >
                    <Radar className="h-4 w-4 shrink-0" />
                    <span>
                      {isScanning
                        ? 'Varrendo Lojas...'
                        : backendAvailable
                          ? 'Iniciar Varredura Manual'
                          : 'Abrir Painel de Varredura'}
                    </span>
                  </button>
                </div>
              </form>

              {/* Client-side Store Search Launcher & Direct Price Analyzer */}
              <div className="rounded-lg border border-slate-200 bg-white p-6">
                <div className="flex flex-col justify-between gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Registrar e Analisar Oferta no Navegador
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Consulte as lojas selecionadas pelos atalhos abaixo e lance os preços encontrados para detectar bugs automaticamente e salvar no histórico local.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start">
                    <button
                      type="button"
                      onClick={() => setEntryMode('single')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        entryMode === 'single'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Item Único
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryMode('batch')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        entryMode === 'batch'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Importar em Lote
                    </button>
                  </div>
                </div>

                {/* Direct Links to Selected Stores & Price Comparators */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">
                    Abrir busca direta:
                  </span>
                  {STORES.filter((s) => selectedStores.includes(s.id)).map((store) => {
                    const searchTerm =
                      query.trim() ||
                      CATEGORIES.find((c) => c.id === category)?.label ||
                      'ofertas';
                    const href = query.trim()
                      ? buildFallbackStoreSearchUrl(store.id, query.trim())
                      : `https://www.${store.domain}`;
                    return (
                      <a
                        key={store.id}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Abrir ${searchTerm} na ${store.name}`}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                      >
                        <span>{store.name}</span>
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    );
                  })}
                  {buildComparatorUrls(
                    query.trim() ||
                      CATEGORIES.find((c) => c.id === category)?.keywords ||
                      'ofertas',
                  ).map((comp) => (
                    <a
                      key={comp.name}
                      href={comp.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100"
                    >
                      <span>{comp.name}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </div>

                {entryMode === 'single' ? (
                  <form
                    onSubmit={handleAddSingleObservation}
                    className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12"
                  >
                    <div className="md:col-span-4">
                      <label
                        htmlFor="obs-product"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Produto encontrado
                      </label>
                      <input
                        id="obs-product"
                        type="text"
                        value={obsProductName}
                        onChange={(e) => setObsProductName(e.target.value)}
                        placeholder="Ex: Placa de Vídeo RTX 4070"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        required
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label
                        htmlFor="obs-store"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Loja
                      </label>
                      <select
                        id="obs-store"
                        value={obsStoreId}
                        onChange={(e) => setObsStoreId(e.target.value as StoreId)}
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        {STORES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-2">
                      <label
                        htmlFor="obs-found-price"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Preço visto (R$)
                      </label>
                      <input
                        id="obs-found-price"
                        type="text"
                        inputMode="decimal"
                        value={obsFoundPrice}
                        onChange={(e) => setObsFoundPrice(e.target.value)}
                        placeholder="Ex: 1.499,90"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        required
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label
                        htmlFor="obs-market-price"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Referência (R$, opcional)
                      </label>
                      <input
                        id="obs-market-price"
                        type="text"
                        inputMode="decimal"
                        value={obsMarketPrice}
                        onChange={(e) => setObsMarketPrice(e.target.value)}
                        placeholder="Ex: 3.899,00"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-end">
                      <button
                        type="submit"
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-slate-800"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>Analisar Item</span>
                      </button>
                    </div>

                    <div className="md:col-span-12">
                      <input
                        type="url"
                        value={obsUrl}
                        onChange={(e) => setObsUrl(e.target.value)}
                        placeholder="Link exato do produto na loja (ex: https://www.kabum.com.br/produto/...)"
                        aria-label="Link direto do produto na loja"
                        className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleAddBatchObservations} className="mt-4 space-y-3">
                    <textarea
                      rows={4}
                      value={obsBatchText}
                      onChange={(e) => setObsBatchText(e.target.value)}
                      placeholder={
                        'Cole uma oferta por linha no formato:\nNotebook Gamer RTX 4060 | Kabum | 2999.90 | https://www.kabum.com.br/produto/...\nSmart TV 55 4K | Magalu | 1299.00 | https://www.magazineluiza.com.br/...'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">
                        Formato: Produto | Loja | Preço (R$) | Link exato do produto (opcional)
                      </span>
                      <button
                        type="submit"
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-medium text-white transition-colors hover:bg-slate-800"
                      >
                        <ListPlus className="h-3.5 w-3.5 shrink-0" />
                        <span>Analisar Lista</span>
                      </button>
                    </div>
                  </form>
                )}

                {obsError && (
                  <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {obsError}
                  </p>
                )}
              </div>

              {/* Error Banner */}
              {scanError && (
                <div className="flex flex-col justify-between gap-4 rounded-lg border border-red-200 bg-red-50 px-5 py-4 sm:flex-row sm:items-center">
                  <div>
                    <p className="text-sm font-semibold text-red-900">
                      Não foi possível concluir a varredura
                    </p>
                    <p className="mt-0.5 text-xs text-red-700">{scanError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => executeManualScan()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-300 bg-white px-4 py-2 text-xs font-medium text-red-800 whitespace-nowrap shrink-0 hover:bg-red-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                    <span>Tentar Novamente</span>
                  </button>
                </div>
              )}

              {/* Loading Skeleton State */}
              {isScanning && (
                <div className="rounded-lg border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 px-6 py-4">
                    <p className="text-sm font-semibold text-slate-900">
                      Varrendo {selectedStores.length}{' '}
                      {selectedStores.length === 1 ? 'loja' : 'lojas'} na internet...
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Consultando listagens recentes e comparando com valores médios de mercado. Isso leva alguns segundos.
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100 px-6 py-2">
                    {Array.from({ length: 5 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-4 py-4 animate-pulse"
                      >
                        <div className="space-y-2">
                          <div className="h-4 w-72 rounded bg-slate-200" />
                          <div className="h-3 w-44 rounded bg-slate-100" />
                        </div>
                        <div className="flex items-center gap-6">
                          <div className="h-4 w-24 rounded bg-slate-200" />
                          <div className="h-4 w-16 rounded bg-slate-200" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Initial Empty State (Before First Manual Click) */}
              {!isScanning && !currentScan && !scanError && (
                <div className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
                  <Radar className="mx-auto h-9 w-9 text-slate-400" />
                  <h2 className="mt-3 text-base font-semibold text-slate-900">
                    Pronto para sua varredura manual
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-xl text-sm leading-relaxed text-slate-600">
                    Selecione as lojas acima, abra os atalhos diretos para conferir ofertas ou registre os preços encontrados no painel acima para identificar possíveis bugs de preço localmente.
                  </p>
                  <div className="mx-auto mt-6 grid max-w-2xl grid-cols-1 gap-4 border-t border-slate-100 pt-6 text-left sm:grid-cols-3">
                    <div>
                      <p className="font-mono text-xs font-semibold text-slate-500">
                        01. Lojas Alvo
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        Mercado Livre, Magalu, Casas Bahia, Ponto Frio, Kabum e Terabyte.
                      </p>
                    </div>
                    <div>
                      <p className="font-mono text-xs font-semibold text-slate-500">
                        02. Desvio de Preço
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        Compara valores encontrados contra a média histórica de mercado.
                      </p>
                    </div>
                    <div>
                      <p className="font-mono text-xs font-semibold text-slate-500">
                        03. Auditoria Direta
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        Links reais para você conferir vendedor, estoque e condição na loja.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Scan Results */}
              {!isScanning && currentScan && (
                <div className="space-y-6">
                  {/* 4-Column Summary Strip */}
                  <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white lg:grid-cols-4 lg:divide-y-0">
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Dentro do Valor Alvo</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                        {list1Items.length}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {activeTargetPrice > 0
                          ? `Preço ≤ ${formatBRL(activeTargetPrice)}`
                          : 'Todos os itens listados'}
                      </p>
                    </div>
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Menor Preço Encontrado</p>
                      <p
                        className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                          lowestFoundPrice > 0 &&
                          activeTargetPrice > 0 &&
                          lowestFoundPrice <= activeTargetPrice
                            ? 'text-emerald-700'
                            : lowestFoundPrice > 0
                              ? 'text-amber-700'
                              : 'text-slate-400'
                        }`}
                      >
                        {lowestFoundPrice > 0 ? formatBRL(lowestFoundPrice) : '—'}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {lowestFoundPrice > 0 && activeTargetPrice > 0
                          ? lowestFoundPrice <= activeTargetPrice
                            ? 'Atingiu o Valor Máximo Alvo'
                            : 'Acima do Valor Máximo Alvo'
                          : 'Aguardando preços'}
                      </p>
                    </div>
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Lojas Associadas</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                        {currentScan.storesScanned.length} / {STORES.length}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {list2Items.length} menor(es) preço(s) por loja acima do alvo
                      </p>
                    </div>
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Última Varredura</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                        {formatTimeBR(currentScan.scannedAt)}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {formatDateTimeBR(currentScan.scannedAt)}
                      </p>
                    </div>
                  </div>

                  {/* Per-store unboxed summary line */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">Retorno por loja:</span>
                    {currentScan.storesScanned.map((s, idx) => (
                      <span key={s.storeId} className="inline-flex items-center gap-2">
                        {idx > 0 && (
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                        )}
                        <span>
                          {s.storeName}:{' '}
                          <strong
                            className={`font-mono tabular-nums ${
                              s.status === 'erro'
                                ? 'text-red-700'
                                : s.itemsFound > 0
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {s.status === 'erro'
                              ? 'erro'
                              : s.itemsFound > 0
                                ? `${s.itemsFound} no alvo`
                                : 'nenhum no alvo'}
                          </strong>
                        </span>
                      </span>
                    ))}
                  </div>

                  {/* Shared Results Filter Bar */}
                  <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white px-6 py-4 lg:flex-row lg:items-center">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Resultados para{' '}
                        {currentScan.query ? `“${currentScan.query}”` : 'Busca Geral'} — Valor Máximo Alvo:{' '}
                        {activeTargetPrice > 0 ? formatBRL(activeTargetPrice) : 'Sem limite'}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Ordenado do menor para o maior preço com links diretos para cada loja associada.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[200px] flex-1 sm:flex-none">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={tableSearch}
                          onChange={(e) => setTableSearch(e.target.value)}
                          placeholder="Filtrar produto..."
                          aria-label="Filtrar produtos encontrados"
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        />
                      </div>

                      <select
                        value={storeFilter}
                        onChange={(e) =>
                          setStoreFilter(e.target.value as StoreId | 'all')
                        }
                        aria-label="Filtrar por loja"
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="all">Todas as Lojas</option>
                        {STORES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>

                      <select
                        value={severityFilter}
                        onChange={(e) =>
                          setSeverityFilter(e.target.value as SeverityFilter)
                        }
                        aria-label="Filtrar por status"
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="all">Todos os Status</option>
                        <option value="confirmado">Confirmados por Você</option>
                      </select>

                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as SortOption)}
                        aria-label="Ordenar resultados"
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="price_asc">Menor Preço R$</option>
                        <option value="savings_desc">Maior Economia R$</option>
                        <option value="discount_desc">Maior Desconto %</option>
                      </select>
                    </div>
                  </div>

                  {/* LISTA 1 (Superior): Produtos com preço igual ou abaixo do Valor Máximo Alvo */}
                  <section
                    aria-labelledby="lista-1-heading"
                    className="rounded-lg border border-slate-200 bg-white"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
                      <div>
                        <h3
                          id="lista-1-heading"
                          className="text-sm font-semibold text-slate-900"
                        >
                          Produtos Até {activeTargetPrice > 0 ? formatBRL(activeTargetPrice) : 'o Valor Alvo'} ({list1Items.length})
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Tudo o que foi encontrado com preço igual ou abaixo do Valor Máximo Alvo, ordenado do menor para o maior preço.
                        </p>
                      </div>
                    </div>

                    {list1Items.length === 0 ? (
                      <div className="px-6 py-6 text-center">
                        <p className="text-sm font-semibold text-amber-900">
                          Nenhum preço atingiu o Valor Máximo Alvo de{' '}
                          {activeTargetPrice > 0 ? formatBRL(activeTargetPrice) : 'referência'}.
                        </p>
                        <p className="mt-1 text-xs text-slate-600">
                          Veja abaixo o menor preço atual encontrado em cada loja associada e os links diretos para abrir cada página.
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                              <th className="py-3 pl-6 pr-4">Produto</th>
                              <th className="px-4 py-3">Loja / Site</th>
                              <th className="px-4 py-3 text-right">Valor Encontrado</th>
                              <th className="px-4 py-3 text-right">Diferença p/ Alvo</th>
                              <th className="py-3 pl-4 pr-6 text-right">Link Direto</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {list1Items.map((item) => {
                              const storeDomain = STORE_MAP[item.storeId]?.domain;
                              const isDiscarded =
                                item.verificationStatus === 'falso_positivo';
                              const isConfirmed =
                                item.verificationStatus === 'confirmado';
                              const diffFromTarget =
                                activeTargetPrice > 0
                                  ? Number((activeTargetPrice - item.foundPrice).toFixed(2))
                                  : 0;

                              return (
                                <tr
                                  key={item.id}
                                  onClick={() => setSelectedItemId(item.id)}
                                  className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                                    isDiscarded ? 'opacity-55' : ''
                                  }`}
                                >
                                  <td className="max-w-md py-3.5 pl-6 pr-4 align-top">
                                    <p className="font-medium text-slate-900 line-clamp-2">
                                      {item.productName}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                      <span>{item.category}</span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-medium text-emerald-700">
                                        Dentro do Valor Alvo
                                      </span>
                                      {isConfirmed && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="font-semibold text-emerald-700">
                                            Confirmado
                                          </span>
                                        </>
                                      )}
                                      {isDiscarded && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="text-slate-500">
                                            Descartado
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  </td>

                                  <td className="px-4 py-3.5 align-top whitespace-nowrap">
                                    <span className="block text-sm font-medium text-slate-800">
                                      {item.storeName}
                                    </span>
                                    {storeDomain && (
                                      <span className="block font-mono text-xs text-slate-500">
                                        {storeDomain}
                                      </span>
                                    )}
                                  </td>

                                  <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                                    <span className="font-mono text-base font-semibold text-emerald-700 tabular-nums">
                                      {formatBRL(item.foundPrice)}
                                    </span>
                                  </td>

                                  <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                                    <span className="block font-mono text-xs font-medium text-emerald-700 tabular-nums">
                                      {diffFromTarget > 0
                                        ? `${formatBRL(diffFromTarget)} abaixo`
                                        : 'No valor exato'}
                                    </span>
                                  </td>

                                  <td
                                    className="py-3.5 pl-4 pr-6 text-right align-top whitespace-nowrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="inline-flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setSelectedItemId(item.id)}
                                        className="inline-flex min-h-[36px] items-center rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-100 hover:text-slate-900"
                                      >
                                        Inspecionar
                                      </button>
                                      <a
                                        href={item.productUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        aria-label={`Abrir ${item.productName} na ${item.storeName}`}
                                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-blue-800"
                                      >
                                        <span>Abrir na {item.storeName}</span>
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* LISTA 2 (Inferior): Menor preço atual encontrado em cada loja associada */}
                  {(list1Items.length === 0 || list2Items.length > 0) && (
                    <section
                      aria-labelledby="lista-2-heading"
                      className="rounded-lg border border-amber-200 bg-white"
                    >
                      <div className="border-b border-amber-200 bg-amber-50/70 px-6 py-4">
                        <h3
                          id="lista-2-heading"
                          className="text-sm font-semibold text-amber-950"
                        >
                          {list1Items.length === 0
                            ? 'Nenhum site atingiu o Valor Máximo Alvo — Menor preço atual em cada loja associada'
                            : `Menores preços acima do Valor Máximo Alvo (${list2Items.length})`}
                        </h3>
                        <p className="mt-0.5 text-xs font-medium text-amber-900">
                          {list1Items.length === 0
                            ? `Nenhum preço encontrado igual ou abaixo de ${activeTargetPrice > 0 ? formatBRL(activeTargetPrice) : 'seu alvo'}. Menor preço atual encontrado em cada loja associada (ordenado do menor para o maior):`
                            : 'Estes itens ultrapassaram o Valor Máximo Alvo, ordenados pelo menor preço encontrado por loja:'}
                        </p>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                              <th className="py-3 pl-6 pr-4">Produto</th>
                              <th className="px-4 py-3">Loja / Site</th>
                              <th className="px-4 py-3 text-right">Menor Valor Encontrado</th>
                              <th className="px-4 py-3 text-right">Acima do Alvo</th>
                              <th className="py-3 pl-4 pr-6 text-right">Link Direto</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {list2Items.map((item) => {
                              const storeDomain = STORE_MAP[item.storeId]?.domain;
                              const isDiscarded =
                                item.verificationStatus === 'falso_positivo';
                              const isConfirmed =
                                item.verificationStatus === 'confirmado';
                              const excess =
                                activeTargetPrice > 0
                                  ? Number((item.foundPrice - activeTargetPrice).toFixed(2))
                                  : 0;

                              return (
                                <tr
                                  key={item.id}
                                  onClick={() => setSelectedItemId(item.id)}
                                  className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                                    isDiscarded ? 'opacity-55' : ''
                                  }`}
                                >
                                  <td className="max-w-md py-3.5 pl-6 pr-4 align-top">
                                    <p className="font-medium text-slate-900 line-clamp-2">
                                      {item.productName}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                      <span>{item.category}</span>
                                      {isConfirmed && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="font-semibold text-emerald-700">
                                            Confirmado
                                          </span>
                                        </>
                                      )}
                                      {isDiscarded && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="text-slate-500">
                                            Descartado
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  </td>

                                  <td className="px-4 py-3.5 align-top whitespace-nowrap">
                                    <span className="block text-sm font-medium text-slate-800">
                                      {item.storeName}
                                    </span>
                                    {storeDomain && (
                                      <span className="block font-mono text-xs text-slate-500">
                                        {storeDomain}
                                      </span>
                                    )}
                                  </td>

                                  <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                                    <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                                      {formatBRL(item.foundPrice)}
                                    </span>
                                  </td>

                                  <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                                    <span className="font-mono text-xs font-medium text-amber-800 tabular-nums">
                                      {excess > 0 ? `+${formatBRL(excess)}` : '—'}
                                    </span>
                                  </td>

                                  <td
                                    className="py-3.5 pl-4 pr-6 text-right align-top whitespace-nowrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="inline-flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setSelectedItemId(item.id)}
                                        className="inline-flex min-h-[36px] items-center rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-100 hover:text-slate-900"
                                      >
                                        Inspecionar
                                      </button>
                                      <a
                                        href={item.productUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        aria-label={`Abrir ${item.productName} na ${item.storeName}`}
                                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800"
                                      >
                                        <span>Abrir na {item.storeName}</span>
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}

                            {/* When no item reached target price, show direct links for associated stores without a recorded price yet */}
                            {list1Items.length === 0 &&
                              currentScan.storesScanned
                                .filter(
                                  (s) =>
                                    (storeFilter === 'all' || s.storeId === storeFilter) &&
                                    !list2Items.some((item) => item.storeId === s.storeId),
                                )
                                .map((s) => {
                                  const storeDef = STORE_MAP[s.storeId];
                                  const searchTerm =
                                    currentScan.query.trim() ||
                                    CATEGORIES.find((c) => c.id === currentScan.category)?.label ||
                                    'ofertas';
                                  const directHref = currentScan.query.trim()
                                    ? buildFallbackStoreSearchUrl(s.storeId, currentScan.query.trim())
                                    : `https://www.${storeDef.domain}`;

                                  return (
                                    <tr key={`store-fallback-${s.storeId}`} className="bg-slate-50/40">
                                      <td className="max-w-md py-3.5 pl-6 pr-4 align-top">
                                        <p className="font-medium text-slate-700">
                                          {currentScan.query.trim()
                                            ? currentScan.query.trim()
                                            : `Busca em ${CATEGORIES.find((c) => c.id === currentScan.category)?.label ?? 'Ofertas'}`}
                                        </p>
                                        <p className="mt-0.5 text-xs text-slate-500">
                                          Preço ainda não registrado nesta sessão — consulte o menor valor atual no site.
                                        </p>
                                      </td>

                                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                                        <span className="block text-sm font-medium text-slate-800">
                                          {s.storeName}
                                        </span>
                                        <span className="block font-mono text-xs text-slate-500">
                                          {storeDef.domain}
                                        </span>
                                      </td>

                                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                                        <span className="text-xs font-medium text-slate-500">
                                          Consultar no site
                                        </span>
                                      </td>

                                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                                        <span className="text-xs text-slate-400">—</span>
                                      </td>

                                      <td className="py-3.5 pl-4 pr-6 text-right align-top whitespace-nowrap">
                                        <a
                                          href={directHref}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          aria-label={`Consultar ${searchTerm} na ${s.storeName}`}
                                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-900 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-100"
                                        >
                                          <span>Ver menor preço na {s.storeName}</span>
                                          <ExternalLink className="h-3 w-3 shrink-0" />
                                        </a>
                                      </td>
                                    </tr>
                                  );
                                })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {/* Verified Search Grounding Sources Footer */}
                  {currentScan.sources.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-white px-6 py-4">
                      <h3 className="text-xs font-semibold text-slate-500">
                        Fontes Web Consultadas Nesta Varredura ({currentScan.sources.length})
                      </h3>
                      <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-2">
                        {currentScan.sources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex max-w-xs items-center gap-1.5 text-xs text-blue-700 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{src.title}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'audit' && <AuditPanel backendAvailable={backendAvailable} />}

          {activeTab === 'history' && (
            <HistoryView
              history={history}
              onLoadScan={(scan) => {
                setCurrentScan(scan);
                setActiveTab('scan');
              }}
              onClearHistory={() => setHistory([])}
              onStartNewScan={() => setActiveTab('scan')}
            />
          )}

          {activeTab === 'stores' && (
            <StoresDirectory onScanSingleStore={handleScanSingleStore} />
          )}
        </main>
      </div>

      {/* Product Detail Inspection Drawer */}
      <AnomalyDetailDrawer
        item={selectedItem}
        onClose={() => setSelectedItemId(null)}
        onUpdateStatus={handleUpdateItemStatus}
      />
    </div>
  );
}
