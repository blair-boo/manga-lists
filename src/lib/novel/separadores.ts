import type { CapituloNovel } from './lerTxt';

/** Separador de cena usado em todas as novels. */
export const SEPARADOR_PADRAO = '✦ ✧ ✦';

export interface CandidatoSeparador {
  /** A linha como está no texto. */
  texto: string;
  vezes: number;
  /** Índices dos capítulos em que aparece. */
  capitulos: number[];
  /** Tem cara de separador e entra marcado. Pontuação solta entra desmarcada. */
  sugerido: boolean;
}

const TAMANHO_MAXIMO = 60;

/** Linha sem letra, número nem aspas: “…!” é fala, "***" pode ser separador. */
function ehCandidato(linha: string): boolean {
  return linha.length <= TAMANHO_MAXIMO && !/[\p{L}\p{N}"'“”‘’«»「」『』]/u.test(linha);
}

/** Linhas que podem ser separadores de cena, para a usuária conferir antes da troca. */
export function encontrarSeparadores(capitulos: CapituloNovel[]): CandidatoSeparador[] {
  const achados = new Map<string, CandidatoSeparador>();
  capitulos.forEach((cap, i) => {
    for (const p of cap.paragrafos) {
      if (!ehCandidato(p)) continue;
      const c = achados.get(p) ?? { texto: p, vezes: 0, capitulos: [], sugerido: !/^[\s.…!?,;:]+$/.test(p) };
      c.vezes++;
      if (c.capitulos.at(-1) !== i) c.capitulos.push(i);
      achados.set(p, c);
    }
  });
  return [...achados.values()].sort((a, b) => Number(b.sugerido) - Number(a.sugerido) || b.vezes - a.vezes);
}
