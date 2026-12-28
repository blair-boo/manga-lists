import { normalizarTitulo } from './duplicatas';

/** Separa valores importados em "já conhecidos" (casam com um valor existente em
 * `listas`, devolvendo a grafia canônica) e "novos" (sem correspondência). */
export function classificarValoresLista(valores: string[], conhecidos: string[]): { conhecidos: string[]; novos: string[] } {
  const porNormalizado = new Map(conhecidos.map((c) => [normalizarTitulo(c), c]));
  const resultado = { conhecidos: [] as string[], novos: [] as string[] };
  const vistos = new Set<string>();
  for (const valor of valores) {
    const norm = normalizarTitulo(valor);
    if (!norm || vistos.has(norm)) continue;
    vistos.add(norm);
    const match = porNormalizado.get(norm);
    if (match) resultado.conhecidos.push(match);
    else resultado.novos.push(valor);
  }
  return resultado;
}
