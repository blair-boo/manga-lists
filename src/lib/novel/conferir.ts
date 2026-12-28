import type { CapituloNovel } from './lerTxt';

/**
 * Conferência dos capítulos antes de gerar o EPUB. Só aponta: nada é corrigido
 * nem removido aqui, e texto embaralhado pelo site não é decifrado.
 */

export type TipoProblema =
  | 'vazio'
  | 'curto'
  | 'faltando'
  | 'falhou'
  | 'repetido'
  | 'fora-de-ordem'
  | 'ilegivel'
  | 'trecho-ilegivel';

export interface Problema {
  tipo: TipoProblema;
  /** Índices em `capitulos`. Em 'faltando' e 'falhou', o capítulo logo antes do buraco. */
  capitulos: number[];
  /** Números que faltam ('faltando') ou posições sem capítulo no arquivo ('falhou'). */
  numeros?: number[];
}

/** Palavras muito frequentes (inglês, português e espanhol): somem em texto embaralhado. */
const PALAVRAS_COMUNS = new Set(
  (
    'the of and to a in is was he she it that his her you i for on with as at be had not but they him my me this have from ' +
    'were so what your we are if there no all would could been by who them an out up when said do did into then than ' +
    'o os as um uma de da do das dos e que não em no na nos nas se por com para ele ela eu você mais mas foi era seu sua ao à ' +
    'el la los las un una y en su sus le lo al con es del por está era pero más como yo tú'
  ).split(' ')
);

const MIN_PALAVRAS = 80;
const PROPORCAO_MINIMA_COMUNS = 0.12;
const MIN_PALAVRAS_PARAGRAFO = 15;

function palavrasDe(texto: string): string[] {
  return texto.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
}

function proporcaoComuns(palavras: string[]): number {
  return palavras.filter((p) => PALAVRAS_COMUNS.has(p)).length / palavras.length;
}

/**
 * Texto embaralhado como proteção contra cópia: caracteres inválidos ou de uso
 * privado (fonte trocada), ou letras latinas que não formam palavras. Só o
 * segundo teste depende do idioma, e ele não vale pra escrita não latina.
 */
export function pareceIlegivel(texto: string, minPalavras = MIN_PALAVRAS, proporcaoMinima = PROPORCAO_MINIMA_COMUNS): boolean {
  const visiveis = texto.replace(/\s/g, '');
  if (!visiveis) return false;
  const invalidos = visiveis.match(/[\uFFFD\p{Co}\p{Cn}]/gu)?.length ?? 0;
  if (invalidos / visiveis.length > 0.02) return true;

  const letras = visiveis.match(/\p{L}/gu)?.length ?? 0;
  const latinas = visiveis.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (letras === 0 || latinas / letras < 0.5) return false;
  const palavras = palavrasDe(texto);
  return palavras.length >= minPalavras && proporcaoComuns(palavras) < proporcaoMinima;
}

/** Texto do título antes do número: separa contagens próprias ("Side Story Chapter 1"). */
function serieDoTitulo(cap: CapituloNovel): string {
  const antes = cap.titulo.toLowerCase().split(/\d/)[0];
  const volume = cap.titulo.toLowerCase().match(/\b(?:vol(?:ume)?|season|s|part|book)\.?\s*\d+(?=.*\bch)/)?.[0] ?? '';
  return `${volume}|${antes.replace(/[^\p{L}]+/gu, ' ').trim()}`;
}

/** "Chapter 12 (2)", "Chapter 12 Part 2": o mesmo capítulo dividido, não repetido. */
function ehParte(titulo: string): boolean {
  return /\(\s*\d+\s*\)|\bpart\s*\d+|\bparte\s*\d+/i.test(titulo);
}

function mediana(valores: number[]): number {
  const ordenados = [...valores].sort((a, b) => a - b);
  return ordenados[Math.floor(ordenados.length / 2)] ?? 0;
}

function normalizar(texto: string): string {
  return texto.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Buracos entre números inteiros consecutivos de uma sequência crescente. */
function buracos(itens: { indice: number; numero: number }[]): Problema['numeros'][] {
  const existentes = new Set(itens.map((i) => Math.floor(i.numero)));
  const ordenados = [...existentes].sort((a, b) => a - b);
  return ordenados.slice(1).flatMap((n, k) => {
    const faltam = Array.from({ length: n - ordenados[k] - 1 }, (_, j) => ordenados[k] + 1 + j);
    return faltam.length > 0 ? [faltam] : [];
  });
}

export function conferirCapitulos(capitulos: CapituloNovel[]): Problema[] {
  const problemas: Problema[] = [];
  const textos = capitulos.map((c) => c.paragrafos.join('\n'));
  const tamanhoComum = mediana(textos.map((t) => t.length).filter((t) => t > 0));

  // --- Um capítulo por vez --------------------------------------------------------
  capitulos.forEach((cap, i) => {
    const texto = textos[i];
    if (!texto) {
      problemas.push({ tipo: 'vazio', capitulos: [i] });
    } else if (pareceIlegivel(texto)) {
      problemas.push({ tipo: 'ilegivel', capitulos: [i] });
    } else {
      // Um parágrafo sozinho varia mais que o capítulo: só conta quando não tem
      // nenhuma palavra comum.
      if (cap.paragrafos.some((p) => pareceIlegivel(p, MIN_PALAVRAS_PARAGRAFO, Number.MIN_VALUE))) {
        problemas.push({ tipo: 'trecho-ilegivel', capitulos: [i] });
      }
      if (texto.length < tamanhoComum * 0.15) problemas.push({ tipo: 'curto', capitulos: [i] });
    }
  });

  // --- Repetidos: mesmo texto, mesmo título ou mesmo número -------------------------
  const vistos = new Map<string, number>();
  capitulos.forEach((cap, i) => {
    const chaves = [`t:${normalizar(cap.titulo)}`];
    if (textos[i]) chaves.push(`x:${normalizar(textos[i])}`);
    if (cap.numero !== null && !ehParte(cap.titulo)) chaves.push(`n:${serieDoTitulo(cap)}:${cap.numero}`);
    const anterior = chaves.map((c) => vistos.get(c)).find((v) => v !== undefined);
    if (anterior !== undefined) problemas.push({ tipo: 'repetido', capitulos: [anterior, i] });
    for (const c of chaves) if (!vistos.has(c)) vistos.set(c, i);
  });

  // --- Numeração, por série ----------------------------------------------------------
  const series = new Map<string, { indice: number; numero: number }[]>();
  capitulos.forEach((cap, indice) => {
    if (cap.numero === null) return;
    const chave = serieDoTitulo(cap);
    series.set(chave, [...(series.get(chave) ?? []), { indice, numero: cap.numero }]);
  });
  const maiorSerie = [...series.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const primeiroNumero = Math.floor(Math.min(...maiorSerie.map((i) => i.numero)));
  if (maiorSerie.length > 1 && primeiroNumero > 1) {
    // O arquivo começa no meio da novel.
    problemas.push({ tipo: 'faltando', capitulos: [], numeros: Array.from({ length: primeiroNumero - 1 }, (_, k) => k + 1) });
  }
  for (const itens of series.values()) {
    for (const numeros of buracos(itens)) {
      const antes = itens.findLast((i) => Math.floor(i.numero) === numeros![0] - 1);
      problemas.push({ tipo: 'faltando', capitulos: antes ? [antes.indice] : [], numeros });
    }
    itens.forEach((item, k) => {
      if (k > 0 && item.numero < itens[k - 1].numero) problemas.push({ tipo: 'fora-de-ordem', capitulos: [item.indice] });
    });
  }

  // --- Posições puladas no download ("CAPITULO N") -------------------------------------
  const posicoes = capitulos.flatMap((c, indice) => (c.posicao === null ? [] : [{ indice, numero: c.posicao }]));
  for (const numeros of buracos(posicoes)) {
    const antes = posicoes.findLast((p) => p.numero === numeros![0] - 1);
    // O mesmo buraco já foi apontado pela numeração dos títulos.
    if (problemas.some((p) => p.tipo === 'faltando' && p.capitulos[0] === antes?.indice && p.numeros?.join() === numeros!.join())) continue;
    problemas.push({ tipo: 'falhou', capitulos: antes ? [antes.indice] : [], numeros });
  }

  return problemas;
}
