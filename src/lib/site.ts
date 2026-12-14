const SITE_POR_DOMINIO: Record<string, string> = {
  'ezmanga.org': 'ezmanga',
  'nyxscans.com': 'nyxscans',
};

/**
 * Extrai o domínio (host sem "www.") de uma URL. Retorna '' se for inválida.
 */
export function dominioDeUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return '';
  }
}

/**
 * Normaliza o que a usuária digitou como site da scan ("https://www.x.com/abc"
 * ou "x.com") pro domínio puro ("x.com"). Vazio, ou texto que não é domínio
 * (sem ponto, ex.: "lehzin"), vira null.
 */
export function normalizarDominioScan(valor: string): string | null {
  const limpo = valor.trim();
  if (!limpo) return null;
  const comEsquema = /^https?:\/\//i.test(limpo) ? limpo : `https://${limpo}`;
  const dominio = dominioDeUrl(comEsquema);
  return dominio.includes('.') ? dominio : null;
}

/**
 * Domínios de catálogo que têm campo dedicado em `obras` (não são "fontes" de
 * leitura — Bloco B0/handout de links). Usado pelo Modo 3 da importação CSV
 * (Conciliação de sites relacionados) pra decidir se um link aprovado grava
 * no campo certo da obra ou vira uma fonte genérica (tabela `fontes`).
 */
const CAMPO_OBRA_POR_DOMINIO: Record<
  string,
  'novelupdates_url' | 'anilist_url' | 'myanimelist_url' | 'mangaupdates_url' | 'mangadex_url' | 'mangabaka_url'
> = {
  'novelupdates.com': 'novelupdates_url',
  'anilist.co': 'anilist_url',
  'myanimelist.net': 'myanimelist_url',
  'mangaupdates.com': 'mangaupdates_url',
  'mangadex.org': 'mangadex_url',
  'mangabaka.dev': 'mangabaka_url',
  'mangabaka.com': 'mangabaka_url',
};

/**
 * Campo dedicado de `obras` para o domínio do link, ou `null` se o domínio
 * não é um catálogo conhecido (nesse caso o link vira uma fonte genérica).
 */
export function campoPorDominio(url: string): (typeof CAMPO_OBRA_POR_DOMINIO)[string] | null {
  return CAMPO_OBRA_POR_DOMINIO[dominioDeUrl(url)] ?? null;
}

/** Domínio do comix.to — ganha coluna própria no CSV de bulk fill (Bulk fill via CSV). */
const DOMINIO_COMIX = 'comix.to';

/**
 * Domínios de leitura oficial (licenciados) — agrupados na coluna
 * `official_sources` do CSV de bulk fill, separados das fontes genéricas
 * (scanlations). Lista fechada de propósito: só os sites pedidos.
 */
const DOMINIOS_OFICIAIS = ['manta.net', 'webtoons.com', 'tappytoon.com', 'tapas.io', 'lezhinus.com'];

function dominioBate(dominio: string, base: string): boolean {
  return dominio === base || dominio.endsWith(`.${base}`);
}

export type ColunaCsvFonte = 'comix' | 'official_sources' | 'sources';

/**
 * Em qual coluna do CSV de bulk fill (Handout de organização das tabelas) a
 * URL de uma fonte cai: `comix` (comix.to), `official_sources` (sites
 * licenciados oficiais) ou `sources` (todo o resto — scanlations genéricas).
 * Puramente organizacional: não muda nada na exibição do app, só como as
 * fontes aparecem agrupadas no CSV/XLSX baixado e no re-upload.
 */
export function colunaCsvDaFonte(url: string): ColunaCsvFonte {
  const dominio = dominioDeUrl(url);
  if (dominioBate(dominio, DOMINIO_COMIX)) return 'comix';
  if (DOMINIOS_OFICIAIS.some((base) => dominioBate(dominio, base))) return 'official_sources';
  return 'sources';
}

/** Título aproximado da obra no site, derivado do slug da URL (para conferência). */
export function tituloNoSite(url: string): string {
  try {
    const seg = new URL(url, 'https://x.invalid').pathname.split('/').filter(Boolean).pop() ?? '';
    return decodeURIComponent(seg).replace(/[-_]+/g, ' ').trim();
  } catch {
    return '';
  }
}

/** Compara URLs ignorando barra final e caixa, pra recusar a mesma fonte duas vezes. */
export function urlNormalizada(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}

/**
 * Deriva o slug de `site` a partir do host da URL, pra bater com `sites_suportados.nome`.
 * Para domínios sem mapeamento conhecido, usa o host completo (ex.: 'coolscans.net'),
 * igual ao que `registrarDominioManual` grava em `sites_suportados.nome` — evita a
 * fonte ficar com um `site` que não bate com o domínio registrado.
 */
export function deriveSite(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return SITE_POR_DOMINIO[host] ?? host;
  } catch {
    return null;
  }
}

/**
 * Host sem o prefixo de versão mobile ('m.', 'mobile.'), pra reconhecer
 * espelhos do mesmo site: m.webtoons.com e webtoons.com dão 'webtoons.com'.
 * `www.` já sai em `dominioDeUrl`.
 */
export function hostCanonico(dominio: string): string {
  return dominio.toLowerCase().replace(/^www\./, '').replace(/^(m|mobile)\./, '');
}

/**
 * Grupo de espelhos de um domínio que está entrando em `sites_suportados`:
 * se já existe um domínio com o mesmo host canônico, o novo entra no grupo
 * dele (ou cria o grupo com o nome do existente). Assim o estágio designar
 * copia o adaptador entre eles sem testar de novo. Null = sem espelho conhecido.
 */
export function grupoParaNovoDominio(
  dominio: string,
  existentes: { nome: string; url_base: string | null; grupo?: string | null }[]
): string | null {
  const alvo = hostCanonico(dominio);
  for (const s of existentes) {
    const host = dominioDeUrl(s.url_base ?? '') || s.nome.toLowerCase();
    if (host !== dominio && hostCanonico(host) === alvo) return s.grupo ?? host;
  }
  return null;
}
