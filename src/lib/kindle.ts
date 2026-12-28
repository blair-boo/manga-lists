import type { Obra } from '../types';
import type { CapituloNovel } from './novel/lerTxt';

type CamposKindle = Pick<
  Obra,
  'kindle_em' | 'kindle_site' | 'kindle_primeiro_capitulo' | 'kindle_ultimo_capitulo' | 'ultimo_capitulo_lancado'
>;

/** Menor e maior número entre os títulos; nulos quando nenhum título tem número. */
export function faixaDeCapitulos(
  capitulos: Pick<CapituloNovel, 'numero'>[]
): Required<Pick<Obra, 'kindle_primeiro_capitulo' | 'kindle_ultimo_capitulo'>> {
  const numeros = capitulos.map((c) => c.numero).filter((n): n is number => n !== null);
  return {
    kindle_primeiro_capitulo: numeros.length > 0 ? Math.min(...numeros) : null,
    kindle_ultimo_capitulo: numeros.length > 0 ? Math.max(...numeros) : null,
  };
}

/** Saiu capítulo depois do último que está no arquivo. Sem um dos números, não dá pra saber. */
export function kindleDesatualizado(obra: CamposKindle): boolean {
  return (
    !!obra.kindle_em &&
    obra.kindle_ultimo_capitulo != null &&
    obra.ultimo_capitulo_lancado != null &&
    obra.ultimo_capitulo_lancado > obra.kindle_ultimo_capitulo
  );
}

/** "Kindle · Readhive · ch. 1 to 117 · 28/12/2026", só com as partes conhecidas. */
export function descreverKindle(obra: CamposKindle): string {
  const { kindle_primeiro_capitulo: primeiro, kindle_ultimo_capitulo: ultimo } = obra;
  let capitulos: string | null = null;
  if (ultimo != null) {
    if (primeiro == null) capitulos = `up to ch. ${ultimo}`;
    else capitulos = primeiro === ultimo ? `ch. ${ultimo}` : `ch. ${primeiro} to ${ultimo}`;
  }
  const partes = ['Kindle', obra.kindle_site, capitulos, obra.kindle_em && new Date(obra.kindle_em).toLocaleDateString('pt-BR')];
  const novos = kindleDesatualizado(obra) ? ` (new chapters, up to ${obra.ultimo_capitulo_lancado})` : '';
  return partes.filter(Boolean).join(' · ') + novos;
}
