import type { Table } from 'dexie';
import { supabase } from '../lib/supabaseClient';
import { db, getLastSyncedAt, setLastSyncedAt, verificarBancoLocal } from '../db/localDb';
import { buscarTudoPaginado } from '../lib/paginacao';
import type {
  Fonte,
  ListaItem,
  Obra,
  ReaderCapitulo,
  ReaderFonte,
  ReaderObra,
  SyncEntity,
  SyncQueueItem,
} from '../types';

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

/**
 * Aba em segundo plano não sincroniza. O bookmarklet do comix.to abre o app na
 * própria aba do comix, então cada importação deixa mais uma aba do app aberta,
 * e todas sincronizavam ao mesmo tempo (seis ciclos paralelos nos logs). Uma
 * dessas abas congelada pelo iOS no meio de uma transação de escrita trava o
 * IndexedDB das outras. A aba que volta a ficar visível sincroniza na hora
 * (SyncContext escuta visibilitychange).
 */
export function abaVisivel(): boolean {
  return typeof document === 'undefined' ? true : document.visibilityState !== 'hidden';
}

export const ERRO_BANCO_LOCAL_TRAVADO =
  'Local database is not responding. Close other tabs of the app and reload this page.';

/**
 * Colunas reais de cada tabela, usadas pra sanitizar o payload antes do
 * upsert. Existem porque registros locais podem carregar campos legados que
 * já não existem no servidor (ex.: `nota`, renomeada pra `score` — quem
 * puxou a obra antes do rename guardou o payload com o nome antigo, e ele
 * fica preso no objeto local até uma pull completa substituir o registro).
 * O upsert falha (PGRST204 "column not found") se QUALQUER chave do payload
 * não bater com uma coluna real, então filtrar aqui é o que destrava a fila
 * sem depender de limpar cada registro local na mão.
 */
const COLUNAS_OBRAS = new Set<keyof Obra>([
  'id',
  'tipo',
  'titulo',
  'titulos_alternativos',
  'autor',
  'artistas',
  'ano',
  'sinopse',
  'serie',
  'capa_url',
  'capitulo_atual',
  'status_leitura',
  'status_publicacao',
  'status_publicacao_manual',
  'fim_de_temporada',
  'ultimo_capitulo_lancado',
  'ultimo_capitulo_via_scraper',
  'ultimo_capitulo_livre',
  'score',
  'generos',
  'tags',
  'observacoes',
  'obra_vinculada_id',
  'classificacao',
  'novelupdates_url',
  'anilist_url',
  'myanimelist_url',
  'mangaupdates_url',
  'mangadex_url',
  'mangabaka_url',
  'pdf',
  'favorito',
  'nostalgic',
  'kindle_em',
  'kindle_site',
  'kindle_primeiro_capitulo',
  'kindle_ultimo_capitulo',
  'epubs',
  'epub_path',
  'criado_em',
  'atualizado_em',
]);

const COLUNAS_FONTES = new Set<keyof Fonte>([
  'id',
  'obra_id',
  'site',
  'url',
  'ultimo_capitulo_detectado',
  'ultimo_capitulo_livre_detectado',
  'atualizado_por_scraper',
  'confiavel',
  'status_aprovacao',
  'descoberta_automaticamente',
  'ultima_verificacao',
  'criado_em',
  'tipo_detectado',
  'tipo_manual',
  'ordem',
  'atualizado_em',
]);

const COLUNAS_READER_OBRAS = new Set<keyof ReaderObra>([
  'id',
  'obra_id',
  'concluido',
  'busca_manual',
  'estado',
  'estado_em',
  'ultima_busca_em',
  'ultima_busca_ok',
  'ultima_busca_mensagem',
  'total_capitulos_site',
  'total_side_stories_site',
  'info_titulo',
  'info_autor',
  'info_score',
  'info_status',
  'info_link',
  'info_sinopse',
  'info_generos',
  'info_tags',
  'espelhar',
  'pasta_storage',
  'capa_path',
  'epub_path',
  'epub_gerado_em',
  'epub_parcial_path',
  'epub_parcial_gerado_em',
  'pdf_path',
  'pdf_gerado_em',
  'criado_em',
  'atualizado_em',
]);

const COLUNAS_READER_FONTES = new Set<keyof ReaderFonte>([
  'id',
  'reader_obra_id',
  'grupo',
  'url_indice',
  'url_base',
  'de',
  'ate',
  'adaptador',
  'preferida',
  'ordem',
  'ativa',
  'criado_em',
  'atualizado_em',
]);

const COLUNAS_READER_CAPITULOS = new Set<keyof ReaderCapitulo>([
  'id',
  'reader_obra_id',
  'obra_id',
  'reader_fonte_id',
  'chave',
  'id_externo',
  'numero',
  'numero_texto',
  'titulo',
  'side_story',
  'ordem',
  'estado',
  'estado_em',
  'disponivel_em',
  'url',
  'path_md',
  'baixado_em',
  'formatado_em',
  'erro',
  'erro_em',
  'criado_em',
  'atualizado_em',
]);

const COLUNAS_POR_ENTIDADE: Record<SyncEntity, ReadonlySet<string>> = {
  obras: COLUNAS_OBRAS as ReadonlySet<string>,
  fontes: COLUNAS_FONTES as ReadonlySet<string>,
  reader_obras: COLUNAS_READER_OBRAS as ReadonlySet<string>,
  reader_fontes: COLUNAS_READER_FONTES as ReadonlySet<string>,
  reader_capitulos: COLUNAS_READER_CAPITULOS as ReadonlySet<string>,
};

function sanitizarPayload(entity: SyncEntity, payload: Record<string, unknown>): Record<string, unknown> {
  const colunas = COLUNAS_POR_ENTIDADE[entity];
  return Object.fromEntries(Object.entries(payload).filter(([chave]) => colunas.has(chave)));
}

/**
 * Envia uma mutação. Em insert/update devolve o `atualizado_em` que o SERVIDOR
 * gravou (o trigger `set_atualizado_em` sobrescreve o valor enviado pelo
 * cliente), ou null quando não há.
 */
async function applyMutation(item: SyncQueueItem): Promise<string | null> {
  const table = item.entity;
  if (item.op === 'delete') {
    const { error } = await supabase.from(table).delete().eq('id', item.recordId);
    if (error) throw error;
    return null;
  }
  // insert/update: local id já é o uuid definitivo, então upsert cobre os dois casos
  const payload = sanitizarPayload(table, item.payload as unknown as Record<string, unknown>);
  const { data, error } = await supabase.from(table).upsert(payload).select('atualizado_em');
  if (error) throw error;
  const linha = (data as { atualizado_em?: string | null }[] | null)?.[0];
  return linha?.atualizado_em ?? null;
}

/**
 * Tira a mutação enviada da fila e adota no registro local o `atualizado_em`
 * do servidor. Sem isso o last-write-wins (localMaisNovo) compararia o relógio
 * do aparelho com o do servidor: um aparelho com o relógio adiantado ficaria
 * com um carimbo "do futuro" e ignoraria edições feitas em outro aparelho até
 * o relógio real passar dele. Só adota quando não há mutação mais nova do mesmo
 * registro na fila (essa vai ser enviada e adotar o carimbo dela).
 */
async function concluirMutacao(item: SyncQueueItem, carimboServidor: string | null): Promise<void> {
  const tabela = db[item.entity] as unknown as Table<{ id: string; atualizado_em?: string }, string>;
  await db.transaction('rw', [tabela, db.syncQueue], async () => {
    if (item.id !== undefined) await db.syncQueue.delete(item.id);
    if (!carimboServidor || item.op === 'delete') return;
    const outras = await db.syncQueue
      .where('recordId')
      .equals(item.recordId)
      .filter((m) => m.entity === item.entity)
      .count();
    if (outras > 0) return;
    await tabela.update(item.recordId, { atualizado_em: carimboServidor });
  });
}

/**
 * Envia mutações pendentes da fila local para o Supabase, em ordem por
 * registro. Uma mutação que falha (ex.: uma linha com dado inválido) só pula
 * as mutações SEGUINTES do MESMO registro (pra não reenviar fora de ordem) —
 * não trava as de outros registros na fila. Sem isso, uma única linha
 * problemática de uma atualização em massa via CSV bloqueava o envio de
 * TODAS as outras linhas indefinidamente (a fila só reprocessa do início).
 * Retorna quantos registros ficaram com mutação pendente por causa de erro.
 */
export async function pushPending(): Promise<{ falhas: number }> {
  const pending = await db.syncQueue.orderBy('createdAt').toArray();
  const registrosComFalha = new Set<string>();
  for (const item of pending) {
    const chave = `${item.entity}:${item.recordId}`;
    if (registrosComFalha.has(chave)) continue;
    try {
      const carimboServidor = await applyMutation(item);
      await concluirMutacao(item, carimboServidor);
    } catch (err) {
      console.warn('Falha ao sincronizar mutação pendente, tentando novamente depois', item, err);
      registrosComFalha.add(chave);
    }
  }
  return { falhas: registrosComFalha.size };
}

/**
 * Last-write-wins: true quando a cópia local é estritamente mais nova que a do
 * servidor, e aí o pull não a sobrescreve. Empate aplica o servidor (é o que
 * deixa o Hard Sync corrigir uma linha local defasada com o mesmo carimbo).
 * Sem carimbo de um dos lados (ex.: fonte gravada antes da migration 0027) ou
 * carimbo ilegível, o servidor vence, como antes.
 *
 * Os dois carimbos vêm do relógio do servidor: o trigger `set_atualizado_em`
 * grava o do servidor e concluirMutacao o copia pro local depois do envio. O
 * carimbo gerado no aparelho só vale enquanto a edição está na fila, e nesse
 * intervalo a guarda da fila já protege a linha.
 */
export function localMaisNovo(
  local: { atualizado_em?: string | null } | undefined,
  servidor: { atualizado_em?: string | null }
): boolean {
  if (!local?.atualizado_em || !servidor.atualizado_em) return false;
  const tLocal = Date.parse(local.atualizado_em);
  const tServidor = Date.parse(servidor.atualizado_em);
  if (Number.isNaN(tLocal) || Number.isNaN(tServidor)) return false;
  return tLocal > tServidor;
}

/**
 * Puxa de uma tabela as linhas alteradas no servidor desde a última sync
 * (incremental via `atualizado_em`). Só serve para tabelas que mantêm essa
 * coluna atualizada pelo trigger `set_atualizado_em` no Postgres: `obras`,
 * `fontes` (desde a migration 0027) e as três do Reader. `listas` não tem a
 * coluna e segue no refresh completo de reconciliarTabela.
 */
async function pullIncremental<T extends { id: string; atualizado_em?: string }>(
  entity: SyncEntity
): Promise<void> {
  const since = await getLastSyncedAt(entity);
  const rows = await buscarTudoPaginado<T>((from, to) => {
    let query = supabase.from(entity).select('*').order('atualizado_em', { ascending: true }).range(from, to);
    if (since) query = query.gt('atualizado_em', since);
    return query as PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
  });
  if (rows.length > 0) {
    const tabela = db[entity] as unknown as Table<T, string>;
    // Fila e tabela na mesma transação: uma mutação enfileirada antes dela
    // começar é sempre vista pela guarda.
    await db.transaction('rw', [tabela, db.syncQueue], async () => {
      // GUARDA: não sobrescrever linhas com edição local ainda não sincronizada
      // (insert/update pendente na syncQueue). Sem isso, um pull que traz a versão
      // velha do servidor engoliria uma edição que a usuária acabou de fazer e cujo
      // push ainda não completou (offline, rede lenta) — a edição "sumiria". Mesmo
      // raciocínio da guarda em reconciliarObrasDeletadas. O push envia a versão
      // local depois, e o próximo pull a traz de volta com o timestamp novo.
      const pendentes = await db.syncQueue.where('entity').equals(entity).toArray();
      const protegidos = new Set(pendentes.filter((m) => m.op !== 'delete').map((m) => m.recordId));
      // Segunda defesa (last-write-wins): mesmo com a fila já drenada, uma cópia
      // do servidor mais velha que a local (ex.: outra aba puxou antes do envio
      // terminar) não sobrescreve a local.
      const locais = await tabela.bulkGet(rows.map((r) => r.id));
      const aAplicar = rows.filter((r, i) => !protegidos.has(r.id) && !localMaisNovo(locais[i], r));
      if (aAplicar.length > 0) await tabela.bulkPut(aAplicar);
    });
    // Avança o watermark pelo maior atualizado_em de TODAS as linhas (inclusive as
    // puladas — a ordenação é asc), pra não re-buscá-las em loop. A linha protegida
    // se reconcilia quando o push dela passar e o pull seguinte a trouxer.
    const ultimo = rows[rows.length - 1].atualizado_em;
    if (ultimo) await setLastSyncedAt(entity, ultimo);
  } else if (!since) {
    await setLastSyncedAt(entity, new Date(0).toISOString());
  }
}

/** Puxa obras alteradas no servidor desde a última sync (incremental via atualizado_em). */
async function pullObras(): Promise<void> {
  await pullIncremental<Obra>('obras');
}

/**
 * Puxa as três tabelas do Reader. Incrementais (e não full refresh como
 * `fontes`) por causa do volume: `reader_capitulos` passa de 1000 linhas com
 * poucas obras, e é exatamente aí que o padrão de limpar-e-repovoar começou a
 * truncar silenciosamente — ver o comentário de buscarTudoPaginado.
 */
async function pullReader(): Promise<void> {
  await pullIncremental<ReaderObra>('reader_obras');
  await pullIncremental<ReaderFonte>('reader_fontes');
  await pullIncremental<ReaderCapitulo>('reader_capitulos');
}

/**
 * Reconcilia deleções remotas de obras. O pull incremental (via atualizado_em)
 * nunca enxerga linhas apagadas no servidor, então uma obra deletada em outro
 * dispositivo (ou direto no Supabase) ficaria para sempre no IndexedDB local.
 * Busca só os ids do servidor (paginado — ver buscarTudoPaginado) e remove
 * localmente o que não existe mais lá.
 *
 * GUARDA CRÍTICA: ids com mutação insert/update pendente na syncQueue são
 * excluídos da remoção — são obras criadas/alteradas localmente cujo push ainda
 * não chegou ao servidor (ex.: push falhou nesta rodada por rede); apagá-las
 * destruiria dados da usuária. A checagem é feita AQUI, na hora de deletar (não
 * antes), para cobrir mutações enfileiradas no meio do próprio ciclo de sync.
 *
 * Qualquer falha aborta a reconciliação silenciosamente: nunca deletar com
 * base numa lista de ids que pode estar incompleta.
 */
async function reconciliarObrasDeletadas(): Promise<void> {
  let idsServidor: Set<string>;
  try {
    const linhas = await buscarTudoPaginado<{ id: string }>((from, to) =>
      supabase.from('obras').select('id').order('id', { ascending: true }).range(from, to)
    );
    idsServidor = new Set(linhas.map((r) => r.id));
  } catch {
    return;
  }

  // Defensivo: uma resposta vazia (sem erro) quase certamente indica um problema
  // transitório (ex.: token de auth expirando bem na hora da query) do que a
  // conta genuinamente ter zero obras — tratar como "zero" apagaria a lista
  // inteira. Só reconcilia quando o servidor claramente tem pelo menos uma.
  if (idsServidor.size === 0) return;

  const idsLocais = (await db.obras.toCollection().primaryKeys()) as string[];
  const candidatos = idsLocais.filter((id) => !idsServidor.has(id));
  if (candidatos.length === 0) return;

  const pendentes = await db.syncQueue.where('entity').equals('obras').toArray();
  const protegidos = new Set(pendentes.filter((m) => m.op !== 'delete').map((m) => m.recordId));

  const remover = candidatos.filter((id) => !protegidos.has(id));
  if (remover.length === 0) return;

  await db.obras.bulkDelete(remover);
  await db.fontes.where('obra_id').anyOf(remover).delete();
  // As tabelas do Reader penduram na obra por cascade no Postgres; localmente a
  // limpeza é explícita. reader_fontes não tem obra_id (pendura em
  // reader_obras), então é removida pelos ids das reader_obras que caíram.
  const readerObrasRemovidas = await db.reader_obras.where('obra_id').anyOf(remover).primaryKeys();
  await db.reader_obras.where('obra_id').anyOf(remover).delete();
  await db.reader_capitulos.where('obra_id').anyOf(remover).delete();
  if (readerObrasRemovidas.length > 0) {
    await db.reader_fontes.where('reader_obra_id').anyOf(readerObrasRemovidas as string[]).delete();
  }
}

/**
 * Puxa fontes do servidor. Incremental desde a migration 0027, que deu a
 * `fontes` a coluna `atualizado_em` mantida por trigger (o scraper grava
 * `ultimo_capitulo_detectado` in-place e o trigger carimba a linha sozinho).
 * Antes era um refresh completo de ~1.800 linhas a cada ciclo.
 *
 * O incremental não enxerga linhas apagadas no servidor, então a remoção local
 * vem de reconciliarLinhasDeletadas (só ids, com as mesmas guardas de pendência
 * e de resposta vazia de reconciliarObrasDeletadas).
 */
async function pullFontes(): Promise<void> {
  await pullIncremental<Fonte>('fontes');
  await reconciliarLinhasDeletadas('fontes', db.fontes);
}

/**
 * Espelha no Dexie o conteúdo completo de uma tabela do servidor SEM `clear()`:
 * regrava as linhas do servidor (menos as com mutação pendente) e remove só as
 * locais que sumiram do servidor (também menos as pendentes). O antigo
 * clear()+bulkPut apagava e recriava a tabela inteira numa transação — uma
 * escrita local concorrente (ex.: fonte criada no meio do ciclo) era varrida, e
 * uma transação travada deixava o ciclo preso em "Syncing…" para sempre.
 *
 * A fila é lida DENTRO da transação (junto com a tabela), então uma mutação
 * enfileirada antes dela começar é sempre vista.
 */
async function reconciliarTabela<T extends { id: string }>(
  entity: 'listas',
  tabela: {
    bulkPut: (rows: T[]) => PromiseLike<unknown>;
    bulkDelete: (ids: string[]) => PromiseLike<unknown>;
    toArray: () => PromiseLike<unknown[]>;
  },
  rows: T[]
): Promise<void> {
  // Resposta vazia sem erro é quase sempre problema transitório (auth expirando),
  // não "conta sem nada": não apaga o espelho local por causa dela.
  const idsServidor = new Set(rows.map((r) => r.id));
  await db.transaction('rw', [db[entity], db.syncQueue], async () => {
    const pendentes = await db.syncQueue.where('entity').equals(entity).toArray();
    const protegidos = new Set(pendentes.filter((m) => m.op !== 'delete').map((m) => m.recordId));

    // Só regrava o que mudou. Antes regravava a tabela inteira (1.800 fontes) a
    // cada ciclo, em cada aba aberta, segurando a syncQueue esse tempo todo; uma
    // aba congelada no meio disso travava as escritas das outras.
    const locais = new Map(((await tabela.toArray()) as T[]).map((r) => [r.id, r]));
    const aAplicar = rows.filter((r) => !protegidos.has(r.id) && !mesmoRegistro(locais.get(r.id), r));
    if (aAplicar.length > 0) await tabela.bulkPut(aAplicar);

    if (rows.length === 0) return;
    const idsLocais = [...locais.keys()];
    const remover = idsLocais.filter((id) => !idsServidor.has(id) && !protegidos.has(id));
    if (remover.length > 0) await tabela.bulkDelete(remover);
  });
}

/** Compara dois registros campo a campo, sem depender da ordem das chaves. */
export function mesmoRegistro(local: object | undefined, servidor: object): boolean {
  if (!local) return false;
  const a = local as Record<string, unknown>;
  const b = servidor as Record<string, unknown>;
  const chaves = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const chave of chaves) {
    if (JSON.stringify(a[chave]) !== JSON.stringify(b[chave])) return false;
  }
  return true;
}

async function pullListas(): Promise<void> {
  const rows = await buscarTudoPaginado<ListaItem>((from, to) =>
    supabase.from('listas').select('*').order('id', { ascending: true }).range(from, to)
  );
  await reconciliarTabela('listas', db.listas, rows);
}

let syncEmAndamento: Promise<{ ok: boolean; error?: unknown }> | null = null;
// Uma escrita local (ex.: adicionar uma fonte) pode acontecer DEPOIS que o
// pushPending() de um ciclo já em andamento já rodou — nesse caso a mutação
// nova só seria enviada no PRÓXIMO ciclo periódico (5 min), mas o
// pullFontes()/pullListas() (full refresh) do ciclo ATUAL ainda vai rodar e
// reescrever a tabela local com a versão do servidor, que não tem essa
// mutação — o registro recém-criado "some" da tela até o próximo sync. Essa
// flag fecha a janela: quando o ciclo em andamento termina, dispara mais um
// imediatamente (uma rodada extra só, não uma por chamada concorrente).
let reSyncPendente = false;

async function executarCicloSync(): Promise<{ ok: boolean; error?: unknown }> {
  try {
    // Sem isso, um IndexedDB travado (conexão perdida no iOS ou outra aba
    // segurando uma transação) deixava o ciclo pendurado até o teto de 90 s,
    // e o seguinte de novo, sem nunca dizer o motivo.
    if (!(await verificarBancoLocal())) return { ok: false, error: ERRO_BANCO_LOCAL_TRAVADO };
    const { falhas } = await pushPending();
    await pullObras();
    await reconciliarObrasDeletadas();
    await pullFontes();
    await pullListas();
    await pullReader();
    return falhas > 0
      ? { ok: false, error: `${falhas} alteração(ões) local(is) não sincronizaram, tentando de novo mais tarde` }
      : { ok: true };
  } catch (error) {
    console.error('Erro durante sincronização', error);
    return { ok: false, error };
  }
}

type EntidadeReader = 'reader_obras' | 'reader_fontes' | 'reader_capitulos';

/**
 * Remove localmente linhas de uma tabela incremental que não existem mais no
 * servidor. O pull incremental nunca vê linhas apagadas, então uma fonte ou um
 * capítulo apagado direto no servidor (ou em outro aparelho) ficaria como
 * "fantasma" local para sempre. Mesmas guardas de reconciliarObrasDeletadas:
 * falha ou resposta vazia não apaga nada, e ids com insert/update pendente na
 * syncQueue são preservados. Fontes rodam a cada ciclo (eram removidas pelo
 * antigo refresh completo); as tabelas do Reader só no Hard Sync (custo extra
 * de buscar todos os ids não vale pagar a cada 5 min).
 */
async function reconciliarLinhasDeletadas(
  entity: 'fontes' | EntidadeReader,
  tabela: {
    bulkDelete: (ids: string[]) => PromiseLike<unknown>;
    toCollection: () => { primaryKeys: () => PromiseLike<unknown[]> };
  }
): Promise<void> {
  let idsServidor: Set<string>;
  try {
    const linhas = await buscarTudoPaginado<{ id: string }>((from, to) =>
      supabase.from(entity).select('id').order('id', { ascending: true }).range(from, to)
    );
    idsServidor = new Set(linhas.map((r) => r.id));
  } catch {
    return;
  }
  if (idsServidor.size === 0) return;

  const idsLocais = (await tabela.toCollection().primaryKeys()) as string[];
  const candidatos = idsLocais.filter((id) => !idsServidor.has(id));
  if (candidatos.length === 0) return;

  // Lido na hora de deletar (não antes), pra cobrir mutações enfileiradas no meio.
  const pendentes = await db.syncQueue.where('entity').equals(entity).toArray();
  const protegidos = new Set(pendentes.filter((m) => m.op !== 'delete').map((m) => m.recordId));
  const remover = candidatos.filter((id) => !protegidos.has(id));
  if (remover.length > 0) await tabela.bulkDelete(remover);
}

// Tabelas com pull incremental (watermark em meta). listas é refresh completo.
const ENTIDADES_INCREMENTAIS: SyncEntity[] = ['obras', 'fontes', 'reader_obras', 'reader_fontes', 'reader_capitulos'];

// Teto de duração de um ciclo. Sem ele, uma chamada que nunca responde (rede
// que cai no meio, aba em segundo plano no iOS) deixava syncEmAndamento preso
// e o app em "Syncing…" para sempre, sem nenhum novo ciclo conseguir começar.
export const TEMPO_MAXIMO_CICLO_MS = 90_000;

export function comLimiteDeTempo(
  ciclo: Promise<{ ok: boolean; error?: unknown }>,
  limiteMs = TEMPO_MAXIMO_CICLO_MS
): Promise<{ ok: boolean; error?: unknown }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.error('Sincronização excedeu o tempo limite, liberando para uma nova tentativa');
      resolve({ ok: false, error: 'Sync timed out, will try again' });
    }, limiteMs);
    void ciclo.then((r) => {
      clearTimeout(timer);
      resolve(r);
    });
  });
}

type ResultadoSync = { ok: boolean; error?: unknown };

/**
 * Nova tentativa automática quando um ciclo falha (envio recusado, rede que
 * caiu no meio, tempo esgotado). Antes a próxima chance era só o intervalo de
 * 5 min do SyncContext ou outra escrita local. Espera cresce a cada falha
 * seguida e zera no primeiro ciclo ok. Offline e aba escondida não agendam:
 * os eventos `online` e `visibilitychange` do SyncContext já disparam o sync.
 */
const ATRASOS_NOVA_TENTATIVA_PADRAO_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
let atrasosNovaTentativaMs = ATRASOS_NOVA_TENTATIVA_PADRAO_MS;
let falhasSeguidas = 0;
let timerNovaTentativa: ReturnType<typeof setTimeout> | null = null;

function cancelarNovaTentativa(): void {
  if (timerNovaTentativa) clearTimeout(timerNovaTentativa);
  timerNovaTentativa = null;
}

function agendarNovaTentativa(resultado: ResultadoSync): void {
  if (resultado.ok) {
    falhasSeguidas = 0;
    cancelarNovaTentativa();
    return;
  }
  if (resultado.error === 'offline' || resultado.error === 'hidden') return;
  const atraso = atrasosNovaTentativaMs[Math.min(falhasSeguidas, atrasosNovaTentativaMs.length - 1)];
  falhasSeguidas++;
  cancelarNovaTentativa();
  timerNovaTentativa = setTimeout(() => {
    timerNovaTentativa = null;
    void syncNow();
  }, atraso);
}

/** Só para testes: troca os atrasos da nova tentativa e zera o estado. */
export function configurarNovaTentativa(atrasosMs: number[] = ATRASOS_NOVA_TENTATIVA_PADRAO_MS): void {
  atrasosNovaTentativaMs = atrasosMs;
  falhasSeguidas = 0;
  cancelarNovaTentativa();
}

/** Há uma nova tentativa agendada? (usado em testes) */
export function novaTentativaAgendada(): boolean {
  return timerNovaTentativa !== null;
}

// Quem quer saber de TODO ciclo concluído, inclusive os disparados pela nova
// tentativa automática (o SyncContext usa pra atualizar "Synced at" e o erro).
const ouvintesCiclo = new Set<(resultado: ResultadoSync) => void>();

export function aoConcluirCiclo(ouvinte: (resultado: ResultadoSync) => void): () => void {
  ouvintesCiclo.add(ouvinte);
  return () => {
    ouvintesCiclo.delete(ouvinte);
  };
}

function iniciarCiclo(): Promise<{ ok: boolean; error?: unknown }> {
  const execucao = comLimiteDeTempo(executarCicloSync()).then((resultado) => {
    agendarNovaTentativa(resultado);
    for (const ouvinte of ouvintesCiclo) ouvinte(resultado);
    return resultado;
  }).finally(() => {
    syncEmAndamento = null;
    if (reSyncPendente && isOnline() && abaVisivel()) {
      reSyncPendente = false;
      syncEmAndamento = iniciarCiclo();
    }
  });
  return execucao;
}

/**
 * Roda o ciclo completo: envia pendências, depois puxa mudanças do servidor.
 * Silencioso se offline. Chamadas concorrentes (ex.: uma atualização em massa
 * via CSV dispara uma por linha, ou o gatilho automático de uma escrita
 * enquanto o sync periódico já está rodando) compartilham a MESMA execução em
 * andamento em vez de virar no-op — antes, só a primeira chamada realmente
 * rodava pushPending e as demais recebiam `{ok: false, error: 'already-syncing'}`
 * sem nunca reagendar o envio das suas próprias mutações. Ver reSyncPendente
 * acima pra por que isso sozinho ainda não bastava.
 */
export function syncNow(): Promise<{ ok: boolean; error?: unknown }> {
  if (syncEmAndamento) {
    reSyncPendente = true;
    return syncEmAndamento;
  }
  if (!isOnline()) return Promise.resolve({ ok: false, error: 'offline' });
  if (!abaVisivel()) return Promise.resolve({ ok: false, error: 'hidden' });

  syncEmAndamento = iniciarCiclo();
  return syncEmAndamento;
}

/** Resolve quando não há ciclo rodando, inclusive o re-sync encadeado. */
export async function esperarSyncOcioso(): Promise<void> {
  while (syncEmAndamento) await syncEmAndamento;
}

/**
 * Hard Sync: zera os watermarks do pull incremental e roda um ciclo completo,
 * re-baixando tudo do servidor, e depois remove do Reader local o que foi
 * apagado no servidor. A syncQueue NUNCA é limpa e as guardas de pull
 * (pullIncremental/reconciliarTabela) preservam edições locais pendentes. Se
 * falhar no meio, os watermarks seguem ausentes e o próximo sync repete o pull
 * completo. Offline: não apaga nada.
 */
export async function hardSync(): Promise<{ ok: boolean; error?: unknown }> {
  if (!isOnline()) return { ok: false, error: 'offline' };
  // Espera ciclos em andamento (inclusive o re-sync encadeado): um ciclo que já
  // leu o watermark antes de ele ser zerado faria um pull só incremental.
  await esperarSyncOcioso();
  await db.meta.bulkDelete(ENTIDADES_INCREMENTAIS.map((e) => `lastSyncedAt:${e}`));
  const resultado = await syncNow();
  // A reconciliação roda mesmo com ciclo parcial (ex.: pendência que não
  // enviou): ela só remove ids ausentes do servidor e tem guardas próprias.
  try {
    await reconciliarLinhasDeletadas('reader_obras', db.reader_obras);
    await reconciliarLinhasDeletadas('reader_fontes', db.reader_fontes);
    await reconciliarLinhasDeletadas('reader_capitulos', db.reader_capitulos);
  } catch (error) {
    console.error('Erro ao reconciliar linhas apagadas do Reader', error);
    return resultado.ok ? { ok: false, error } : resultado;
  }
  return resultado;
}
