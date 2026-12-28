import type { Obra, StatusPublicacao } from '../types';
import { normalizarTitulo } from './duplicatas';
import { mesmoNomeCoreano } from './nomesCoreanos';
import { ehRomano } from './novelupdates';
import { familiaDeTipo } from './obra';

/**
 * Interpretação dos dados crus que o favorito do Novel Updates envia
 * (src/bookmarklets/novelupdates.js). Módulo puro, sem Dexie nem Supabase.
 */

export interface NovelUpdatesObra {
  /** Endereço canônico da série (https://www.novelupdates.com/series/<slug>/). */
  url: string;
  titulo: string;
  associados: string[];
  autores: string[];
  artistas: string[];
  ano: number | null;
  /** Linhas do campo "Status in COO", como estão no site. */
  status: string[];
  generos: string[];
  tags: string[];
  sinopse: string | null;
  capaUrl: string | null;
  capaBase64: string | null;
}

/** Slug da série, ou null se não for uma página de série do Novel Updates. */
export function slugSerieNu(url: string | null | undefined): string | null {
  try {
    const u = new URL((url ?? '').trim());
    if (!/^(www\.)?novelupdates\.com$/.test(u.hostname)) return null;
    return u.pathname.match(/^\/series\/([^/]+)/)?.[1].toLowerCase() ?? null;
  } catch {
    return null;
  }
}

function textoLimpo(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function listaLimpa(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(textoLimpo).filter((t) => t && t !== 'N/A'))];
}

/**
 * Lê o pacote do fragmento da URL (#d=...). Os dados vêm de fora do app, então
 * cada campo é conferido: o que não tem o formato esperado é descartado.
 */
export function decodificarPayloadNu(texto: string): NovelUpdatesObra {
  let d: Record<string, unknown>;
  try {
    const binario = atob(texto.replace(/-/g, '+').replace(/_/g, '/'));
    d = JSON.parse(new TextDecoder().decode(Uint8Array.from(binario, (c) => c.charCodeAt(0))));
  } catch {
    throw new Error('Could not read the Novel Updates data. Use the bookmarklet again.');
  }
  const slug = slugSerieNu(textoLimpo(d?.url));
  const titulo = textoLimpo(d?.titulo);
  if (!slug || !titulo) throw new Error('This is not data from a Novel Updates series page.');

  const ano = Number(textoLimpo(d.ano).match(/\d{4}/)?.[0]);
  const capaUrl = textoLimpo(d.capaUrl);
  const capaBase64 = textoLimpo(d.capaBase64);
  return {
    url: `https://www.novelupdates.com/series/${slug}/`,
    titulo,
    associados: listaLimpa(d.associados),
    autores: listaLimpa(d.autores),
    artistas: listaLimpa(d.artistas),
    ano: ano || null,
    status: listaLimpa(d.status),
    generos: listaLimpa(d.generos),
    tags: listaLimpa(d.tags),
    sinopse: textoLimpo(d.sinopse) || null,
    capaUrl: capaUrl.startsWith('https://') ? capaUrl : null,
    capaBase64: capaBase64.startsWith('data:image/') ? capaBase64 : null,
  };
}

const PALAVRAS_STATUS: [RegExp, StatusPublicacao][] = [
  [/\bcompleted?\b/i, 'Completed'],
  [/\bongoing\b/i, 'Ongoing'],
  [/\bhiatus\b/i, 'Hiatus'],
  [/\b(cancell?ed|discontinued|dropped)\b/i, 'Canceled'],
];

/**
 * O status do NU é texto livre ("Completed 127 Ch", "121 Chapters (Ongoing)").
 * A primeira palavra de status reconhecida vira o status da obra e o que sobra
 * (contagem de capítulos, volumes, histórias paralelas) vira o detalhe.
 */
export function interpretarStatusNu(linhas: string[]): { status: StatusPublicacao | null; detalhe: string | null } {
  for (let i = 0; i < linhas.length; i++) {
    const achados = PALAVRAS_STATUS.map(([regex, status]) => ({ status, m: regex.exec(linhas[i]) }))
      .filter((a) => a.m !== null)
      .sort((a, b) => a.m!.index - b.m!.index);
    if (achados.length === 0) continue;
    const { status, m } = achados[0];
    const resto = [...linhas];
    resto[i] = (linhas[i].slice(0, m!.index) + linhas[i].slice(m!.index + m![0].length))
      .replace(/\(\s*\)/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,:;-]+|[\s,:;-]+$/g, '');
    return { status, detalhe: resto.filter(Boolean).join(', ') || null };
  }
  return { status: null, detalhe: linhas.join(', ') || null };
}

export interface NomesSeparados {
  usados: string[];
  /** Nomes em outra escrita que não deu para ligar a ninguém. */
  outros: string[];
  /** `usados` com o único par que sobrou já junto: provável, mas só ela pode confirmar. */
  sugestao: string[] | null;
}

/**
 * O NU lista a mesma pessoa em duas escritas ("Monstera" e "몬스테라"), sem dizer
 * quem é quem. Quando o som confirma, o nome vira "Monstera (몬스테라)"; senão, o
 * latino é o usado e o outro só aparece como dica.
 */
export function separarNomes(nomes: string[]): NomesSeparados {
  const latinos = nomes.filter(ehRomano);
  const originais = nomes.filter((n) => !ehRomano(n));
  if (latinos.length === 0) return { usados: nomes, outros: [], sugestao: null };

  const pares = new Map<string, string>();
  for (const latino of latinos) {
    const candidatos = originais.filter((o) => mesmoNomeCoreano(latino, o));
    // Só junta quando a ligação é única nos dois sentidos.
    if (candidatos.length === 1 && latinos.filter((l) => mesmoNomeCoreano(l, candidatos[0])).length === 1) {
      pares.set(latino, candidatos[0]);
    }
  }
  const juntar = (mapa: Map<string, string>) => latinos.map((l) => (mapa.has(l) ? `${l} (${mapa.get(l)})` : l));

  const juntos = new Set(pares.values());
  const outros = originais.filter((o) => !juntos.has(o));
  const semPar = latinos.filter((l) => !pares.has(l));
  const sugestao = outros.length === 1 && semPar.length === 1 ? juntar(new Map([...pares, [semPar[0], outros[0]]])) : null;
  return { usados: juntar(pares), outros, sugestao };
}

/** Chave de comparação que também distingue títulos em escrita não latina. */
function chaveTitulo(titulo: string): string {
  return (ehRomano(titulo) && normalizarTitulo(titulo)) || titulo.trim().toLowerCase();
}

export interface OpcaoTitulo {
  titulo: string;
  /** Já está cadastrado na obra (título ou alternativo). */
  daObra: boolean;
  /** Entra marcado: tudo que a obra já tem, mais os novos em escrita latina. */
  marcado: boolean;
}

/** Junta os títulos da obra (se houver) com os que vieram de fora, sem repetir, os da obra primeiro. */
export function juntarTitulos(novos: string[], obra: Pick<Obra, 'titulo' | 'titulos_alternativos'> | null): OpcaoTitulo[] {
  const vistos = new Set<string>();
  const opcoes: OpcaoTitulo[] = [];
  const incluir = (titulos: string[], daObra: boolean) => {
    for (const bruto of titulos) {
      const titulo = bruto.trim();
      const chave = chaveTitulo(titulo);
      if (!titulo || vistos.has(chave)) continue;
      vistos.add(chave);
      opcoes.push({ titulo, daObra, marcado: daObra || ehRomano(titulo) });
    }
  };
  if (obra) incluir([obra.titulo, ...(obra.titulos_alternativos ?? [])], true);
  incluir(novos, false);
  return opcoes;
}

export interface DestinoNu {
  /** Novel já cadastrada que corresponde à página. */
  novel: Obra | null;
  motivo: 'link' | 'titulo' | null;
  /** Mangá/manhwa/manhua da mesma história ainda sem novel vinculada. */
  adaptacao: Obra | null;
}

/**
 * Procura a obra da página: primeiro pelo link do NU, depois pelos títulos.
 * Só uma novel é candidata a ser atualizada: a adaptação costuma ter o mesmo
 * título (e o link espelhado), mas ano, sinopse e autor são de outra obra.
 */
export function encontrarDestinoNu(obras: Obra[], nu: NovelUpdatesObra): DestinoNu {
  const slug = slugSerieNu(nu.url);
  const chaves = new Set([nu.titulo, ...nu.associados].map(chaveTitulo));
  const porLink = obras.filter((o) => slugSerieNu(o.novelupdates_url) === slug);
  const porTitulo = obras.filter((o) => [o.titulo, ...(o.titulos_alternativos ?? [])].some((t) => chaves.has(chaveTitulo(t))));

  const ehAdaptacao = (o: Obra) => familiaDeTipo(o.tipo) === 'manga';
  const novelPorLink = porLink.find((o) => !ehAdaptacao(o));
  const novel = novelPorLink ?? porTitulo.find((o) => !ehAdaptacao(o)) ?? null;
  return {
    novel,
    motivo: novelPorLink ? 'link' : novel ? 'titulo' : null,
    adaptacao: novel ? null : ([...porLink, ...porTitulo].find((o) => ehAdaptacao(o) && !o.obra_vinculada_id) ?? null),
  };
}
