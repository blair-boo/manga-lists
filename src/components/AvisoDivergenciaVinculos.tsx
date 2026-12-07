import { useEffect, useMemo, useState } from 'react';
import { resolverDivergencia } from '../db/repo';
import { useDivergenciasVinculos } from '../hooks/useDivergenciasVinculos';
import { mensagemDeErro } from '../lib/erros';
import type { Escolhas } from '../lib/conflitosVinculo';
import { ConflitosVinculoModal } from './ConflitosVinculoModal';
import { useToast } from './Toast';

interface Props {
  /** Na tela de uma obra: só o par dela. Sem isso, todos os pares (página inicial). */
  obraId?: string;
}

/**
 * Aviso no topo quando obras vinculadas têm dados diferentes nos campos
 * espelhados (por escrita fora do app, como o scraper, ou vínculo antigo). O
 * clique abre o fluxo par a par para unir ou escolher o valor de cada campo.
 */
export function AvisoDivergenciaVinculos({ obraId }: Props) {
  const todos = useDivergenciasVinculos();
  const { mostrarToast } = useToast();
  const [aberto, setAberto] = useState(false);
  const [indice, setIndice] = useState(0);

  const pares = useMemo(
    () => (todos ?? []).filter((p) => !obraId || p.a.id === obraId || p.b.id === obraId),
    [todos, obraId]
  );

  // Ao resolver um par, a lista encolhe: fecha quando acaba e mantém o índice válido.
  useEffect(() => {
    if (pares.length === 0) setAberto(false);
    else if (indice >= pares.length) setIndice(0);
  }, [pares.length, indice]);

  if (pares.length === 0) return null;
  const par = pares[Math.min(indice, pares.length - 1)];

  async function aplicar(escolhas: Escolhas) {
    try {
      await resolverDivergencia(par.a.id, par.b.id, escolhas);
      mostrarToast('Linked works synced ✓');
    } catch (err) {
      mostrarToast(mensagemDeErro(err), 'erro');
    }
  }

  return (
    <>
      <button
        type="button"
        className="aviso-vinculos"
        onClick={() => {
          setIndice(0);
          setAberto(true);
        }}
      >
        {obraId
          ? 'This work and its linked work have differing data. Tap to review.'
          : `${pares.length} linked ${pares.length === 1 ? 'work has' : 'works have'} differing data. Tap to review.`}
      </button>
      <ConflitosVinculoModal
        aberto={aberto}
        a={par.a}
        b={par.b}
        analise={par.analise}
        rotuloAplicar="Apply"
        posicao={{ atual: Math.min(indice, pares.length - 1) + 1, total: pares.length }}
        onAplicar={aplicar}
        onPular={pares.length > 1 ? () => setIndice((i) => (i + 1) % pares.length) : undefined}
        onFechar={() => setAberto(false)}
      />
    </>
  );
}
