import type { OpcaoTitulo } from '../novelUpdatesImport';

export interface EscolhaDeTitulos {
  principal: string;
  marcados: ReadonlySet<string>;
}

export function escolhaInicial(opcoes: OpcaoTitulo[]): EscolhaDeTitulos {
  return {
    principal: opcoes[0]?.titulo ?? '',
    marcados: new Set(opcoes.filter((o) => o.marcado).map((o) => o.titulo)),
  };
}

/** Os títulos marcados, sem o principal, na ordem em que aparecem. */
export function titulosAssociados(opcoes: OpcaoTitulo[], { principal, marcados }: EscolhaDeTitulos): string[] {
  return opcoes.map((o) => o.titulo).filter((t) => t !== principal && marcados.has(t));
}
