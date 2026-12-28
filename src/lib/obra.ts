import type { FamiliaTipo, Fonte, Obra, Tipo } from '../types';

/**
 * Mapeia `obra.tipo` (Manga/Manhwa/Manhua/Novel) pra família 'manga'/'novel',
 * usada para comparar com o tipo detectado de uma fonte (handout consolidado,
 * Bloco B0/B1). Manga/Manhwa/Manhua não se distinguem aqui.
 */
export function familiaDeTipo(tipo: Tipo | null): FamiliaTipo | null {
  if (tipo === 'Novel') return 'novel';
  if (tipo === 'Manga' || tipo === 'Manhwa' || tipo === 'Manhua') return 'manga';
  return null;
}

/**
 * Indica se o scraper confirmou um capítulo mais novo do que o já lido.
 * Usado tanto no card quanto no filtro/ordenação da lista principal.
 */
export function temNovoCapitulo(obra: Obra): boolean {
  return (
    obra.ultimo_capitulo_via_scraper &&
    obra.ultimo_capitulo_lancado != null &&
    obra.capitulo_atual != null &&
    obra.ultimo_capitulo_lancado > obra.capitulo_atual
  );
}

/**
 * Quantos capítulos lançados ainda não foram lidos (0 quando não há dados
 * suficientes ou está em dia). Usado para ordenar por "mais atrasadas".
 */
export function capitulosAtrasados(obra: Obra): number {
  if (obra.ultimo_capitulo_lancado == null || obra.capitulo_atual == null) return 0;
  return Math.max(0, obra.ultimo_capitulo_lancado - obra.capitulo_atual);
}

/**
 * Percentual (0-100) da barra de andamento no card da lista, ou `null` quando
 * não há `ultimo_capitulo_lancado` pra calcular contra (a barra não aparece).
 * Com status_leitura 'Finished' a barra sempre fica em 100%, mesmo que
 * `capitulo_atual` esteja desatualizado ou abaixo do último lançado — reler
 * do zero ou ainda não ter marcado o capítulo final não deveria fazer a obra
 * parecer "não terminada" na lista.
 */
export function percentualLido(obra: Obra): number | null {
  if (obra.ultimo_capitulo_lancado == null || obra.ultimo_capitulo_lancado <= 0) return null;
  const atual = obra.status_leitura === 'Finished' ? obra.ultimo_capitulo_lancado : (obra.capitulo_atual ?? 0);
  return Math.min(100, Math.max(0, (atual / obra.ultimo_capitulo_lancado) * 100));
}

/**
 * Último capítulo livre de uma fonte: o que o scraper viu nos sites com
 * capítulo pago, ou o próprio detectado (sem paywall, ou número manual).
 */
export function ultimoLivreDaFonte(fonte: Pick<Fonte, 'ultimo_capitulo_detectado' | 'ultimo_capitulo_livre_detectado'>): number | null {
  return fonte.ultimo_capitulo_livre_detectado ?? fonte.ultimo_capitulo_detectado;
}

/**
 * Último capítulo livre da obra: o maior livre entre as fontes (se outra fonte
 * tem o capítulo de graça, ele é livre), nunca acima do maior lançado.
 * ESPELHO de `calcular_obra` em scraper/update_fontes.py.
 */
export function ultimoLivreDaObra(
  fontes: Pick<Fonte, 'ultimo_capitulo_detectado' | 'ultimo_capitulo_livre_detectado'>[],
): number | null {
  const lancados = fontes.map((f) => f.ultimo_capitulo_detectado).filter((n): n is number => n != null);
  const livres = fontes.map(ultimoLivreDaFonte).filter((n): n is number => n != null);
  if (lancados.length === 0 || livres.length === 0) return null;
  return Math.min(Math.max(...livres), Math.max(...lancados));
}

/** Último livre pra mostrar ao lado do lançado: só quando é menor que ele (há capítulo pago). */
export function livreSeDiferente(lancado: number | null | undefined, livre: number | null | undefined): number | null {
  if (lancado == null || livre == null || livre >= lancado) return null;
  return livre;
}

/** Há EPUB guardado na obra: a lista da migration 0036 ou a cópia única de antes dela. */
export function temEpub(obra: Pick<Obra, 'epubs' | 'epub_path'>): boolean {
  return (obra.epubs?.length ?? 0) > 0 || !!obra.epub_path;
}
