import type { OpcaoTitulo } from '../lib/novelUpdatesImport';
import type { EscolhaDeTitulos } from '../lib/novel/escolhaTitulos';

interface Props {
  opcoes: OpcaoTitulo[];
  escolha: EscolhaDeTitulos;
  aoMudar: (escolha: EscolhaDeTitulos) => void;
  /** Assinala os títulos que a obra ainda não tem. */
  mostrarNovos?: boolean;
}

/** Um título principal (rádio) e quais dos outros ficam como Associated Names (caixas). */
export function EscolhaTitulos({ opcoes, escolha, aoMudar, mostrarNovos = false }: Props) {
  const { principal, marcados } = escolha;

  function alternar(titulo: string) {
    const novo = new Set(marcados);
    if (!novo.delete(titulo)) novo.add(titulo);
    aoMudar({ principal, marcados: novo });
  }

  return (
    <ul className="importar-titulos">
      {opcoes.map(({ titulo, daObra }) => (
        <li key={titulo}>
          <input
            type="radio"
            name="titulo-principal"
            aria-label={`Use "${titulo}" as the main title`}
            title="Main title"
            checked={principal === titulo}
            // O título que deixa de ser o principal continua como associado.
            onChange={() => aoMudar({ principal: titulo, marcados: new Set(marcados).add(principal) })}
          />
          <label className="importar-linha">
            <input
              type="checkbox"
              checked={principal === titulo || marcados.has(titulo)}
              disabled={principal === titulo}
              onChange={() => alternar(titulo)}
            />
            <span className="importar-titulo-texto">
              {titulo}
              {principal === titulo && <strong> (main)</strong>}
              {mostrarNovos && !daObra && <span className="importar-ja-existe"> new</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
