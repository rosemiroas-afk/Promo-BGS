import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { CATEGORIES, STORE_MAP, STORES, buildFallbackStoreSearchUrl } from './src/constants/stores.ts';
import type {
  CategoryId,
  GroundingSource,
  ProductAnomaly,
  ScanRequestPayload,
  ScanResponsePayload,
  StoreDefinition,
  StoreId,
  StoreScanSummary,
  VerifyProductRequest,
  VerifyProductResponse,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no ambiente do servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonFromText<T>(rawText: string | undefined): T | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();

  // Try direct parse first
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Strip markdown code fences if present
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
      try {
        return JSON.parse(fenceMatch[1].trim()) as T;
      } catch {
        // continue
      }
    }

    // Extract outermost JSON object
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // continue
      }
    }
  }

  return null;
}

function extractGroundingSources(response: any): GroundingSource[] {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seen = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (typeof uri === 'string' && uri.startsWith('http') && !seen.has(uri)) {
      seen.add(uri);
      sources.push({
        url: uri,
        title: typeof title === 'string' && title.trim() ? title.trim() : uri,
      });
    }
  }
  return sources;
}

function parsePriceNumber(val: unknown): number {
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

function isValidHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

interface RawGeminiItem {
  productName?: string;
  category?: string;
  foundPrice?: number | string;
  marketAveragePrice?: number | string;
  reason?: string;
  riskNotes?: string;
  productUrl?: string;
  sellerInfo?: string;
  confidence?: string;
}

interface RawStoreScanResult {
  items?: RawGeminiItem[];
}

async function scanSingleStore(
  ai: GoogleGenAI,
  store: StoreDefinition,
  category: CategoryId,
  query: string,
  minDiscountPercent: number,
  maxTargetPrice?: number,
): Promise<{
  summary: StoreScanSummary;
  anomalies: ProductAnomaly[];
  references: ProductAnomaly[];
  sources: GroundingSource[];
}> {
  const categoryObj = CATEGORIES.find((c) => c.id === category) ?? CATEGORIES[0];
  const todayStr = new Date().toISOString().slice(0, 10);

  const targetFocus = query.trim()
    ? `Produto ou código pesquisado pelo usuário: "${query.trim()}". Busque preços atuais desse produto na loja ${store.name} (${store.domain}) e compare com a média de mercado no Brasil.${
        maxTargetPrice
          ? ` O usuário definiu um Valor Máximo Alvo de R$ ${maxTargetPrice.toFixed(2)}. Retorne ofertas com preço igual ou abaixo desse alvo e também o menor preço atual disponível na loja caso esteja acima.`
          : ''
      }`
    : `Categoria foco: ${categoryObj.label} (${categoryObj.keywords}). Busque ofertas recentes, menores preços reais e possíveis bugs de preço na loja ${store.name} (${store.domain})${
        maxTargetPrice ? ` com foco em itens até R$ ${maxTargetPrice.toFixed(2)}` : ''
      }.`;

  const prompt = `Você é um analista de preços do varejo brasileiro (data de referência: ${todayStr}).
Execute pesquisas reais na web via Google Search para verificar preços atuais na loja "${store.name}" (domínio ${store.domain}).

${targetFocus}

REGRAS ESTRITAS:
1. Retorne APENAS produtos reais e preços reais encontrados nos resultados de busca. NUNCA invente produtos, valores ou URLs fictícias.
2. Para cada produto relevante encontrado na loja ${store.name}, informe:
   - "foundPrice": preço à vista/atual em Reais (número decimal, ex: 1899.90) encontrado na ${store.name}.
   - "marketAveragePrice": preço médio normal de mercado no Brasil em Reais (número decimal, ex: 3499.00) verificado em outras lojas ou histórico (Zoom/Buscapé).
   - ${
     maxTargetPrice
       ? `Inclua itens com preço igual ou abaixo de R$ ${maxTargetPrice.toFixed(2)} e também os menores preços reais encontrados na loja.`
       : `Inclua itens com desconto expressivo (especialmente >= ${minDiscountPercent}% abaixo do mercado) e também os menores preços reais encontrados.`
   }
   - "reason": explicação objetiva em português.
   - "riskNotes": alerta prático de verificação manual.
   - "productUrl": URL real da oferta na ${store.domain} ou fonte real encontrada na busca (se não tiver o link direto do produto, deixe string vazia "").
   - "sellerInfo": vendido/entregue por quem (se visível na busca, senão "${store.name} / Verificar anúncio").
   - "confidence": "alta" se o preço e anúncio direto da loja apareceram claramente na busca, ou "media" se veio de agregador/comparador.

Responda EXCLUSIVAMENTE com um JSON válido neste formato (sem texto antes ou depois):
{
  "items": [
    {
      "productName": "Nome completo do produto",
      "category": "Categoria",
      "foundPrice": 1299.90,
      "marketAveragePrice": 2899.00,
      "reason": "Motivo do preço",
      "riskNotes": "Cuidados ao verificar manualmente",
      "productUrl": "https://...",
      "sellerInfo": "Vendido por ...",
      "confidence": "alta"
    }
  ]
}`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const sources = extractGroundingSources(response);
    const parsed = extractJsonFromText<RawStoreScanResult>(response.text);
    const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];

    const anomalies: ProductAnomaly[] = [];
    const references: ProductAnomaly[] = [];

    for (let idx = 0; idx < rawItems.length; idx++) {
      const item = rawItems[idx];
      const productName = typeof item.productName === 'string' ? item.productName.trim() : '';
      if (!productName) continue;

      const foundPrice = parsePriceNumber(item.foundPrice);
      const rawMarket = parsePriceNumber(item.marketAveragePrice);
      const marketAveragePrice = rawMarket > 0 ? rawMarket : maxTargetPrice || foundPrice;

      if (foundPrice <= 0) {
        continue;
      }

      const discountPercent =
        marketAveragePrice > 0
          ? Math.round(((marketAveragePrice - foundPrice) / marketAveragePrice) * 100)
          : 0;

      if (!maxTargetPrice && (foundPrice >= marketAveragePrice || discountPercent < 10 || discountPercent > 98)) {
        continue;
      }

      const savingsAmount = Number((marketAveragePrice - foundPrice).toFixed(2));
      const rawUrl = typeof item.productUrl === 'string' ? item.productUrl.trim() : '';
      const validDirect = isValidHttpUrl(rawUrl) && rawUrl.toLowerCase().includes(store.domain);
      const fallbackOrSourceUrl = isValidHttpUrl(rawUrl)
        ? rawUrl
        : buildFallbackStoreSearchUrl(store.id, productName);

      const matchingSources = sources.filter((s) =>
        s.url.toLowerCase().includes(store.domain),
      );
      const itemSources = (matchingSources.length > 0 ? matchingSources : sources).slice(0, 4);

      const withinTarget = maxTargetPrice ? foundPrice <= maxTargetPrice : discountPercent >= minDiscountPercent;

      const severity: ProductAnomaly['severity'] =
        discountPercent >= 60
          ? 'bug_provavel'
          : withinTarget
            ? 'abaixo_mercado'
            : 'referencia';

      const anomalyObj: ProductAnomaly = {
        id: `${store.id}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        productName,
        category:
          typeof item.category === 'string' && item.category.trim()
            ? item.category.trim()
            : categoryObj.label,
        storeId: store.id,
        storeName: store.name,
        foundPrice: Number(foundPrice.toFixed(2)),
        marketAveragePrice: Number(marketAveragePrice.toFixed(2)),
        discountPercent,
        savingsAmount,
        severity,
        reason:
          typeof item.reason === 'string' && item.reason.trim()
            ? item.reason.trim()
            : maxTargetPrice
              ? withinTarget
                ? `Dentro do Valor Máximo Alvo (R$ ${maxTargetPrice.toFixed(2)}).`
                : `Acima do Valor Máximo Alvo (R$ ${maxTargetPrice.toFixed(2)}).`
              : `Valor ${discountPercent}% abaixo da média estimada de mercado.`,
        riskNotes:
          typeof item.riskNotes === 'string' && item.riskNotes.trim()
            ? item.riskNotes.trim()
            : 'Conferir vendedor, voltagem, condição (novo vs reembalado) e estoque na página oficial.',
        productUrl: fallbackOrSourceUrl,
        isDirectProductUrl: validDirect,
        sellerInfo:
          typeof item.sellerInfo === 'string' && item.sellerInfo.trim()
            ? item.sellerInfo.trim()
            : `${store.name} (verificar vendedor no anúncio)`,
        confidence: item.confidence === 'alta' && validDirect ? 'alta' : 'media',
        sources: itemSources,
        verificationStatus: 'pendente',
      };

      if (withinTarget) {
        anomalies.push(anomalyObj);
      } else {
        references.push(anomalyObj);
      }
    }

    return {
      summary: {
        storeId: store.id,
        storeName: store.name,
        status: anomalies.length > 0 ? 'sucesso' : 'sem_anomalias',
        itemsFound: anomalies.length,
      },
      anomalies,
      references,
      sources,
    };
  } catch (err: any) {
    console.error(`Erro ao varrer loja ${store.name}:`, err?.message || err);
    return {
      summary: {
        storeId: store.id,
        storeName: store.name,
        status: 'erro',
        itemsFound: 0,
        errorMessage: err?.message || 'Falha na consulta ao varejista.',
      },
      anomalies: [],
      references: [],
      sources: [],
    };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.post('/api/scan', async (req, res) => {
    try {
      const body = req.body as Partial<ScanRequestPayload>;
      const validStoreIds = new Set<StoreId>(STORES.map((s) => s.id));
      const requestedStores = Array.isArray(body.stores)
        ? body.stores.filter((id): id is StoreId => validStoreIds.has(id))
        : [];

      if (requestedStores.length === 0) {
        res.status(400).json({ error: 'Selecione pelo menos uma loja para iniciar a varredura manual.' });
        return;
      }

      const category: CategoryId = CATEGORIES.some((c) => c.id === body.category)
        ? (body.category as CategoryId)
        : 'all';
      const query = typeof body.query === 'string' ? body.query.slice(0, 140) : '';
      const rawTarget = Number(body.maxTargetPrice);
      const maxTargetPrice =
        Number.isFinite(rawTarget) && rawTarget > 0 ? Number(rawTarget.toFixed(2)) : undefined;
      const rawThreshold = Number(body.minDiscountPercent);
      const minDiscountPercent =
        Number.isFinite(rawThreshold) && rawThreshold >= 15 && rawThreshold <= 90
          ? Math.round(rawThreshold)
          : 40;

      const ai = getGeminiClient();

      // Run all selected stores in parallel for fast manual sweep
      const storeTasks = requestedStores.map((storeId) =>
        scanSingleStore(ai, STORE_MAP[storeId], category, query, minDiscountPercent, maxTargetPrice),
      );

      const settled = await Promise.all(storeTasks);

      // If all stores errored due to API key / quota, surface the error clearly
      const allFailed = settled.every((r) => r.summary.status === 'erro');
      if (allFailed) {
        const firstError = settled[0]?.summary.errorMessage || 'Erro ao consultar o serviço de busca.';
        res.status(502).json({ error: firstError });
        return;
      }

      const allItems = settled.flatMap((r) => [...r.anomalies, ...r.references]);

      let anomalies: ProductAnomaly[];
      let references: ProductAnomaly[];

      if (maxTargetPrice !== undefined) {
        anomalies = allItems
          .filter((item) => item.foundPrice <= maxTargetPrice)
          .sort((a, b) => a.foundPrice - b.foundPrice);
        references = allItems
          .filter((item) => item.foundPrice > maxTargetPrice)
          .sort((a, b) => a.foundPrice - b.foundPrice);
      } else {
        anomalies = settled
          .flatMap((r) => r.anomalies)
          .sort((a, b) => a.foundPrice - b.foundPrice);
        references = settled
          .flatMap((r) => r.references)
          .sort((a, b) => a.foundPrice - b.foundPrice);
      }

      const sourceMap = new Map<string, GroundingSource>();
      for (const r of settled) {
        for (const s of r.sources) {
          if (!sourceMap.has(s.url)) {
            sourceMap.set(s.url, s);
          }
        }
      }

      const payload: ScanResponsePayload = {
        scanId: `scan-${Date.now()}`,
        scannedAt: new Date().toISOString(),
        category,
        query: query.trim(),
        maxTargetPrice,
        minDiscountPercent,
        storesScanned: settled.map((r) => r.summary),
        anomalies,
        references,
        sources: Array.from(sourceMap.values()).slice(0, 20),
      };

      res.json(payload);
    } catch (err: any) {
      console.error('Erro em /api/scan:', err);
      const message = err?.message || 'Erro interno ao executar varredura.';
      const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/verify-url', async (req, res) => {
    try {
      const body = req.body as Partial<VerifyProductRequest>;
      const productOrUrl = typeof body.productOrUrl === 'string' ? body.productOrUrl.trim() : '';
      if (!productOrUrl || productOrUrl.length < 3) {
        res.status(400).json({ error: 'Informe um nome de produto ou URL válida para auditar.' });
        return;
      }

      const announcedPrice =
        body.announcedPrice !== undefined && Number.isFinite(Number(body.announcedPrice)) && Number(body.announcedPrice) > 0
          ? Number(body.announcedPrice)
          : null;

      const ai = getGeminiClient();
      const isUrl = isValidHttpUrl(productOrUrl);

      const prompt = `Você é um auditor de preços do varejo brasileiro.
O usuário deseja verificar manualmente se o produto abaixo está com um "bug de preço" (muito abaixo do mercado) ou em valor normal.

Entrada do usuário: "${productOrUrl}"
${announcedPrice !== null ? `Preço anunciado informado pelo usuário: R$ ${announcedPrice.toFixed(2)}` : 'Preço anunciado não informado (extraia da página ou da busca se possível).'}

Pesquise na web os preços atuais desse exato produto nos grandes varejistas do Brasil (Mercado Livre, Magazine Luiza, Casas Bahia, Ponto Frio, Kabum, Terabyte, Amazon BR) e comparadores (Buscapé, Zoom).

Responda EXCLUSIVAMENTE com um JSON válido neste formato:
{
  "productName": "Nome completo identificado do produto",
  "storeDetected": "Loja do anúncio ou 'Comparativo Geral'",
  "announcedPrice": ${announcedPrice !== null ? announcedPrice : 'null ou número encontrado'},
  "marketAveragePrice": 2500.00,
  "marketMinPrice": 2199.00,
  "marketMaxPrice": 2999.00,
  "analysis": "Resumo objetivo comparando o valor anunciado com os concorrentes atuais no Brasil.",
  "riskFlags": [
    "Lista de pontos de atenção para verificação manual (ex: conferir se é vendedor oficial, se não é produto usado/vitrine, se é o modelo correto)"
  ],
  "competitorPrices": [
    {
      "store": "Nome da loja concorrente",
      "price": 2499.00,
      "url": "https://..."
    }
  ]
}`;

      let response: any;
      try {
        response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            tools: isUrl ? [{ googleSearch: {} }, { urlContext: {} }] : [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
      } catch (err) {
        // Fallback strictly to googleSearch if urlContext fails on a protected retail domain
        if (isUrl) {
          response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              tools: [{ googleSearch: {} }],
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          });
        } else {
          throw err;
        }
      }

      const sources = extractGroundingSources(response);
      const raw = extractJsonFromText<any>(response.text);

      if (!raw || !raw.productName) {
        res.status(502).json({
          error: 'Não foi possível estruturar a auditoria desse item. Tente informar o nome completo do produto.',
        });
        return;
      }

      const parsedAnnounced =
        announcedPrice ?? (raw.announcedPrice !== null ? parsePriceNumber(raw.announcedPrice) || null : null);
      const marketAvg = parsePriceNumber(raw.marketAveragePrice);
      const marketMin = parsePriceNumber(raw.marketMinPrice) || marketAvg;
      const marketMax = parsePriceNumber(raw.marketMaxPrice) || marketAvg;

      let discountPercent: number | null = null;
      let verdict: VerifyProductResponse['verdict'] = 'preco_normal';

      if (parsedAnnounced !== null && marketAvg > 0) {
        discountPercent = Math.round(((marketAvg - parsedAnnounced) / marketAvg) * 100);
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

      const competitors = Array.isArray(raw.competitorPrices)
        ? raw.competitorPrices
            .map((c: any) => ({
              store: typeof c?.store === 'string' ? c.store : 'Varejista',
              price: parsePriceNumber(c?.price),
              url: isValidHttpUrl(c?.url) ? c.url : '',
            }))
            .filter((c: any) => c.price > 0)
        : [];

      const result: VerifyProductResponse = {
        checkedAt: new Date().toISOString(),
        productName: String(raw.productName).trim(),
        storeDetected:
          typeof raw.storeDetected === 'string' && raw.storeDetected.trim()
            ? raw.storeDetected.trim()
            : 'Comparativo Geral',
        announcedPrice: parsedAnnounced,
        marketAveragePrice: marketAvg,
        marketMinPrice: marketMin,
        marketMaxPrice: marketMax,
        discountPercent,
        verdict,
        analysis:
          typeof raw.analysis === 'string' && raw.analysis.trim()
            ? raw.analysis.trim()
            : 'Comparação concluída com base nos valores encontrados na web.',
        riskFlags: Array.isArray(raw.riskFlags)
          ? raw.riskFlags.filter((f: unknown) => typeof f === 'string' && f.trim())
          : [],
        competitorPrices: competitors,
        sources: sources.slice(0, 8),
      };

      res.json(result);
    } catch (err: any) {
      console.error('Erro em /api/verify-url:', err);
      res.status(502).json({ error: err?.message || 'Falha ao auditar produto.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use('/Promo-BGS', express.static(distPath));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor Radar de Bugs ativo em http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Falha ao iniciar servidor:', err);
  process.exit(1);
});
