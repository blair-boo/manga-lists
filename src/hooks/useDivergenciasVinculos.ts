import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/localDb';
import { analisarPar, temDivergenciaParaAviso, type AnaliseVinculo } from '../lib/conflitosVinculo';
import type { Obra } from '../types';

export interface ParDivergente {
  a: Obra;
  b: Obra;
  analise: AnaliseVinculo;
}

/**
 * Pares de obras vinculadas cujos campos espelhados divergem (preenchimento
 * pendente ou conflito). Acontece quando algo escreve fora do app (scraper,
 * import) ou em vínculos antigos, que nunca copiaram nada. Cada par aparece uma
 * vez, mesmo que o vínculo exista nos dois sentidos.
 */
export function useDivergenciasVinculos(): ParDivergente[] | undefined {
  return useLiveQuery(async () => {
    const obras = await db.obras.toArray();
    const porId = new Map(obras.map((o) => [o.id, o]));
    const vistos = new Set<string>();
    const pares: ParDivergente[] = [];
    for (const a of obras) {
      if (!a.obra_vinculada_id) continue;
      const b = porId.get(a.obra_vinculada_id);
      if (!b) continue;
      const chave = [a.id, b.id].sort().join('|');
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      const analise = analisarPar(a, b);
      if (temDivergenciaParaAviso(analise)) pares.push({ a, b, analise });
    }
    return pares;
  }, []);
}
