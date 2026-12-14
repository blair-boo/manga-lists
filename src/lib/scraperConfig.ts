import { supabase } from './supabaseClient';
import { buscarTudoPaginado } from './paginacao';
import { controlarScraper } from './scraperControl';
import { dominioDeUrl, grupoParaNovoDominio, normalizarDominioScan } from './site';

// Movida pra ./site (módulo puro, testável sem puxar o cliente Supabase);
// re-exportada aqui pra manter os imports existentes válidos.
export { dominioDeUrl, normalizarDominioScan };

// --- Blacklist de domínios (dominios_bloqueados) ---------------------------
// Escreve/lê direto no Supabase (fora do Dexie/sync) — essas tabelas de
// configuração do scraper não são offline-first, igual ao scraper-control.

export interface DominioBloqueado {
  id: string;
  dominio: string;
  motivo: string | null;
  criado_em: string;
}

export async function listarDominiosBloqueados(): Promise<DominioBloqueado[]> {
  // Paginado (ver buscarTudoPaginado): `criado_em` empata em inserções do
  // mesmo instante, então `dominio` entra como desempate estável.
  const data = await buscarTudoPaginado<DominioBloqueado>((from, to) =>
    supabase
      .from('dominios_bloqueados')
      .select('*')
      .order('criado_em', { ascending: false })
      .order('dominio', { ascending: true })
      .range(from, to)
  );
  return data;
}

/**
 * Adiciona um domínio à blacklist. A descoberta de fontes (discover_fontes.py)
 * passa a ignorá-lo no fallback de busca web. Idempotente.
 */
export async function adicionarDominioBloqueado(dominio: string, motivo?: string): Promise<void> {
  if (!dominio) return;
  const { error } = await supabase
    .from('dominios_bloqueados')
    .upsert({ dominio, motivo: motivo ?? null }, { onConflict: 'dominio' });
  if (error) throw error;
}

export async function removerDominioBloqueado(dominio: string): Promise<void> {
  const { error } = await supabase.from('dominios_bloqueados').delete().eq('dominio', dominio);
  if (error) throw error;
}

// --- Scans do comix (grupos_scan) -------------------------------------------
// O comix lista as scans de cada obra só pelo nome. O modo comix do "Find new
// sources" grava cada nome aqui; com o domínio preenchido, ele busca a obra
// nesse site e cadastra o link direto como fonte.

export interface GrupoScan {
  id: string;
  nome: string;
  dominio: string | null;
  dominio_automatico: boolean;
  ignorar: boolean;
  obras: number;
  visto_em: string | null;
}

export async function listarGruposScan(): Promise<GrupoScan[]> {
  return buscarTudoPaginado<GrupoScan>((from, to) =>
    supabase.from('grupos_scan').select('*').order('nome', { ascending: true }).range(from, to)
  );
}

export async function salvarGrupoScan(
  id: string,
  alteracao: { dominio?: string | null; ignorar?: boolean }
): Promise<void> {
  const payload: Record<string, unknown> = { ...alteracao };
  if ('dominio' in alteracao) payload.dominio_automatico = false;
  const { error } = await supabase.from('grupos_scan').update(payload).eq('id', id);
  if (error) throw error;
}

// --- Aprovação de domínio (dois eixos independentes, handout consolidado Bloco C) ---
//
// "A fonte existe" (link clicável na obra) e "o domínio está aprovado para
// scraping" (sites_suportados.ativo=true, runs automáticas podem visitá-lo)
// são decisões separadas. Inserir uma fonte manual NUNCA aprova o domínio
// sozinho — só cria (se for novo) um pedido pendente (`ativo=false`), que fica
// na fila de aprovação da página de Updates até a usuária decidir.

function origemDeUrl(url: string, dominio: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return `https://${dominio}`;
  }
}

interface DominioConhecido {
  id: string;
  nome: string;
  url_base: string | null;
  ativo: boolean;
  grupo?: string | null;
}

async function listarDominiosConhecidos(): Promise<DominioConhecido[]> {
  return buscarTudoPaginado<DominioConhecido>((from, to) =>
    supabase.from('sites_suportados').select('*').order('nome').range(from, to)
  );
}

/**
 * O domínio já está em sites_suportados, pelo nome ou pelo host da url_base?
 * Olhar só o nome deixou passar duplicatas como 'bellerepository' e
 * 'bellerepository.com' (mesmo site, duas linhas).
 */
export function dominioJaCadastrado(dominio: string, existentes: { nome: string; url_base: string | null }[]): boolean {
  return existentes.some(
    (s) => String(s.nome).toLowerCase() === dominio || dominioDeUrl(s.url_base ?? '') === dominio
  );
}

/** `{ grupo }` quando o domínio novo é espelho mobile de um existente; vazio senão. */
function campoGrupo(dominio: string, existentes: DominioConhecido[]): { grupo?: string } {
  const grupo = grupoParaNovoDominio(dominio, existentes);
  return grupo ? { grupo } : {};
}

/**
 * Coloca (ou tira, com texto vazio) um domínio num grupo de espelhos. O grupo
 * é o nome do domínio principal (ex.: 'comix.to'); o estágio designar copia o
 * adaptador de um membro pros outros. Dispara a detecção em seguida.
 */
export async function definirGrupoDominio(id: string, grupo: string): Promise<void> {
  const valor = normalizarDominioScan(grupo);
  const { error } = await supabase.from('sites_suportados').update({ grupo: valor }).eq('id', id);
  if (error) throw error;
  try {
    await controlarScraper('designar', 'start');
  } catch {
    /* best-effort: o botão "Detect adapters" refaz */
  }
}

/**
 * Quando a usuária insere manualmente uma fonte de um domínio ainda não
 * cadastrado em `sites_suportados`, registra um PEDIDO de aprovação
 * (`ativo=false`, sem adaptador) — nunca aprova sozinho por conta da
 * inserção em si. Domínio já conhecido (aprovado ou já pendente) não gera
 * pedido novo. Em seguida dispara a auto-detecção (`designar`) em segundo
 * plano: se um adaptador de verdade (já provado noutro site da mesma
 * família) reconhecer o domínio, ele é promovido a aprovado automaticamente
 * — não é a inserção manual que aprova, é a confirmação técnica de que um
 * parser existente funciona ali (ver designar_adaptadores.py). Sem
 * detecção, o domínio fica pendente na fila "Domain approvals". Best-effort:
 * silencioso em erro/offline, nunca bloqueia o cadastro da fonte.
 */
export async function registrarDominioManual(url: string): Promise<void> {
  const dominio = dominioDeUrl(url);
  if (!dominio) return;
  try {
    const data = await listarDominiosConhecidos();
    if (dominioJaCadastrado(dominio, data)) return; // já aprovado ou já pendente: sem pedido novo

    // O índice único em `host` (migration 0029) recusa um segundo cadastro do
    // mesmo site; nesse caso não há pedido novo a criar, e a detecção abaixo
    // é inofensiva.
    await supabase.from('sites_suportados').insert({
      nome: dominio,
      url_base: origemDeUrl(url, dominio),
      estrategia: 'fetch_direto',
      ativo: false,
      ...campoGrupo(dominio, data),
    });

    try {
      await controlarScraper('designar', 'start');
    } catch {
      /* best-effort: a detecção pode ser reexecutada depois pelo botão manual */
    }
  } catch {
    /* best-effort: não bloqueia o cadastro da fonte */
  }
}

export interface DominioPendente {
  id: string;
  nome: string;
  url_base: string | null;
  criado_em: string | null;
}

/** Domínios aguardando decisão (ativo=false): pedidos vindos do cadastro manual de fonte. */
export async function listarDominiosPendentes(): Promise<DominioPendente[]> {
  const data = await buscarTudoPaginado<DominioPendente>((from, to) =>
    supabase
      .from('sites_suportados')
      .select('id, nome, url_base, criado_em')
      .eq('ativo', false)
      .order('nome')
      .range(from, to)
  );
  return data;
}

/** Aprova um domínio pendente: vira ativo, sai de eventual blacklist, e dispara a detecção de adaptador. */
export async function aprovarDominio(id: string, nome: string): Promise<void> {
  const { error } = await supabase.from('sites_suportados').update({ ativo: true }).eq('id', id);
  if (error) throw error;
  await removerDominioBloqueado(nome).catch(() => {});
  try {
    await controlarScraper('designar', 'start');
  } catch {
    /* best-effort: a detecção pode ser reexecutada depois pelo botão manual */
  }
}

/**
 * Rejeita um domínio pendente: manda pra blacklist (nunca mais sugerido) e
 * remove o pedido de sites_suportados — sem isso a linha ativo=false continuava
 * na fila de pendentes e o domínio nunca saía da lista.
 */
export async function rejeitarDominio(nome: string, motivo?: string): Promise<void> {
  await adicionarDominioBloqueado(nome, motivo ?? 'Domain approval rejected');
  const { error } = await supabase.from('sites_suportados').delete().eq('nome', nome).eq('ativo', false);
  if (error) throw error;
}

export type ResultadoAdicaoDominio = 'ja_aprovado' | 'ativado' | 'criado';

/**
 * Inserção manual de domínio seguro direto na página de Updates (handout
 * consolidado C5): aprova de largada (sem depender de ter cadastrado uma
 * fonte antes), reativa um domínio antes rejeitado (removendo da blacklist),
 * e nunca duplica um domínio já aprovado.
 */
export async function adicionarDominioSeguro(entrada: string): Promise<ResultadoAdicaoDominio> {
  const url = /^https?:\/\//i.test(entrada) ? entrada : `https://${entrada}`;
  const dominio = dominioDeUrl(url);
  if (!dominio) throw new Error('Invalid domain/URL');

  const data = await listarDominiosConhecidos();
  const existente = data.find(
    (s) => String(s.nome).toLowerCase() === dominio || dominioDeUrl(s.url_base ?? '') === dominio
  );

  if (existente?.ativo) {
    return 'ja_aprovado';
  }

  if (existente) {
    const { error } = await supabase.from('sites_suportados').update({ ativo: true }).eq('id', existente.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('sites_suportados').insert({
      nome: dominio,
      url_base: origemDeUrl(url, dominio),
      estrategia: 'fetch_direto',
      ativo: true,
      ...campoGrupo(dominio, data),
    });
    if (error) throw error;
  }

  await removerDominioBloqueado(dominio).catch(() => {});
  try {
    await controlarScraper('designar', 'start');
  } catch {
    /* best-effort */
  }
  return existente ? 'ativado' : 'criado';
}

// --- Limiares de match de título (configuracoes_scraper) --------------------

export interface LimiaresOperacao {
  limiar_auto_aprovacao: number;
  limiar_minimo_pendencia: number;
}

export interface MatchConfig {
  atualizar_obras: LimiaresOperacao;
  buscar_novas_fontes: LimiaresOperacao;
  /** Modo 3 da importação CSV (Conciliação de sites relacionados). */
  conciliacao_csv: LimiaresOperacao;
}

export const MATCH_CONFIG_PADRAO: MatchConfig = {
  atualizar_obras: { limiar_auto_aprovacao: 0.95, limiar_minimo_pendencia: 0.7 },
  buscar_novas_fontes: { limiar_auto_aprovacao: 0.95, limiar_minimo_pendencia: 0.85 },
  conciliacao_csv: { limiar_auto_aprovacao: 0.9, limiar_minimo_pendencia: 0.7 },
};

export async function getMatchConfig(): Promise<MatchConfig> {
  const { data, error } = await supabase
    .from('configuracoes_scraper')
    .select('valor')
    .eq('chave', 'match_titulo')
    .maybeSingle();
  if (error) throw error;
  const valor = data?.valor as Partial<MatchConfig> | undefined;
  // Mescla com o default por operação — uma configuração salva antes da
  // operação 'conciliacao_csv' existir não teria essa chave, o que quebraria
  // o acesso a config[chave] na tela de settings.
  return {
    atualizar_obras: valor?.atualizar_obras ?? MATCH_CONFIG_PADRAO.atualizar_obras,
    buscar_novas_fontes: valor?.buscar_novas_fontes ?? MATCH_CONFIG_PADRAO.buscar_novas_fontes,
    conciliacao_csv: valor?.conciliacao_csv ?? MATCH_CONFIG_PADRAO.conciliacao_csv,
  };
}

export async function setMatchConfig(valor: MatchConfig): Promise<void> {
  const { error } = await supabase
    .from('configuracoes_scraper')
    .upsert(
      { chave: 'match_titulo', valor, atualizado_em: new Date().toISOString() },
      { onConflict: 'chave' }
    );
  if (error) throw error;
}

// --- Blacklist de conciliação (Modo 3 da importação CSV) --------------------
// Par (obra, url) rejeitado explicitamente na fila de aprovação: uma futura
// importação com a mesma linha (mesmo link) pra mesma obra é pulada sem
// reaparecer na fila. Diferente de dominios_bloqueados (bloqueia o domínio
// inteiro pra descoberta automática) — aqui é só aquele candidato específico.

export interface ConciliacaoBlacklistItem {
  id: string;
  obra_id: string;
  url: string;
  criado_em: string;
}

export async function listarBlacklistConciliacao(): Promise<ConciliacaoBlacklistItem[]> {
  const data = await buscarTudoPaginado<ConciliacaoBlacklistItem>((from, to) =>
    supabase
      .from('conciliacao_blacklist')
      .select('*')
      .order('criado_em', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  return data;
}

export async function adicionarBlacklistConciliacao(obraId: string, url: string): Promise<void> {
  const { error } = await supabase
    .from('conciliacao_blacklist')
    .upsert({ obra_id: obraId, url }, { onConflict: 'obra_id,url' });
  if (error) throw error;
}

export async function removerBlacklistConciliacao(id: string): Promise<void> {
  const { error } = await supabase.from('conciliacao_blacklist').delete().eq('id', id);
  if (error) throw error;
}
