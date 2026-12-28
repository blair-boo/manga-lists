import type { Obra } from '../types';

/**
 * Campos espelhados entre obras vinculadas (manga<->novel da mesma história).
 * novelupdates_url entra aqui (Handout 3, E6): o link do NU refere-se à história,
 * que é a mesma para as duas contrapartes. kindle_em NÃO entra, é independente por obra.
 * autor também entra, mas só preenche o lado vazio (ver CAMPOS_SO_PREENCHE_VAZIO).
 */
export const CAMPOS_ESPELHADOS = [
  'titulo',
  'titulos_alternativos',
  'generos',
  'tags',
  'autor',
  'novelupdates_url',
  // Links de catálogo referem-se à história, que é a mesma nas duas
  // contrapartes manga<->novel. Mesma justificativa do novelupdates_url.
  'anilist_url',
  'myanimelist_url',
  'mangaupdates_url',
  'mangadex_url',
  'mangabaka_url',
] as const;

export type CampoEspelhado = (typeof CAMPOS_ESPELHADOS)[number];

/**
 * Campos que o espelho contínuo só copia quando o destino está vazio. O autor
 * da novel (obra original) e o do manga (adaptação) costumam ser diferentes,
 * então editar um não pode sobrescrever o outro.
 */
export const CAMPOS_SO_PREENCHE_VAZIO: readonly CampoEspelhado[] = ['autor'];

const CAMPOS_LISTA: readonly CampoEspelhado[] = ['titulos_alternativos', 'generos', 'tags'];

export const ROTULOS_CAMPOS: Record<CampoEspelhado, string> = {
  titulo: 'Title',
  titulos_alternativos: 'Associated names',
  generos: 'Genres',
  tags: 'Tags',
  autor: 'Author',
  novelupdates_url: 'Novel Updates link',
  anilist_url: 'AniList link',
  myanimelist_url: 'MyAnimeList link',
  mangaupdates_url: 'MangaUpdates link',
  mangadex_url: 'MangaDex link',
  mangabaka_url: 'MangaBaka link',
};

type Valor = string | string[] | null | undefined;

export type EscolhaConflito = 'combinar' | 'a' | 'b' | 'cada';
export type Escolhas = Partial<Record<CampoEspelhado, EscolhaConflito>>;

export interface Preenchimento {
  campo: CampoEspelhado;
  /** Obra que recebe o valor (a que está vazia). */
  destino: 'a' | 'b';
  valor: Valor;
}

export interface Conflito {
  campo: CampoEspelhado;
  valorA: Valor;
  valorB: Valor;
  /** Texto de autor e listas podem ser unidos sem duplicar. */
  podeCombinar: boolean;
  /** Só o autor: manter um valor diferente em cada obra é legítimo. */
  permiteManterCada: boolean;
}

export interface AnaliseVinculo {
  preenchimentos: Preenchimento[];
  conflitos: Conflito[];
}

export function ehCampoLista(campo: CampoEspelhado): boolean {
  return CAMPOS_LISTA.includes(campo);
}

export function valorVazio(v: Valor): boolean {
  if (v == null) return true;
  if (Array.isArray(v)) return v.every((x) => x.trim() === '');
  return v.trim() === '';
}

function normalizar(s: string): string {
  return s.trim().toLowerCase();
}

function itensDe(campo: CampoEspelhado, v: Valor): string[] {
  if (v == null) return [];
  if (Array.isArray(v)) return v.map((x) => x.trim()).filter(Boolean);
  if (campo === 'autor') {
    return v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return v.trim() ? [v.trim()] : [];
}

/** Compara como conjunto, sem diferença de caixa nem de ordem. */
export function valoresIguais(campo: CampoEspelhado, a: Valor, b: Valor): boolean {
  if (ehCampoLista(campo) || campo === 'autor') {
    const ca = new Set(itensDe(campo, a).map(normalizar));
    const cb = new Set(itensDe(campo, b).map(normalizar));
    if (ca.size !== cb.size) return false;
    for (const x of ca) if (!cb.has(x)) return false;
    return true;
  }
  return normalizar(typeof a === 'string' ? a : '') === normalizar(typeof b === 'string' ? b : '');
}

export function podeCombinarCampo(campo: CampoEspelhado): boolean {
  return ehCampoLista(campo) || campo === 'autor';
}

/** União sem duplicar (ignora caixa), preservando a ordem de A e depois de B. */
export function combinarValores(campo: CampoEspelhado, a: Valor, b: Valor): string[] | string | null {
  const vistos = new Set<string>();
  const uniao: string[] = [];
  for (const item of [...itensDe(campo, a), ...itensDe(campo, b)]) {
    const chave = normalizar(item);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    uniao.push(item);
  }
  if (uniao.length === 0) return null;
  return campo === 'autor' ? uniao.join(', ') : uniao;
}

/** Texto curto para exibir um valor na interface. */
export function textoDoValor(v: Valor): string {
  if (valorVazio(v)) return 'Empty';
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** Compara as duas obras campo a campo: o que preenche sozinho e o que conflita. */
export function analisarPar(a: Obra, b: Obra): AnaliseVinculo {
  const preenchimentos: Preenchimento[] = [];
  const conflitos: Conflito[] = [];
  for (const campo of CAMPOS_ESPELHADOS) {
    const valorA = a[campo] as Valor;
    const valorB = b[campo] as Valor;
    const vazioA = valorVazio(valorA);
    const vazioB = valorVazio(valorB);
    if (vazioA && vazioB) continue;
    if (vazioA) {
      preenchimentos.push({ campo, destino: 'a', valor: valorB });
    } else if (vazioB) {
      preenchimentos.push({ campo, destino: 'b', valor: valorA });
    } else if (!valoresIguais(campo, valorA, valorB)) {
      conflitos.push({
        campo,
        valorA,
        valorB,
        podeCombinar: podeCombinarCampo(campo),
        permiteManterCada: CAMPOS_SO_PREENCHE_VAZIO.includes(campo),
      });
    }
  }
  return { preenchimentos, conflitos };
}

/**
 * Decide se o par entra no aviso do topo. Autor com os dois lados preenchidos e
 * diferentes não conta: divergir é legítimo (original vs adaptação) e só é
 * perguntado na hora de vincular, senão o aviso nunca sumiria.
 */
export function temDivergenciaParaAviso(analise: AnaliseVinculo): boolean {
  return analise.preenchimentos.length > 0 || analise.conflitos.some((c) => c.campo !== 'autor');
}

/** Escolha inicial de cada conflito: unir quando dá, senão manter o valor da obra A. */
export function escolhaPadrao(conflito: Conflito): EscolhaConflito {
  return conflito.podeCombinar ? 'combinar' : 'a';
}

export interface PatchesVinculo {
  patchA: Partial<Obra>;
  patchB: Partial<Obra>;
}

/**
 * Converte a análise e as escolhas nos patches de cada obra. Preenchimentos
 * sempre entram. Conflito sem escolha fica como está (nada é alterado).
 */
export function montarPatches(analise: AnaliseVinculo, escolhas: Escolhas = {}): PatchesVinculo {
  const patchA: Record<string, unknown> = {};
  const patchB: Record<string, unknown> = {};

  for (const p of analise.preenchimentos) {
    (p.destino === 'a' ? patchA : patchB)[p.campo] = p.valor;
  }

  for (const c of analise.conflitos) {
    const escolha = escolhas[c.campo];
    if (!escolha || escolha === 'cada') continue;
    if (escolha === 'a') patchB[c.campo] = c.valorA;
    else if (escolha === 'b') patchA[c.campo] = c.valorB;
    else if (c.podeCombinar) {
      const uniao = combinarValores(c.campo, c.valorA, c.valorB);
      patchA[c.campo] = uniao;
      patchB[c.campo] = uniao;
    }
  }

  return { patchA: patchA as Partial<Obra>, patchB: patchB as Partial<Obra> };
}
