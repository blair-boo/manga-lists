import { db, enqueueMutation } from './localDb';
import { newId } from '../lib/id';
import { deriveSite } from '../lib/site';
import { escolherDuplicata, type ObraDuplicada } from '../lib/duplicatas';
import { sincronizarCatalogoDeObra } from '../lib/listas';
import { ultimoLivreDaObra } from '../lib/obra';
import {
  CAMPOS_ESPELHADOS,
  CAMPOS_SO_PREENCHE_VAZIO,
  analisarPar,
  montarPatches,
  valorVazio,
  type Escolhas,
} from '../lib/conflitosVinculo';
import { syncNow } from '../sync/sync';
import type {
  FamiliaTipo,
  Fonte,
  Obra,
  ReaderCapitulo,
  ReaderFonte,
  ReaderObra,
  StatusAprovacao,
  Tipo,
} from '../types';

function triggerBackgroundSync(): void {
  void syncNow();
}

export type NovaObra = Omit<Obra, 'id' | 'criado_em' | 'atualizado_em'>;

export async function createObra(input: NovaObra, dispararSync = true): Promise<Obra> {
  const now = new Date().toISOString();
  const obra: Obra = { ...input, id: newId(), criado_em: now, atualizado_em: now };
  await db.obras.put(obra);
  await enqueueMutation({ entity: 'obras', op: 'insert', recordId: obra.id, payload: obra });
  if (dispararSync) triggerBackgroundSync();
  void sincronizarCatalogoDeObra('genero', obra.generos);
  void sincronizarCatalogoDeObra('tag', obra.tags);
  return obra;
}

/**
 * Grava a mudança na obra (Dexie + fila de sync + catálogos), sem espelhar.
 * Base comum de updateObra, do espelhamento e da resolução de divergências.
 */
async function gravarObra(id: string, changes: Partial<NovaObra>): Promise<Obra | undefined> {
  const now = new Date().toISOString();
  await db.obras.update(id, { ...changes, atualizado_em: now });
  const full = await db.obras.get(id);
  if (!full) return undefined;
  await enqueueMutation({ entity: 'obras', op: 'update', recordId: id, payload: full });
  triggerBackgroundSync();
  if ('generos' in changes) void sincronizarCatalogoDeObra('genero', changes.generos as string[] | null);
  if ('tags' in changes) void sincronizarCatalogoDeObra('tag', changes.tags as string[] | null);
  return full;
}

/**
 * Replica os campos espelhados na obra vinculada, sem reentrar no espelhamento
 * (evita recursão). Campos de CAMPOS_SO_PREENCHE_VAZIO (autor) só entram quando
 * o destino está vazio e o valor novo não é vazio.
 */
async function espelharCampos(obraId: string, changes: Partial<NovaObra>): Promise<void> {
  const destino = await db.obras.get(obraId);
  if (!destino) return;
  const patch: Partial<NovaObra> = {};
  for (const campo of CAMPOS_ESPELHADOS) {
    if (!(campo in changes)) continue;
    if (CAMPOS_SO_PREENCHE_VAZIO.includes(campo)) {
      if (!valorVazio(destino[campo]) || valorVazio(changes[campo])) continue;
    }
    (patch as Record<string, unknown>)[campo] = changes[campo];
  }
  if (Object.keys(patch).length === 0) return;
  await gravarObra(obraId, patch);
}

export async function updateObra(id: string, changes: Partial<NovaObra>): Promise<void> {
  const full = await gravarObra(id, changes);
  if (!full) return;

  // Espelha título, títulos alternativos, gêneros, tags, autor (só se vazio) e
  // links pra obra vinculada (manga<->novel da mesma história). espelharCampos
  // grava via gravarObra, sem passar por updateObra, então não re-dispara o espelho.
  if (full.obra_vinculada_id && CAMPOS_ESPELHADOS.some((campo) => campo in changes)) {
    await espelharCampos(full.obra_vinculada_id, changes);
  }
}

/**
 * Resolve as divergências de um par de obras: aplica os preenchimentos (campo
 * vazio de um lado) e as escolhas da usuária para os conflitos. Conflito sem
 * escolha fica como está. Não espelha de novo: os patches já são o estado final
 * de cada lado.
 */
export async function resolverDivergencia(obraIdA: string, obraIdB: string, escolhas: Escolhas = {}): Promise<void> {
  const [a, b] = await Promise.all([db.obras.get(obraIdA), db.obras.get(obraIdB)]);
  if (!a || !b) return;
  const { patchA, patchB } = montarPatches(analisarPar(a, b), escolhas);
  if (Object.keys(patchA).length > 0) await gravarObra(obraIdA, patchA);
  if (Object.keys(patchB).length > 0) await gravarObra(obraIdB, patchB);
}

/**
 * Vincula duas obras (manga<->novel da mesma história), vínculo mútuo (Bloco B3),
 * e já resolve as divergências: campos vazios são preenchidos e os conflitos
 * seguem as `escolhas` (sem escolha, ficam para o aviso do topo).
 */
export async function vincularObras(obraIdA: string, obraIdB: string, escolhas: Escolhas = {}): Promise<void> {
  await gravarObra(obraIdA, { obra_vinculada_id: obraIdB } as Partial<NovaObra>);
  await gravarObra(obraIdB, { obra_vinculada_id: obraIdA } as Partial<NovaObra>);
  await resolverDivergencia(obraIdA, obraIdB, escolhas);
}

export async function desvincularObra(obraId: string): Promise<void> {
  const obra = await db.obras.get(obraId);
  if (!obra) return;
  await updateObra(obraId, { obra_vinculada_id: null } as Partial<NovaObra>);
  if (obra.obra_vinculada_id) {
    await updateObra(obra.obra_vinculada_id, { obra_vinculada_id: null } as Partial<NovaObra>);
  }
}

/** Cria a obra correspondente (manga<->novel) já vinculada — cadastro inline (Bloco B3). */
export async function criarObraVinculada(obraOrigemId: string, dadosNovaObra: NovaObra): Promise<Obra> {
  const nova = await createObra(dadosNovaObra, false);
  await vincularObras(obraOrigemId, nova.id);
  triggerBackgroundSync();
  return nova;
}

/**
 * Cria a contraparte manga<->novel de `obraOrigem` já vinculada, com os campos
 * espelhados (título, títulos alternativos, gêneros, tags, autor, links de catálogo)
 * copiados da origem — o espelhamento contínuo (B1) mantém os dois em sincronia
 * daí em diante. Usada tanto pelo cadastro manual de contraparte (tela da obra)
 * quanto pela ação "Create" da fila de tipos divergentes.
 */
export async function criarContraparteVinculada(obraOrigem: Obra, tipoNovo: FamiliaTipo | Tipo): Promise<Obra> {
  // Família genérica (vinda do scraper) vira Novel ou Manga; um Tipo explícito
  // (Manga, Manhwa, Manhua, Novel) é usado como veio.
  const tipo: Tipo = tipoNovo === 'novel' ? 'Novel' : tipoNovo === 'manga' ? 'Manga' : tipoNovo;
  return criarObraVinculada(obraOrigem.id, {
    tipo,
    titulo: obraOrigem.titulo,
    titulos_alternativos: obraOrigem.titulos_alternativos,
    autor: obraOrigem.autor,
    artistas: null,
    capa_url: null,
    capitulo_atual: null,
    status_leitura: null,
    status_publicacao: null,
    status_publicacao_manual: false,
    fim_de_temporada: false,
    ultimo_capitulo_lancado: null,
    ultimo_capitulo_via_scraper: false,
    score: null,
    generos: obraOrigem.generos,
    tags: obraOrigem.tags,
    observacoes: null,
    obra_vinculada_id: null,
    classificacao: null,
    novelupdates_url: obraOrigem.novelupdates_url,
    anilist_url: obraOrigem.anilist_url,
    myanimelist_url: obraOrigem.myanimelist_url,
    mangaupdates_url: obraOrigem.mangaupdates_url,
    mangadex_url: obraOrigem.mangadex_url,
    mangabaka_url: obraOrigem.mangabaka_url,
    pdf: false,
    favorito: false,
    nostalgic: false,
  });
}

async function apagarObraLocalERemoto(id: string): Promise<void> {
  await db.obras.delete(id);
  await db.fontes.where('obra_id').equals(id).delete();
  // As linhas do Reader caem por cascade no Postgres; aqui a limpeza local é
  // explícita, no mesmo espírito da limpeza de fontes acima. Não enfileira
  // delete de cada uma: o cascade do servidor já cuida do lado remoto.
  const readerObras = (await db.reader_obras.where('obra_id').equals(id).primaryKeys()) as string[];
  await db.reader_obras.where('obra_id').equals(id).delete();
  await db.reader_capitulos.where('obra_id').equals(id).delete();
  if (readerObras.length > 0) {
    await db.reader_fontes.where('reader_obra_id').anyOf(readerObras).delete();
  }
  await enqueueMutation({ entity: 'obras', op: 'delete', recordId: id, payload: null });
}

/**
 * Apaga a obra. Se ela tem obra vinculada: com `excluirVinculada` apaga as duas;
 * sem, a vinculada é mantida e perde o vínculo (o banco faz o mesmo por
 * `on delete set null`, mas o Dexie local precisa ser atualizado aqui).
 */
export async function deleteObra(id: string, opcoes: { excluirVinculada?: boolean } = {}): Promise<void> {
  const obra = await db.obras.get(id);
  const vinculadaId = obra?.obra_vinculada_id ?? null;
  await apagarObraLocalERemoto(id);
  if (vinculadaId) {
    if (opcoes.excluirVinculada) {
      await apagarObraLocalERemoto(vinculadaId);
    } else if (await db.obras.get(vinculadaId)) {
      await gravarObra(vinculadaId, { obra_vinculada_id: null } as Partial<NovaObra>);
    }
  }
  triggerBackgroundSync();
}

export type NovaFonte = Omit<Fonte, 'id' | 'criado_em' | 'atualizado_em'>;

export async function createFonte(input: NovaFonte, dispararSync = true): Promise<Fonte> {
  const now = new Date().toISOString();
  const fonte: Fonte = { ...input, id: newId(), criado_em: now, atualizado_em: now };
  await db.fontes.put(fonte);
  await enqueueMutation({ entity: 'fontes', op: 'insert', recordId: fonte.id, payload: fonte });
  if (dispararSync) triggerBackgroundSync();
  return fonte;
}

export async function updateFonte(id: string, changes: Partial<NovaFonte>): Promise<void> {
  // Edição de capítulo feita por aqui (app) é manual por padrão — o scraper
  // (Python) escreve direto no Supabase, sem passar por esta função.
  //
  // "Por padrão", não sempre: quem sabe que o número veio de uma fonte externa
  // passa `atualizado_por_scraper` explicitamente, e aí a decisão do chamador
  // vale. É o caso da importação do comix.to, que lê o `latestChapter` da
  // própria página da obra — mesma natureza do scraper, e o código dela já
  // pedia `true`. Antes esse `true` era sobrescrito por `false` logo abaixo
  // (o campo estava no spread, mas a linha seguinte passava por cima), então
  // capítulo vindo do comix nunca contava como confirmado: `temNovoCapitulo`
  // (lib/obra.ts) exige `ultimo_capitulo_via_scraper`, que sai justamente
  // daqui via recalcUltimoCapituloLancado. Resultado: 310 das 430 fontes do
  // comix marcadas como não-verificadas, e nenhuma delas acendendo o aviso de
  // capítulo novo.
  const merged: Partial<NovaFonte> = { ...changes };
  if ('ultimo_capitulo_detectado' in changes && !('atualizado_por_scraper' in changes)) {
    merged.atualizado_por_scraper = false;
  }
  // Número digitado à mão invalida o último livre que o scraper tinha visto
  // (era de outro número); sem ele, o livre da fonte passa a ser o próprio
  // detectado (ver ultimoLivreDaFonte em lib/obra.ts).
  if ('ultimo_capitulo_detectado' in changes && !('ultimo_capitulo_livre_detectado' in changes)) {
    merged.ultimo_capitulo_livre_detectado = null;
  }

  await db.fontes.update(id, { ...merged, atualizado_em: new Date().toISOString() });
  const full = await db.fontes.get(id);
  if (!full) return;
  await enqueueMutation({ entity: 'fontes', op: 'update', recordId: id, payload: full });
  triggerBackgroundSync();
  await recalcUltimoCapituloLancado(full.obra_id);
}

export async function setFonteAprovacao(id: string, status: StatusAprovacao): Promise<void> {
  await updateFonte(id, { status_aprovacao: status });
}

/**
 * Define manualmente o tipo de uma fonte (manga/novel) e, opcionalmente, move a
 * fonte pra outra obra (a contraparte manga<->novel). Marca tipo_manual=true —
 * garantia crítica do Bloco B4: o scraper nunca sobrescreve essa decisão nem
 * reatribui a fonte de volta à obra original em runs futuras.
 */
export async function setFonteTipo(fonteId: string, tipo: Fonte['tipo_detectado'], novaObraId?: string): Promise<void> {
  const antes = await db.fontes.get(fonteId);
  const obraOrigemId = antes?.obra_id;

  const changes: Partial<NovaFonte> = { tipo_detectado: tipo, tipo_manual: true };
  if (novaObraId) changes.obra_id = novaObraId;

  await db.fontes.update(fonteId, { ...changes, atualizado_em: new Date().toISOString() });
  const full = await db.fontes.get(fonteId);
  if (!full) return;
  await enqueueMutation({ entity: 'fontes', op: 'update', recordId: fonteId, payload: full });
  triggerBackgroundSync();

  await recalcUltimoCapituloLancado(full.obra_id);
  if (obraOrigemId && obraOrigemId !== full.obra_id) {
    await recalcUltimoCapituloLancado(obraOrigemId);
  }
}

export async function deleteFonte(id: string): Promise<void> {
  const fonte = await db.fontes.get(id);
  await db.fontes.delete(id);
  await enqueueMutation({ entity: 'fontes', op: 'delete', recordId: id, payload: null });
  triggerBackgroundSync();
  if (fonte) await recalcUltimoCapituloLancado(fonte.obra_id);
}

async function recalcUltimoCapituloLancado(obraId: string): Promise<void> {
  const obra = await db.obras.get(obraId);
  if (!obra) return;

  const fontes = await db.fontes.where('obra_id').equals(obraId).toArray();
  const aprovadas = fontes.filter((f) => f.status_aprovacao === 'aprovado' && f.ultimo_capitulo_detectado != null);
  const maior = aprovadas.length > 0 ? Math.max(...aprovadas.map((f) => f.ultimo_capitulo_detectado as number)) : null;
  const viaScraper =
    maior !== null && aprovadas.some((f) => f.ultimo_capitulo_detectado === maior && f.atualizado_por_scraper);
  const livre = ultimoLivreDaObra(aprovadas);

  // Normaliza com ?? antes de comparar: registros locais antigos podem ter o
  // campo undefined, e undefined === null falharia gerando gravação redundante.
  if (
    (obra.ultimo_capitulo_lancado ?? null) === maior &&
    (obra.ultimo_capitulo_via_scraper ?? false) === viaScraper &&
    (obra.ultimo_capitulo_livre ?? null) === livre
  )
    return;

  await updateObra(obraId, {
    ultimo_capitulo_lancado: maior,
    ultimo_capitulo_via_scraper: viaScraper,
    ultimo_capitulo_livre: livre,
  } as Partial<NovaObra>);
}

/**
 * Procura uma obra já cadastrada com o mesmo título. A regra em si vive em
 * ../lib/duplicatas (módulo puro, testável); aqui só entra a leitura do Dexie.
 * `excluirId` tira a própria obra da busca — sem ele, editar o título de uma
 * obra existente acusaria duplicata contra ela mesma.
 */
export async function encontrarObraDuplicada(titulo: string, excluirId?: string): Promise<ObraDuplicada | null> {
  return escolherDuplicata(await db.obras.toArray(), titulo, excluirId);
}

/**
 * Cria uma obra + suas fontes de uma vez. Dedupe de título case-insensitive:
 * se já existe uma obra com o mesmo título, retorna a existente sem criar nada.
 * Usada pela tela de Cadastrar (tanto no modo rápido quanto no completo).
 */
export async function criarObraComFontes(
  obra: NovaObra,
  urlsFontes: string[]
): Promise<{ obra: Obra; jaExistia: boolean }> {
  const existente = await db.obras.where('titulo').equalsIgnoreCase(obra.titulo.trim()).first();
  if (existente) {
    return { obra: existente, jaExistia: true };
  }

  // Adia o sync até obra + todas as fontes estarem enfileiradas, disparando uma
  // vez só no fim. Se disparasse durante o loop, o pullFontes (que faz clear +
  // refill do servidor) rodaria antes de as fontes serem enviadas e apagaria as
  // fontes locais recém-criadas — corrida que fazia as fontes "sumirem".
  const criada = await createObra(obra, false);

  for (const url of urlsFontes) {
    await createFonte(
      {
        obra_id: criada.id,
        site: deriveSite(url),
        url,
        ultimo_capitulo_detectado: null,
        atualizado_por_scraper: false,
        confiavel: true,
        status_aprovacao: 'aprovado',
        descoberta_automaticamente: false,
        ultima_verificacao: null,
        tipo_detectado: null,
        tipo_manual: false,
        ordem: null,
      },
      false
    );
  }

  triggerBackgroundSync();
  return { obra: criada, jaExistia: false };
}

// ---------------------------------------------------------------------------
// Reader
//
// Mesmo padrão de createFonte/updateFonte: grava no Dexie, enfileira a mutação
// e dispara o sync em background. Nada aqui acessa a rede diretamente.
// ---------------------------------------------------------------------------

export type NovaReaderObra = Omit<ReaderObra, 'id' | 'criado_em' | 'atualizado_em'>;
export type NovaReaderFonte = Omit<ReaderFonte, 'id' | 'criado_em' | 'atualizado_em'>;
export type NovoReaderCapitulo = Omit<ReaderCapitulo, 'id' | 'criado_em' | 'atualizado_em'>;

/** Valores iniciais de uma obra recém-inscrita no Reader. */
export function readerObraPadrao(obraId: string): NovaReaderObra {
  return {
    obra_id: obraId,
    concluido: false,
    busca_manual: false,
    estado: 'aguardando',
    estado_em: new Date().toISOString(),
    ultima_busca_em: null,
    ultima_busca_ok: null,
    ultima_busca_mensagem: null,
    total_capitulos_site: null,
    total_side_stories_site: null,
    info_titulo: null,
    info_autor: null,
    info_score: null,
    info_status: null,
    info_link: null,
    info_sinopse: null,
    info_generos: null,
    info_tags: null,
    espelhar: {},
    pasta_storage: null,
    capa_path: null,
    epub_path: null,
    epub_gerado_em: null,
    epub_parcial_path: null,
    epub_parcial_gerado_em: null,
    pdf_path: null,
    pdf_gerado_em: null,
  };
}

export async function criarReaderObra(input: NovaReaderObra, dispararSync = true): Promise<ReaderObra> {
  const now = new Date().toISOString();
  const readerObra: ReaderObra = { ...input, id: newId(), criado_em: now, atualizado_em: now };
  await db.reader_obras.put(readerObra);
  await enqueueMutation({ entity: 'reader_obras', op: 'insert', recordId: readerObra.id, payload: readerObra });
  if (dispararSync) triggerBackgroundSync();
  return readerObra;
}

export async function updateReaderObra(id: string, changes: Partial<NovaReaderObra>): Promise<void> {
  await db.reader_obras.update(id, { ...changes, atualizado_em: new Date().toISOString() });
  const full = await db.reader_obras.get(id);
  if (!full) return;
  await enqueueMutation({ entity: 'reader_obras', op: 'update', recordId: id, payload: full });
  triggerBackgroundSync();
}

/** Remove a obra do Reader. As fontes e capítulos caem por cascade no servidor. */
export async function deleteReaderObra(id: string): Promise<void> {
  await db.reader_obras.delete(id);
  await db.reader_fontes.where('reader_obra_id').equals(id).delete();
  await db.reader_capitulos.where('reader_obra_id').equals(id).delete();
  await enqueueMutation({ entity: 'reader_obras', op: 'delete', recordId: id, payload: null });
  triggerBackgroundSync();
}

export async function criarReaderFonte(input: NovaReaderFonte, dispararSync = true): Promise<ReaderFonte> {
  const now = new Date().toISOString();
  const fonte: ReaderFonte = { ...input, id: newId(), criado_em: now, atualizado_em: now };
  await db.reader_fontes.put(fonte);
  await enqueueMutation({ entity: 'reader_fontes', op: 'insert', recordId: fonte.id, payload: fonte });
  if (dispararSync) triggerBackgroundSync();
  return fonte;
}

export async function updateReaderFonte(id: string, changes: Partial<NovaReaderFonte>): Promise<void> {
  await db.reader_fontes.update(id, { ...changes, atualizado_em: new Date().toISOString() });
  const full = await db.reader_fontes.get(id);
  if (!full) return;
  await enqueueMutation({ entity: 'reader_fontes', op: 'update', recordId: id, payload: full });
  triggerBackgroundSync();
}

export async function deleteReaderFonte(id: string): Promise<void> {
  await db.reader_fontes.delete(id);
  await enqueueMutation({ entity: 'reader_fontes', op: 'delete', recordId: id, payload: null });
  triggerBackgroundSync();
}

/**
 * Marca uma fonte como preferida, desmarcando as outras da mesma obra —
 * "preferida" é o default da tela de download, então só uma faz sentido.
 */
export async function definirFontePreferida(readerObraId: string, fonteId: string): Promise<void> {
  const fontes = await db.reader_fontes.where('reader_obra_id').equals(readerObraId).toArray();
  for (const fonte of fontes) {
    const deveSer = fonte.id === fonteId;
    if (fonte.preferida !== deveSer) await updateReaderFonte(fonte.id, { preferida: deveSer });
  }
}

export async function criarReaderCapitulo(
  input: NovoReaderCapitulo,
  dispararSync = true
): Promise<ReaderCapitulo> {
  const now = new Date().toISOString();
  const capitulo: ReaderCapitulo = { ...input, id: newId(), criado_em: now, atualizado_em: now };
  await db.reader_capitulos.put(capitulo);
  await enqueueMutation({ entity: 'reader_capitulos', op: 'insert', recordId: capitulo.id, payload: capitulo });
  if (dispararSync) triggerBackgroundSync();
  return capitulo;
}

export async function updateReaderCapitulo(id: string, changes: Partial<NovoReaderCapitulo>): Promise<void> {
  // Toda troca de estado carimba estado_em: é o que a lista mostra como
  // "data/hora do status" sem precisar de um campo separado por estágio.
  const merged: Partial<NovoReaderCapitulo> = { ...changes };
  if ('estado' in changes) merged.estado_em = new Date().toISOString();

  await db.reader_capitulos.update(id, { ...merged, atualizado_em: new Date().toISOString() });
  const full = await db.reader_capitulos.get(id);
  if (!full) return;
  await enqueueMutation({ entity: 'reader_capitulos', op: 'update', recordId: id, payload: full });
  triggerBackgroundSync();
}

export async function deleteReaderCapitulo(id: string): Promise<void> {
  await db.reader_capitulos.delete(id);
  await enqueueMutation({ entity: 'reader_capitulos', op: 'delete', recordId: id, payload: null });
  triggerBackgroundSync();
}
