import { CATEGORIES, STORE_MAP, STORES, buildFallbackStoreSearchUrl } from '../constants/stores.ts';
import type {
  CategoryId,
  ProductAnomaly,
  ScanResponsePayload,
  StoreDefinition,
  StoreId,
  VerifyProductResponse,
} from '../types.ts';

export function parsePriceNumber(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val
      .replace(/R\$/gi, '')
      .replace(/\s+/g, '')
      .replace(/\.(?=\d{3}(?:\D|$))/g, '')
      .replace(',', '.');
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function isValidHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function detectStoreFromUrl(url: string): StoreDefinition | null {
  const lower = url.toLowerCase();
  return STORES.find((store) => lower.includes(store.domain)) ?? null;
}

export function buildComparatorUrls(term: string): Array<{ name: string; url: string }> {
  const clean = term.trim() || 'ofertas hardware smartphones';
  const encoded = encodeURIComponent(clean);
  return [
    {
      name: 'Buscapé',
      url: `https://www.buscape.com.br/search?q=${encoded}`,
    },
    {
      name: 'Zoom',
      url: `https://www.zoom.com.br/search?q=${encoded}`,
    },
    {
      name: 'Google Shopping',
      url: `https://www.google.com/search?tbm=shop&q=${encoded}`,
    },
  ];
}

export interface ManualObservationInput {
  productName: string;
  storeId: StoreId;
  category: CategoryId;
  foundPrice: number;
  marketAveragePrice: number;
  productUrl?: string;
  sellerInfo?: string;
  minDiscountPercent: number;
}

export function analyzePriceObservation(input: ManualObservationInput): ProductAnomaly | null {
  const productName = input.productName.trim();
  if (!productName) return null;

  const foundPrice = Number(input.foundPrice);
  const marketAveragePrice = Number(input.marketAveragePrice);

  if (
    !Number.isFinite(foundPrice) ||
    !Number.isFinite(marketAveragePrice) ||
    foundPrice <= 0 ||
    marketAveragePrice <= 0
  ) {
    return null;
  }

  const discountPercent = Math.round(
    ((marketAveragePrice - foundPrice) / marketAveragePrice) * 100,
  );
  const savingsAmount = Number((marketAveragePrice - foundPrice).toFixed(2));
  const store = STORE_MAP[input.storeId];
  const categoryObj = CATEGORIES.find((c) => c.id === input.category) ?? CATEGORIES[0];

  const rawUrl = (input.productUrl ?? '').trim();
  const validDirect = isValidHttpUrl(rawUrl) && rawUrl.toLowerCase().includes(store.domain);
  const resolvedUrl = isValidHttpUrl(rawUrl)
    ? rawUrl
    : buildFallbackStoreSearchUrl(store.id, productName);

  const severity: ProductAnomaly['severity'] =
    discountPercent >= 60
      ? 'bug_provavel'
      : discountPercent >= input.minDiscountPercent
        ? 'abaixo_mercado'
        : 'referencia';

  const reason =
    discountPercent >= 60
      ? `Desvio extremo de ${discountPercent}% abaixo da média informada — possível erro de digitação ou bug de preço.`
      : discountPercent >= input.minDiscountPercent
        ? `Valor ${discountPercent}% abaixo da média informada de mercado.`
        : discountPercent > 0
          ? `Valor ${discountPercent}% abaixo da média informada (abaixo do limite de ${input.minDiscountPercent}%).`
          : 'Preço igual ou acima da média de referência informada.';

  const comparators = buildComparatorUrls(productName);

  return {
    id: `${store.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    productName,
    category: categoryObj.label,
    storeId: store.id,
    storeName: store.name,
    foundPrice: Number(foundPrice.toFixed(2)),
    marketAveragePrice: Number(marketAveragePrice.toFixed(2)),
    discountPercent,
    savingsAmount,
    severity,
    reason,
    riskNotes:
      'Conferir se o vendedor é oficial ou marketplace terceiro, se o produto é novo (não reembalado/vitrine) e se corresponde ao item completo.',
    productUrl: resolvedUrl,
    isDirectProductUrl: validDirect,
    sellerInfo: input.sellerInfo?.trim() || `${store.name} (verificação manual)`,
    confidence: validDirect ? 'alta' : 'media',
    sources: comparators.map((c) => ({
      title: `Comparar no ${c.name}`,
      url: c.url,
    })),
    verificationStatus: 'pendente',
  };
}

export function getLowestPricePerProductStore(items: ProductAnomaly[]): ProductAnomaly[] {
  const bestByProductAndStore = new Map<string, ProductAnomaly>();

  for (const item of items) {
    const normalizedName = item.productName.trim().toLowerCase().replace(/\s+/g, ' ');
    const key = `${item.storeId}::${normalizedName}`;
    const existing = bestByProductAndStore.get(key);
    if (!existing || item.foundPrice < existing.foundPrice) {
      bestByProductAndStore.set(key, item);
    }
  }

  return Array.from(bestByProductAndStore.values()).sort(
    (a, b) => a.foundPrice - b.foundPrice || b.discountPercent - a.discountPercent,
  );
}

export function buildClientScanPayload(params: {
  stores: StoreId[];
  category: CategoryId;
  query: string;
  minDiscountPercent: number;
  items: ProductAnomaly[];
}): ScanResponsePayload {
  const allowedStores = new Set<StoreId>(params.stores);
  const queryTerm = params.query.trim().toLowerCase();

  const relevantItems = params.items
    .filter((item) => {
      if (!allowedStores.has(item.storeId)) return false;
      if (queryTerm) {
        const matchesQuery =
          item.productName.toLowerCase().includes(queryTerm) ||
          item.category.toLowerCase().includes(queryTerm);
        if (!matchesQuery) return false;
      }
      return true;
    })
    .map((item) => {
      const severity: ProductAnomaly['severity'] =
        item.discountPercent >= 60
          ? 'bug_provavel'
          : item.discountPercent >= params.minDiscountPercent
            ? 'abaixo_mercado'
            : 'referencia';

      const reason =
        item.discountPercent >= 60
          ? `Desvio extremo de ${item.discountPercent}% abaixo da média informada — possível erro de digitação ou bug de preço.`
          : item.discountPercent >= params.minDiscountPercent
            ? `Valor ${item.discountPercent}% abaixo da média informada de mercado.`
            : item.discountPercent > 0
              ? `Valor ${item.discountPercent}% abaixo da média informada (abaixo do limite de ${params.minDiscountPercent}%).`
              : 'Preço igual ou acima da média de referência informada.';

      return {
        ...item,
        severity,
        reason,
      };
    });

  // Lista 1: produtos que atingiram ou superaram a porcentagem configurada, ordenados pelo menor valor
  const anomalies = relevantItems
    .filter((item) => item.discountPercent >= params.minDiscountPercent)
    .sort((a, b) => a.foundPrice - b.foundPrice || b.discountPercent - a.discountPercent);

  // Lista 2: produtos que não atingiram a porcentagem configurada, menor valor por produto/loja
  const rawReferences = relevantItems.filter(
    (item) => item.discountPercent < params.minDiscountPercent,
  );
  const references = getLowestPricePerProductStore(rawReferences);

  const storesScanned = params.stores.map((storeId) => {
    const store = STORE_MAP[storeId];
    const count = anomalies.filter((item) => item.storeId === storeId).length;
    return {
      storeId,
      storeName: store.name,
      status: count > 0 ? ('sucesso' as const) : ('sem_anomalias' as const),
      itemsFound: count,
    };
  });

  const searchTerm =
    params.query.trim() ||
    CATEGORIES.find((c) => c.id === params.category)?.keywords ||
    'ofertas';

  return {
    scanId: `local-${Date.now()}`,
    scannedAt: new Date().toISOString(),
    category: params.category,
    query: params.query.trim(),
    minDiscountPercent: params.minDiscountPercent,
    storesScanned,
    anomalies,
    references,
    sources: buildComparatorUrls(searchTerm).map((c) => ({
      title: `Comparar "${searchTerm}" no ${c.name}`,
      url: c.url,
    })),
  };
}

export function parseBatchObservations(
  rawText: string,
  defaultStoreId: StoreId,
  category: CategoryId,
  minDiscountPercent: number,
): ProductAnomaly[] {
  const lines = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const items: ProductAnomaly[] = [];

  for (const line of lines) {
    const parts = line.split(/[|;]/).map((p) => p.trim());
    if (parts.length < 3) continue;

    const productName = parts[0];
    let storeId: StoreId = defaultStoreId;
    let foundPrice = 0;
    let marketAveragePrice = 0;
    let productUrl = '';

    if (parts.length === 3) {
      foundPrice = parsePriceNumber(parts[1]);
      marketAveragePrice = parsePriceNumber(parts[2]);
    } else {
      const maybeStore = parts[1].toLowerCase();
      const matchedStore = STORES.find(
        (s) => s.id === maybeStore || s.name.toLowerCase().includes(maybeStore),
      );
      if (matchedStore) {
        storeId = matchedStore.id;
        foundPrice = parsePriceNumber(parts[2]);
        marketAveragePrice = parsePriceNumber(parts[3]);
        productUrl = parts[4] ?? '';
      } else {
        foundPrice = parsePriceNumber(parts[1]);
        marketAveragePrice = parsePriceNumber(parts[2]);
        productUrl = parts[3] ?? '';
      }
    }

    if (productUrl) {
      const detected = detectStoreFromUrl(productUrl);
      if (detected) storeId = detected.id;
    }

    const item = analyzePriceObservation({
      productName,
      storeId,
      category,
      foundPrice,
      marketAveragePrice,
      productUrl,
      minDiscountPercent,
    });

    if (item) {
      items.push(item);
    }
  }

  return items;
}

export function analyzeClientAudit(params: {
  productOrUrl: string;
  announcedPrice: number | null;
  competitorInputs: Array<{ store: string; price: number }>;
}): VerifyProductResponse {
  const input = params.productOrUrl.trim();
  const isUrl = isValidHttpUrl(input);
  const detectedStore = isUrl ? detectStoreFromUrl(input) : null;

  const validCompetitors = params.competitorInputs
    .filter((c) => c.store.trim() && Number.isFinite(c.price) && c.price > 0)
    .map((c) => ({
      store: c.store.trim(),
      price: Number(c.price.toFixed(2)),
      url: '',
    }));

  const prices = validCompetitors.map((c) => c.price);
  const marketAveragePrice =
    prices.length > 0
      ? Number((prices.reduce((sum, p) => sum + p, 0) / prices.length).toFixed(2))
      : 0;
  const marketMinPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const marketMaxPrice = prices.length > 0 ? Math.max(...prices) : 0;

  let discountPercent: number | null = null;
  let verdict: VerifyProductResponse['verdict'] = 'preco_normal';

  if (params.announcedPrice !== null && marketAveragePrice > 0) {
    discountPercent = Math.round(
      ((marketAveragePrice - params.announcedPrice) / marketAveragePrice) * 100,
    );
    if (discountPercent >= 50) {
      verdict = 'bug_provavel';
    } else if (discountPercent >= 25) {
      verdict = 'abaixo_mercado';
    } else if (discountPercent <= -10) {
      verdict = 'acima_mercado';
    } else {
      verdict = 'preco_normal';
    }
  }

  let inferredName = input;
  if (isUrl) {
    try {
      const u = new URL(input);
      const slug = u.pathname
        .split('/')
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)[0];
      if (slug && slug.length > 4) {
        inferredName = decodeURIComponent(slug).replace(/[-_]+/g, ' ').trim();
      }
    } catch {
      // keep raw input
    }
  }

  const analysis =
    params.announcedPrice !== null && marketAveragePrice > 0
      ? discountPercent !== null && discountPercent >= 50
        ? `O valor informado está ${discountPercent}% abaixo da média calculada (${validCompetitors.length} referência(s)), forte indício de bug de preço ou anúncio incorreto.`
        : discountPercent !== null && discountPercent >= 25
          ? `O valor está ${discountPercent}% abaixo da média informada dos concorrentes — desconto expressivo que vale conferência.`
          : discountPercent !== null && discountPercent <= -10
            ? `O valor informado está ${Math.abs(discountPercent)}% acima da média dos concorrentes.`
            : 'O valor informado está dentro da faixa normal em relação às referências informadas.'
      : 'Comparação registrada localmente. Informe os preços dos concorrentes para calcular o percentual exato de desvio.';

  const riskFlags = [
    'Verifique se o produto é vendido e entregue pela loja oficial ou por marketplace terceiro.',
    'Confirme se o anúncio não se refere a acessório, peça avulsa, produto usado ou reembalado.',
    'Teste o CEP e o valor final no carrinho antes de concluir a compra.',
  ];

  const comparators = buildComparatorUrls(inferredName);

  return {
    checkedAt: new Date().toISOString(),
    productName: inferredName,
    storeDetected: detectedStore ? detectedStore.name : 'Análise Local (Navegador)',
    announcedPrice: params.announcedPrice,
    marketAveragePrice,
    marketMinPrice,
    marketMaxPrice,
    discountPercent,
    verdict,
    analysis,
    riskFlags,
    competitorPrices: validCompetitors,
    sources: comparators.map((c) => ({
      title: `Consultar "${inferredName}" no ${c.name}`,
      url: c.url,
    })),
  };
}

export async function checkBackendAvailable(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return false;
    const data = await res.json();
    return Boolean(data?.ok);
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}
