import type { Problema } from './conferir';
import type { CapituloNovel } from './lerTxt';

/** "3, 4, 5 e 9" como "3-5, 9". Os números chegam em ordem crescente. */
export function resumirNumeros(numeros: number[]): string {
  const faixas: [number, number][] = [];
  for (const n of numeros) {
    const ultima = faixas.at(-1);
    if (ultima && n === ultima[1] + 1) ultima[1] = n;
    else faixas.push([n, n]);
  }
  return faixas.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
}

/** Texto de interface (inglês) de um problema da conferência. */
export function descreverProblema(problema: Problema, capitulos: Pick<CapituloNovel, 'titulo' | 'linha'>[]): string {
  const nome = (i: number) => `"${capitulos[i].titulo}" (line ${capitulos[i].linha})`;
  const [primeiro, segundo] = problema.capitulos;
  const depois = primeiro === undefined ? '' : `, after ${nome(primeiro)}`;
  const numeros = resumirNumeros(problema.numeros ?? []);
  switch (problema.tipo) {
    case 'vazio':
      return `${nome(primeiro)} has no text.`;
    case 'curto':
      return `${nome(primeiro)} is much shorter than the others.`;
    case 'faltando':
      return `Missing from the numbering: ${numeros}${depois}.`;
    case 'falhou':
      return `Skipped in the download: position ${numeros}${depois}.`;
    case 'repetido':
      return `${nome(segundo)} looks like a repeat of ${nome(primeiro)}.`;
    case 'fora-de-ordem':
      return `${nome(primeiro)} is out of order.`;
    case 'ilegivel':
      return `${nome(primeiro)} is unreadable. The site may have scrambled the text.`;
    case 'trecho-ilegivel':
      return `${nome(primeiro)} has an unreadable passage, or one in another language.`;
  }
}
