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
  marketAveragePrice?: number;
  maxTargetPrice?: number;
  productUrl?: string;
  sellerInfo?: string;
}

export function analyzePriceObservation(input: ManualObservationInput): ProductAnomaly | null {
  const productName = input.productName.trim();
  if (!productName) return null;

  const foundPrice = Number(input.foundPrice);
  if (!Number.isFinite(foundPrice) || foundPrice <= 0) {
    return null;
  }

  const rawRef =
    input.marketAveragePrice && Number.isFinite(input.marketAveragePrice) && input.marketAveragePrice > 0
      ? Number(input.marketAveragePrice)
      : input.maxTargetPrice && Number.isFinite(input.maxTargetPrice) && input.maxTargetPrice > 0
        ? Number(input.maxTargetPrice)
        : foundPrice;

  const discountPercent =
    rawRef > 0 ? Math.round(((rawRef - foundPrice) / rawRef) * 100) : 0;
  const savingsAmount = Number((rawRef - foundPrice).toFixed(2));
  const store = STORE_MAP[input.storeId];
  const categoryObj = CATEGORIES.find((c) => c.id === input.category) ?? CATEGORIES[0];

  const rawUrl = (input.productUrl ?? '').trim();
  const validDirect = isValidHttpUrl(rawUrl) && rawUrl.toLowerCase().includes(store.domain);
  const resolvedUrl = isValidHttpUrl(rawUrl)
    ? rawUrl
    : buildFallbackStoreSearchUrl(store.id, productName);

  const withinTarget =
    input.maxTargetPrice && input.maxTargetPrice > 0
      ? foundPrice <= input.maxTargetPrice
      : discountPercent >= 45;

  const severity: ProductAnomaly['severity'] =
    withinTarget && discountPercent >= 35
      ? 'bug_provavel'
      : withinTarget
        ? 'abaixo_mercado'
        : 'referencia';

  const reason =
    input.maxTargetPrice && input.maxTargetPrice > 0
      ? foundPrice <= input.maxTargetPrice
        ? `Preço dentro do Valor Máximo Alvo informado (R$ ${input.maxTargetPrice.toFixed(2)}).`
        : `Preço acima do Valor Máximo Alvo informado (R$ ${input.maxTargetPrice.toFixed(2)}).`
      : discountPercent > 0
        ? `Valor ${discountPercent}% abaixo da referência informada.`
        : 'Preço de referência registrado.';

  const comparators = buildComparatorUrls(productName);

  return {
    id: `${store.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    productName,
    category: categoryObj.label,
    storeId: store.id,
    storeName: store.name,
    foundPrice: Number(foundPrice.toFixed(2)),
    marketAveragePrice: Number(rawRef.toFixed(2)),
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

export function getLowestPricePerStore(items: ProductAnomaly[]): ProductAnomaly[] {
  const bestByStore = new Map<StoreId, ProductAnomaly>();

  for (const item of items) {
    const existing = bestByStore.get(item.storeId);
    if (!existing || item.foundPrice < existing.foundPrice) {
      bestByStore.set(item.storeId, item);
    }
  }

  return Array.from(bestByStore.values()).sort(
    (a, b) => a.foundPrice - b.foundPrice || b.discountPercent - a.discountPercent,
  );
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
  maxTargetPrice: number;
  items: ProductAnomaly[];
}): ScanResponsePayload {
  const allowedStores = new Set<StoreId>(params.stores);
  const queryTerm = params.query.trim().toLowerCase();
  const target = params.maxTargetPrice;

  const relevantItems = params.items
    .filter((item) => {
      if (!allowedStores.has(item.storeId)) return false;
      if (queryTerm) {
        const tokens = queryTerm.split(/\s+/).filter(Boolean);
        const haystack = `${item.productName} ${item.category} ${item.productUrl}`.toLowerCase();
        const matchesAll = tokens.every((tok) => haystack.includes(tok));
        if (!matchesAll) return false;
      }
      return true;
    })
    .map((item) => {
      const withinTarget = target > 0 ? item.foundPrice <= target : true;
      const severity: ProductAnomaly['severity'] = withinTarget
        ? item.discountPercent >= 35
          ? 'bug_provavel'
          : 'abaixo_mercado'
        : 'referencia';

      const reason =
        target > 0
          ? withinTarget
            ? `Encontrado por R$ ${item.foundPrice.toFixed(2)} — dentro do Valor Máximo Alvo (R$ ${target.toFixed(2)}).`
            : `Menor preço acima do Valor Máximo Alvo (R$ ${target.toFixed(2)}).`
          : item.reason;

      return {
        ...item,
        severity,
        reason,
      };
    });

  // Lista 1: tudo com preço igual ou abaixo do Valor Máximo Alvo, ordenado do menor para o maior preço
  const withinTargetItems = relevantItems
    .filter((item) => (target > 0 ? item.foundPrice <= target : true))
    .sort((a, b) => a.foundPrice - b.foundPrice || b.discountPercent - a.discountPercent);

  // Lista 2: itens acima do valor alvo — menor preço atual por loja associada (ou por produto/loja)
  const aboveTargetItems = relevantItems.filter(
    (item) => target > 0 && item.foundPrice > target,
  );
  const references =
    withinTargetItems.length === 0
      ? getLowestPricePerStore(aboveTargetItems)
      : getLowestPricePerProductStore(aboveTargetItems);

  const storesScanned = params.stores.map((storeId) => {
    const store = STORE_MAP[storeId];
    const count = withinTargetItems.filter((item) => item.storeId === storeId).length;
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
    maxTargetPrice: target,
    storesScanned,
    anomalies: withinTargetItems,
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
  maxTargetPrice: number,
): ProductAnomaly[] {
  const lines = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const items: ProductAnomaly[] = [];

  for (const line of lines) {
    const parts = line.split(/[|;]/).map((p) => p.trim());
    if (parts.length < 2) continue;

    const productName = parts[0];
    let storeId: StoreId = defaultStoreId;
    let foundPrice = 0;
    let marketAveragePrice = 0;
    let productUrl = '';

    if (parts.length === 2) {
      foundPrice = parsePriceNumber(parts[1]);
    } else if (parts.length === 3) {
      const maybeStore = parts[1].toLowerCase();
      const matchedStore = STORES.find(
        (s) => s.id === maybeStore || s.name.toLowerCase().includes(maybeStore),
      );
      if (matchedStore) {
        storeId = matchedStore.id;
        foundPrice = parsePriceNumber(parts[2]);
      } else {
        foundPrice = parsePriceNumber(parts[1]);
        if (isValidHttpUrl(parts[2])) {
          productUrl = parts[2];
        } else {
          marketAveragePrice = parsePriceNumber(parts[2]);
        }
      }
    } else if (parts.length === 4) {
      const maybeStore = parts[1].toLowerCase();
      const matchedStore = STORES.find(
        (s) => s.id === maybeStore || s.name.toLowerCase().includes(maybeStore),
      );
      if (matchedStore) {
        storeId = matchedStore.id;
        foundPrice = parsePriceNumber(parts[2]);
        if (isValidHttpUrl(parts[3])) {
          productUrl = parts[3];
        } else {
          marketAveragePrice = parsePriceNumber(parts[3]);
        }
      } else {
        foundPrice = parsePriceNumber(parts[1]);
        marketAveragePrice = parsePriceNumber(parts[2]);
        productUrl = parts[3] ?? '';
      }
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
      marketAveragePrice: marketAveragePrice > 0 ? marketAveragePrice : undefined,
      maxTargetPrice: maxTargetPrice > 0 ? maxTargetPrice : undefined,
      productUrl,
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
