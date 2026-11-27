import type { CategoryId, StoreDefinition, StoreId } from '../types.ts';

export const STORES: StoreDefinition[] = [
  {
    id: 'mercadolivre',
    name: 'Mercado Livre',
    domain: 'mercadolivre.com.br',
    specialty: 'Marketplace geral, eletrônicos e importados',
    searchBaseUrl: 'https://lista.mercadolivre.com.br/',
  },
  {
    id: 'magazineluiza',
    name: 'Magazine Luiza',
    domain: 'magazineluiza.com.br',
    specialty: 'Eletrodomésticos, smartphones e TVs',
    searchBaseUrl: 'https://www.magazineluiza.com.br/busca/',
  },
  {
    id: 'casasbahia',
    name: 'Casas Bahia',
    domain: 'casasbahia.com.br',
    specialty: 'Linha branca, móveis e celulares',
    searchBaseUrl: 'https://www.casasbahia.com.br/',
  },
  {
    id: 'pontofrio',
    name: 'Ponto Frio',
    domain: 'pontofrio.com.br',
    specialty: 'Eletroeletrônicos, informática e áudio',
    searchBaseUrl: 'https://www.pontofrio.com.br/',
  },
  {
    id: 'kabum',
    name: 'Kabum',
    domain: 'kabum.com.br',
    specialty: 'Hardware, periféricos, notebooks e games',
    searchBaseUrl: 'https://www.kabum.com.br/busca/',
  },
  {
    id: 'terabyte',
    name: 'Terabyte',
    domain: 'terabyteshop.com.br',
    specialty: 'Placas de vídeo, PCs gamers e componentes',
    searchBaseUrl: 'https://www.terabyteshop.com.br/busca?str=',
  },
];

export const STORE_MAP: Record<StoreId, StoreDefinition> = STORES.reduce(
  (acc, store) => {
    acc[store.id] = store;
    return acc;
  },
  {} as Record<StoreId, StoreDefinition>,
);

export const CATEGORIES: Array<{ id: CategoryId; label: string; keywords: string }> = [
  {
    id: 'all',
    label: 'Todas as Categorias',
    keywords: 'eletrônicos, hardware, smartphones, TVs, eletrodomésticos e notebooks',
  },
  {
    id: 'hardware',
    label: 'Hardware & PC',
    keywords: 'placa de vídeo RTX RX, processador Ryzen Intel, SSD NVMe, memória RAM, placa-mãe, fonte',
  },
  {
    id: 'smartphones',
    label: 'Smartphones & Tablets',
    keywords: 'iPhone, Samsung Galaxy S, Xiaomi Redmi Poco, Motorola Edge, iPad',
  },
  {
    id: 'notebooks',
    label: 'Notebooks & Monitores',
    keywords: 'notebook gamer, MacBook, Dell Inspiron, Lenovo Legion, monitor 144Hz 240Hz',
  },
  {
    id: 'tvs_audio',
    label: 'TVs & Áudio',
    keywords: 'Smart TV OLED QLED 4K, Soundbar JBL Samsung, fone Bluetooth Sony',
  },
  {
    id: 'eletrodomesticos',
    label: 'Eletrodomésticos',
    keywords: 'geladeira Frost Free, lava e seca, ar-condicionado inverter, air fryer',
  },
  {
    id: 'games',
    label: 'Games & Consoles',
    keywords: 'PlayStation 5 PS5, Nintendo Switch OLED, Xbox Series X S, controle DualSense',
  },
];

export function buildFallbackStoreSearchUrl(storeId: StoreId, productName: string): string {
  const encoded = encodeURIComponent(productName.trim());
  const slug = encodeURIComponent(productName.trim().toLowerCase().replace(/\s+/g, '-'));
  switch (storeId) {
    case 'mercadolivre':
      return `https://lista.mercadolivre.com.br/${slug}`;
    case 'magazineluiza':
      return `https://www.magazineluiza.com.br/busca/${encoded}/`;
    case 'casasbahia':
      return `https://www.casasbahia.com.br/${slug}/b`;
    case 'pontofrio':
      return `https://www.pontofrio.com.br/${slug}/b`;
    case 'kabum':
      return `https://www.kabum.com.br/busca/${slug}`;
    case 'terabyte':
      return `https://www.terabyteshop.com.br/busca?str=${encoded}`;
  }
}
