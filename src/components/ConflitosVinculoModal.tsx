import { useEffect, useState } from 'react';
import { ModalBase } from './ModalBase';
import {
  ROTULOS_CAMPOS,
  escolhaPadrao,
  textoDoValor,
  type AnaliseVinculo,
  type Escolhas,
  type EscolhaConflito,
} from '../lib/conflitosVinculo';
import type { Obra } from '../types';

interface Props {
  aberto: boolean;
  a: Obra;
  b: Obra;
  analise: AnaliseVinculo;
  /** Texto do botão que confirma ("Link works", "Apply"). */
  rotuloAplicar: string;
  /** Posição no fluxo par a par do aviso do topo. */
  posicao?: { atual: number; total: number };
  onAplicar: (escolhas: Escolhas) => void | Promise<void>;
  onPular?: () => void;
  onFechar: () => void;
}

function rotuloObra(obra: Obra, outra: Obra): string {
  const tipo = obra.tipo ?? 'Work';
  return obra.tipo === outra.tipo ? `${tipo} "${obra.titulo}"` : tipo;
}

/**
 * Resolução de divergências entre duas obras vinculadas: lista o que será
 * preenchido sozinho (campos vazios de um lado) e, para cada conflito, deixa
 * escolher entre unir os valores ou manter o de uma das obras, mostrando de qual
 * obra veio cada um.
 */
export function ConflitosVinculoModal({
  aberto,
  a,
  b,
  analise,
  rotuloAplicar,
  posicao,
  onAplicar,
  onPular,
  onFechar,
}: Props) {
  const [escolhas, setEscolhas] = useState<Escolhas>({});
  const [salvando, setSalvando] = useState(false);

  // Reinicia as escolhas quando o par muda (fluxo par a par).
  useEffect(() => {
    const inicial: Escolhas = {};
    for (const c of analise.conflitos) inicial[c.campo] = escolhaPadrao(c);
    setEscolhas(inicial);
  }, [a.id, b.id, analise]);

  const rotuloA = rotuloObra(a, b);
  const rotuloB = rotuloObra(b, a);

  function escolher(campo: keyof typeof ROTULOS_CAMPOS, valor: EscolhaConflito) {
    setEscolhas((atual) => ({ ...atual, [campo]: valor }));
  }

  async function aplicar() {
    setSalvando(true);
    try {
      await onAplicar(escolhas);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <ModalBase aberto={aberto} rotulo="Resolve differences between linked works" onFechar={onFechar} classe="modal-edicao">
      <h3 className="modal-titulo">
        Linked works differ{posicao && posicao.total > 1 ? ` (${posicao.atual} of ${posicao.total})` : ''}
      </h3>
      <p className="vinculo-conflito-obras">
        <span>
          {rotuloA}: {a.titulo}
        </span>
        <span>
          {rotuloB}: {b.titulo}
        </span>
      </p>

      {analise.preenchimentos.length > 0 && (
        <section className="vinculo-conflito-secao">
          <h4>Will be filled automatically</h4>
          <ul className="vinculo-conflito-lista">
            {analise.preenchimentos.map((p) => (
              <li key={p.campo}>
                <strong>{ROTULOS_CAMPOS[p.campo]}</strong> in {p.destino === 'a' ? rotuloA : rotuloB}:{' '}
                <span>{textoDoValor(p.valor)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {analise.conflitos.length > 0 && (
        <section className="vinculo-conflito-secao">
          <h4>Different values, choose what to keep</h4>
          {analise.conflitos.map((c) => (
            <fieldset key={c.campo} className="vinculo-conflito-campo">
              <legend>{ROTULOS_CAMPOS[c.campo]}</legend>
              <label>
                <input
                  type="radio"
                  name={`conflito-${c.campo}`}
                  checked={escolhas[c.campo] === 'a'}
                  onChange={() => escolher(c.campo, 'a')}
                />
                <span>
                  Keep from {rotuloA}: <em>{textoDoValor(c.valorA)}</em>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name={`conflito-${c.campo}`}
                  checked={escolhas[c.campo] === 'b'}
                  onChange={() => escolher(c.campo, 'b')}
                />
                <span>
                  Keep from {rotuloB}: <em>{textoDoValor(c.valorB)}</em>
                </span>
              </label>
              {c.podeCombinar && (
                <label>
                  <input
                    type="radio"
                    name={`conflito-${c.campo}`}
                    checked={escolhas[c.campo] === 'combinar'}
                    onChange={() => escolher(c.campo, 'combinar')}
                  />
                  <span>Merge both (add each value to the other work)</span>
                </label>
              )}
              {c.permiteManterCada && (
                <label>
                  <input
                    type="radio"
                    name={`conflito-${c.campo}`}
                    checked={escolhas[c.campo] === 'cada'}
                    onChange={() => escolher(c.campo, 'cada')}
                  />
                  <span>Keep each as is</span>
                </label>
              )}
            </fieldset>
          ))}
        </section>
      )}

      <div className="modal-acoes">
        <button type="button" onClick={aplicar} disabled={salvando}>
          {rotuloAplicar}
        </button>
        {onPular && (
          <button type="button" className="botao-secundario" onClick={onPular} disabled={salvando}>
            Skip
          </button>
        )}
        <button type="button" className="botao-secundario" onClick={onFechar} disabled={salvando}>
          Cancel
        </button>
      </div>
    </ModalBase>
  );
}
