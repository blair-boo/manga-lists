import fichas from '../data/adaptadores.json';
import type { FichaAdaptador, SaudeDominio, SiteSuportado } from '../types';

/**
 * Ficha dos adaptadores do scraper (gerada por scraper/exportar_adaptadores.py
 * a partir do REGISTRY em Python). Serve pra mostrar, em "Approved domains",
 * qual adaptador atende cada domínio, o que ele busca e do que depende.
 */
const FICHAS: FichaAdaptador[] = fichas;
const POR_ID = new Map(FICHAS.map((f) => [f.id, f]));

export function fichaDoAdaptador(id: string | null | undefined): FichaAdaptador | null {
  if (!id) return null;
  return POR_ID.get(id) ?? null;
}

/** Nome legível do adaptador; o id cru quando ele não está na ficha (adaptador removido do código). */
export function nomeDoAdaptador(id: string | null | undefined): string {
  if (!id) return 'No adapter (generic HTML reading)';
  return fichaDoAdaptador(id)?.nome ?? id;
}

/** O que o adaptador busca, em texto curto pra interface. */
export function capacidadesDoAdaptador(ficha: FichaAdaptador): string[] {
  const itens = ['Latest chapter'];
  if (ficha.lista_reader) itens.push('Reader chapter list');
  if (ficha.catalogo) itens.push('Catalog scan');
  if (ficha.busca) itens.push('Work search');
  return itens;
}

export const ROTULO_SAUDE: Record<SaudeDominio, string> = {
  ok: 'Working',
  degradado: 'Degraded',
  parado: 'Stopped',
  sem_adaptador: 'No adapter',
  sem_scraper: 'Not scraped',
};

/**
 * Domínio que pede atenção: adaptador trazendo pouco ou nenhum capítulo na
 * última run, ou falhando no reteste semanal. Domínio sem adaptador ou sem
 * scraper por decisão não entra: não é regressão.
 */
export function precisaAtencao(site: SiteSuportado): boolean {
  if (site.sem_scraper || !site.adaptador) return false;
  if (site.saude === 'degradado' || site.saude === 'parado') return true;
  return site.reteste?.ok === false;
}

/** Por que o domínio pede atenção, pro tooltip do ícone (vazio quando não pede). */
export function motivoAtencao(site: SiteSuportado): string {
  if (!precisaAtencao(site)) return '';
  if (site.saude === 'parado') return 'Adapter stopped returning chapters';
  if (site.saude === 'degradado') return 'Adapter is returning chapters for only some sources';
  return `Weekly adapter check failed${site.reteste?.diagnostico ? `: ${site.reteste.diagnostico}` : ''}`;
}

/**
 * Explicação completa do aviso, pro detalhe do domínio: qual dos três casos
 * disparou o ícone e o que ele quer dizer. null quando o domínio não pede atenção.
 */
export function explicacaoAtencao(site: SiteSuportado): { titulo: string; texto: string } | null {
  if (!precisaAtencao(site)) return null;
  if (site.saude === 'parado') {
    return {
      titulo: 'Stopped',
      texto: "In the daily chapter search, none of this domain's works returned a chapter.",
    };
  }
  if (site.saude === 'degradado') {
    return {
      titulo: 'Degraded',
      texto: "In the daily chapter search, half or more of this domain's works came back without a chapter.",
    };
  }
  return {
    titulo: 'Weekly check failed',
    texto:
      'Every Monday the app opens one work from this domain to test the adapter, and the test failed. ' +
      'The most common causes are the site blocking access (HTTP 403), the domain no longer existing, or the site changing its layout.',
  };
}
