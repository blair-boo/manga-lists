/**
 * Leitura dos TXTs de novel baixados pelos favoritos do Fetch-Novels. Aceita os
 * três formatos que existem, sem perguntar qual é:
 *  - antigo: linha de iguais, "CAPITULO N", título, linha de iguais, texto;
 *  - revisado à mão: igual, sem a linha "CAPITULO N";
 *  - novo: como o antigo, com mais linhas "Chave: valor" no topo e a marca
 *    [SEM TEXTO] nos capítulos que falharam.
 * O texto nunca é cortado: só saem as linhas de iguais e as "CAPITULO N".
 */

export interface CapituloNovel {
  titulo: string;
  /** Número do capítulo no título ("Chapter 12" = 12), ou null se só tiver nome. */
  numero: number | null;
  /** N de "CAPITULO N": posição na lista do site, não o número do capítulo. */
  posicao: number | null;
  /** Linha do título no arquivo (a partir de 1), pra achar o ponto no TXT. */
  linha: number;
  paragrafos: string[];
}

export interface NovelTxt {
  titulo: string | null;
  fonte: string | null;
  site: string | null;
  capitulos: CapituloNovel[];
  /** Texto solto antes do primeiro capítulo. Nunca é descartado em silêncio. */
  textoInicial: string[];
}

/** Sites dos favoritos do Fetch-Novels, com o nome usado como Publisher. */
export const SITES_NOVEL = [
  'Inkster',
  'Readhive',
  'SleepyTranslations',
  'CrushNovels',
  'DuskBlossoms',
  'Novellatte',
  'Lunarx',
];

const LINHA_IGUAIS = /^={10,}$/;
const LINHA_POSICAO = /^CAP[IÍ]TULO\s+(\d+)$/i;
const LINHA_CHAVE = /^([\p{L} ]{2,30}):\s*(.*)$/u;
export const MARCA_SEM_TEXTO = '[SEM TEXTO]';

/** Número no título: "Chapter 12", "Ch. 12.5", "Capítulo 12", "12. Nome" ou "12". */
export function numeroDoTitulo(titulo: string): number | null {
  const m =
    titulo.match(/(?:^|[^\p{L}])(?:chapter|chap|ch|cap[ií]tulo|cap|episode|ep)\b\.?\s*(\d+(?:\.\d+)?)/iu) ??
    titulo.match(/^(\d+(?:\.\d+)?)(?:\s*[.:)\-–—]|\s*$)/);
  return m ? Number(m[1]) : null;
}

function sitePorTexto(texto: string): string | null {
  const alvo = texto.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SITES_NOVEL.find((s) => alvo.includes(s.toLowerCase())) ?? null;
}

/** Nome do site de origem: linha "Site:", depois o endereço da fonte e, por fim, o nome do arquivo. */
export function descobrirSite(siteDeclarado: string | null, fonte: string | null, nomeArquivo: string): string | null {
  if (siteDeclarado) return sitePorTexto(siteDeclarado) ?? siteDeclarado;
  let host: string | null = null;
  try {
    host = fonte ? new URL(fonte).hostname.replace(/^www\./, '') : null;
  } catch {
    // Fonte que não é um endereço: segue para o nome do arquivo.
  }
  // Só o trecho depois do título, pra um título não ser confundido com um site.
  const doArquivo = nomeArquivo.replace(/\.txt$/i, '').match(/[-_]([^-]+)$/)?.[1] ?? '';
  const conhecido = (host && sitePorTexto(host)) || sitePorTexto(doArquivo);
  if (conhecido || !host) return conhecido || null;
  const nome = host.split('.')[0];
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

interface Cabecalho {
  titulo: string;
  posicao: number | null;
  linha: number;
  /** Índice da linha de iguais que fecha o cabeçalho. */
  fim: number;
}

/**
 * Cabeçalho de capítulo que começa na linha de iguais `inicio`: uma ou duas
 * linhas coladas entre duas linhas de iguais. Uma linha de iguais solta no meio
 * do texto não fecha esse desenho e continua sendo texto.
 */
function lerCabecalho(linhas: string[], inicio: number): Cabecalho | null {
  let posicao: number | null = null;
  let i = inicio + 1;
  const m = linhas[i]?.match(LINHA_POSICAO);
  if (m) {
    posicao = Number(m[1]);
    i++;
  }
  if (posicao !== null && LINHA_IGUAIS.test(linhas[i] ?? '')) {
    return { titulo: `Chapter ${posicao}`, posicao, linha: i, fim: i };
  }
  const titulo = linhas[i];
  if (!titulo || LINHA_IGUAIS.test(titulo) || !LINHA_IGUAIS.test(linhas[i + 1] ?? '')) return null;
  return { titulo, posicao, linha: i + 1, fim: i + 1 };
}

export function lerTxtNovel(texto: string, nomeArquivo = ''): NovelTxt {
  const linhas = texto
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim());

  // --- Topo do arquivo: tudo até a primeira linha de iguais ---------------------
  let i = linhas.findIndex((l) => LINHA_IGUAIS.test(l));
  if (i === -1) i = linhas.length;
  const topo = linhas.slice(0, i).filter(Boolean);
  const chaves = new Map<string, string>();
  // A primeira linha é sempre o título, mesmo com dois-pontos ("Graça: a volta").
  const titulo = topo.length > 0 && !/^(fonte|site):/i.test(topo[0]) ? topo[0] : null;
  const textoInicial: string[] = [];
  for (const linha of titulo === null ? topo : topo.slice(1)) {
    const m = linha.match(LINHA_CHAVE);
    if (m) chaves.set(m[1].trim().toLowerCase(), m[2].trim());
    else textoInicial.push(linha);
  }

  // --- Capítulos ------------------------------------------------------------------
  const capitulos: CapituloNovel[] = [];
  let destino = textoInicial;
  while (i < linhas.length) {
    const linha = linhas[i];
    if (LINHA_IGUAIS.test(linha)) {
      const cabecalho = lerCabecalho(linhas, i);
      if (cabecalho) {
        const { titulo: tituloCapitulo, posicao, linha: numeroLinha, fim } = cabecalho;
        destino = [];
        capitulos.push({
          titulo: tituloCapitulo,
          numero: numeroDoTitulo(tituloCapitulo),
          posicao,
          linha: numeroLinha,
          paragrafos: destino,
        });
        i = fim + 1;
        continue;
      }
    } else if (linha && linha !== MARCA_SEM_TEXTO) {
      destino.push(linha);
    }
    i++;
  }

  const fonte = chaves.get('fonte') || null;
  return { titulo, fonte, site: descobrirSite(chaves.get('site') || null, fonte, nomeArquivo), capitulos, textoInicial };
}
