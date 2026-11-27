export type StoreId =
  | 'mercadolivre'
  | 'magazineluiza'
  | 'casasbahia'
  | 'pontofrio'
  | 'kabum'
  | 'terabyte';

export interface StoreDefinition {
  id: StoreId;
  name: string;
  domain: string;
  specialty: string;
  searchBaseUrl: string;
}

export type CategoryId =
  | 'all'
  | 'hardware'
  | 'smartphones'
  | 'notebooks'
  | 'tvs_audio'
  | 'eletrodomesticos'
  | 'games';

export type AnomalySeverity = 'bug_provavel' | 'abaixo_mercado' | 'referencia';

export type VerificationStatus = 'pendente' | 'confirmado' | 'falso_positivo';

export interface GroundingSource {
  title: string;
  url: string;
}

export interface ProductAnomaly {
  id: string;
  productName: string;
  category: string;
  storeId: StoreId;
  storeName: string;
  foundPrice: number;
  marketAveragePrice: number;
  discountPercent: number;
  savingsAmount: number;
  severity: AnomalySeverity;
  reason: string;
  riskNotes: string;
  productUrl: string;
  isDirectProductUrl: boolean;
  sellerInfo: string;
  confidence: 'alta' | 'media';
  sources: GroundingSource[];
  verificationStatus: VerificationStatus;
}

export interface StoreScanSummary {
  storeId: StoreId;
  storeName: string;
  status: 'sucesso' | 'sem_anomalias' | 'erro';
  itemsFound: number;
  errorMessage?: string;
}

export interface ScanRequestPayload {
  stores: StoreId[];
  category: CategoryId;
  query: string;
  maxTargetPrice?: number;
  minDiscountPercent?: number;
}

export interface ScanResponsePayload {
  scanId: string;
  scannedAt: string;
  category: CategoryId;
  query: string;
  maxTargetPrice?: number;
  minDiscountPercent?: number;
  storesScanned: StoreScanSummary[];
  anomalies: ProductAnomaly[];
  references: ProductAnomaly[];
  sources: GroundingSource[];
}

export interface VerifyProductRequest {
  productOrUrl: string;
  announcedPrice?: number;
  storeId?: StoreId | 'auto';
}

export interface VerifyProductResponse {
  checkedAt: string;
  productName: string;
  storeDetected: string;
  announcedPrice: number | null;
  marketAveragePrice: number;
  marketMinPrice: number;
  marketMaxPrice: number;
  discountPercent: number | null;
  verdict: 'bug_provavel' | 'abaixo_mercado' | 'preco_normal' | 'acima_mercado';
  analysis: string;
  riskFlags: string[];
  competitorPrices: Array<{
    store: string;
    price: number;
    url: string;
  }>;
  sources: GroundingSource[];
}
