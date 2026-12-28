import { db } from '../db/localDb';
import { updateObra } from '../db/repo';
import type { EpubGuardado, Obra } from '../types';
import { apagarEpubs, enviarEpub } from './epubStorage';
import { newId } from './id';

/** O que torna uma cópia diferente da outra: gerar a mesma combinação substitui. */
export type CombinacaoEpub = Pick<EpubGuardado, 'publisher' | 'volume'>;

const ID_LEGADO = 'legado';

/** EPUBs guardados, do mais novo para o mais antigo. Inclui a cópia única de antes da migration 0036. */
export function epubsDaObra(
  obra: Pick<Obra, 'epubs' | 'epub_path' | 'kindle_em' | 'kindle_site' | 'kindle_primeiro_capitulo' | 'kindle_ultimo_capitulo'>
): EpubGuardado[] {
  const lista = [...(obra.epubs ?? [])];
  if (obra.epub_path && !lista.some((e) => e.path === obra.epub_path)) {
    lista.push({
      id: ID_LEGADO,
      path: obra.epub_path,
      publisher: obra.kindle_site ?? null,
      volume: null,
      primeiro: obra.kindle_primeiro_capitulo ?? null,
      ultimo: obra.kindle_ultimo_capitulo ?? null,
      gerado_em: obra.kindle_em ?? null,
      tamanho: null,
    });
  }
  return lista.sort((a, b) => (b.gerado_em ?? '').localeCompare(a.gerado_em ?? ''));
}

/** Capítulos no aparelho: os deste arquivo mais os dos outros volumes do mesmo publisher. */
export function faixaNoKindle(
  lista: EpubGuardado[],
  novo: Pick<EpubGuardado, 'publisher' | 'volume' | 'primeiro' | 'ultimo'>
): Required<Pick<Obra, 'kindle_primeiro_capitulo' | 'kindle_ultimo_capitulo'>> {
  const volumes = lista.filter((e) => normalizar(e.publisher) === normalizar(novo.publisher) && e.volume !== novo.volume);
  const numeros = [novo, ...volumes].flatMap((e) => [e.primeiro, e.ultimo]).filter((n): n is number => n !== null);
  return {
    kindle_primeiro_capitulo: numeros.length > 0 ? Math.min(...numeros) : null,
    kindle_ultimo_capitulo: numeros.length > 0 ? Math.max(...numeros) : null,
  };
}

const normalizar = (publisher: string | null) => (publisher ?? '').trim().toLowerCase();

export function acharEpub(lista: EpubGuardado[], { publisher, volume }: CombinacaoEpub): EpubGuardado | null {
  return lista.find((e) => normalizar(e.publisher) === normalizar(publisher) && e.volume === volume) ?? null;
}

/** "Readhive · vol. 2 · ch. 1 to 117 · 28/12/2026 · 846 KB", só com as partes conhecidas. */
export function descreverEpub(epub: EpubGuardado): string {
  const { primeiro, ultimo } = epub;
  let capitulos: string | null = null;
  if (ultimo !== null) capitulos = primeiro === null || primeiro === ultimo ? `ch. ${ultimo}` : `ch. ${primeiro} to ${ultimo}`;
  return [
    epub.publisher || 'No publisher',
    epub.volume !== null && `vol. ${epub.volume}`,
    capitulos,
    epub.gerado_em && new Date(epub.gerado_em).toLocaleDateString('pt-BR'),
    epub.tamanho !== null && descreverTamanho(epub.tamanho),
  ]
    .filter(Boolean)
    .join(' · ');
}

function descreverTamanho(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Guarda o arquivo na obra. A mesma combinação de publisher e volume substitui a
 * cópia anterior; outra combinação ganha a sua. A lista é relida do banco local
 * para não partir de uma tela desatualizada.
 */
export async function guardarEpubNaObra(
  obraId: string,
  epub: Blob,
  nomeArquivo: string,
  dados: Omit<EpubGuardado, 'id' | 'path' | 'gerado_em' | 'tamanho'>
): Promise<void> {
  const lista = epubsDaObra(await obraLocal(obraId));
  const anterior = acharEpub(lista, dados);
  const id = anterior && anterior.id !== ID_LEGADO ? anterior.id : newId();
  // Pasta por cópia: dois publishers podem gerar o mesmo nome de arquivo.
  const path = `${obraId}/out/${id}/${nomeArquivo}`;
  await enviarEpub(path, epub);
  const novo: EpubGuardado = { ...dados, id, path, gerado_em: new Date().toISOString(), tamanho: epub.size };
  await gravarLista(obraId, [novo, ...lista.filter((e) => e !== anterior)]);
  if (anterior && anterior.path !== path) {
    // O novo já está salvo: uma falha aqui só deixa o antigo sobrando.
    await apagarEpubs([anterior.path]).catch((err) => console.warn('EPUB antigo não apagado', err));
  }
}

/** Apaga o arquivo e depois tira da lista: se o arquivo não sair, a cópia continua visível. */
export async function apagarEpubDaObra(obraId: string, epub: EpubGuardado): Promise<void> {
  await apagarEpubs([epub.path]);
  const lista = epubsDaObra(await obraLocal(obraId));
  await gravarLista(
    obraId,
    lista.filter((e) => e.path !== epub.path)
  );
}

async function obraLocal(id: string): Promise<Obra> {
  const obra = await db.obras.get(id);
  if (!obra) throw new Error('This work no longer exists.');
  return obra;
}

/** A cópia antiga passa a morar na lista, então `epub_path` esvazia. */
async function gravarLista(obraId: string, lista: EpubGuardado[]): Promise<void> {
  const epubs = lista.map((e) => (e.id === ID_LEGADO ? { ...e, id: newId() } : e));
  await updateObra(obraId, { epubs, epub_path: null });
}
