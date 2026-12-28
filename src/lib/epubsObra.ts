import { db } from '../db/localDb';
import { updateObra } from '../db/repo';
import type { EpubGuardado, Obra } from '../types';
import { apagarEpubs, enviarEpub } from './epubStorage';
import { newId } from './id';
import type { CapituloNovel } from './novel/lerTxt';

/** O que torna uma cópia diferente da outra: gerar a mesma combinação substitui. */
export type CombinacaoEpub = Pick<EpubGuardado, 'publisher' | 'volume'>;

type CamposEpub = Pick<
  Obra,
  'epubs' | 'epub_path' | 'kindle_em' | 'kindle_site' | 'kindle_primeiro_capitulo' | 'kindle_ultimo_capitulo'
>;

const ID_LEGADO = 'legado';

/** EPUBs guardados, do mais novo para o mais antigo. Inclui a cópia única de antes da migration 0036. */
export function epubsDaObra(obra: CamposEpub): EpubGuardado[] {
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

/** Menor e maior número entre os títulos; nulos quando nenhum título tem número. */
export function faixaDeCapitulos(capitulos: Pick<CapituloNovel, 'numero'>[]): Pick<EpubGuardado, 'primeiro' | 'ultimo'> {
  const numeros = capitulos.map((c) => c.numero).filter((n): n is number => n !== null);
  if (numeros.length === 0) return { primeiro: null, ultimo: null };
  return { primeiro: Math.min(...numeros), ultimo: Math.max(...numeros) };
}

/** Saiu capítulo depois do último que há nos EPUBs guardados. Sem um dos números, não dá pra saber. */
export function epubDesatualizado(obra: CamposEpub & Pick<Obra, 'ultimo_capitulo_lancado'>): boolean {
  const ultimos = epubsDaObra(obra).flatMap((e) => (e.ultimo === null ? [] : [e.ultimo]));
  return ultimos.length > 0 && obra.ultimo_capitulo_lancado != null && obra.ultimo_capitulo_lancado > Math.max(...ultimos);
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
