import { useCallback, useEffect, useMemo, useState } from 'react';
import { mensagemErroAcao } from '../lib/erros';
import { listarGruposScan, normalizarDominioScan, salvarGrupoScan, type GrupoScan } from '../lib/scraperConfig';
import { dominioDeUrl } from '../lib/site';
import { useToast } from './Toast';

/** Scan sem site primeiro (é o que precisa de ação), depois por número de obras. */
function ordenar(grupos: GrupoScan[]): GrupoScan[] {
  const peso = (g: GrupoScan) => (g.ignorar ? 2 : g.dominio ? 1 : 0);
  return [...grupos].sort((a, b) => peso(a) - peso(b) || b.obras - a.obras || a.nome.localeCompare(b.nome));
}

function LinhaGrupo({
  grupo,
  idLista,
  aoSalvar,
}: {
  grupo: GrupoScan;
  idLista: string;
  aoSalvar: () => void;
}) {
  const { mostrarToast } = useToast();
  const [texto, setTexto] = useState(grupo.dominio ?? '');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => setTexto(grupo.dominio ?? ''), [grupo.dominio]);

  async function salvar(alteracao: { dominio?: string | null; ignorar?: boolean }) {
    setSalvando(true);
    try {
      await salvarGrupoScan(grupo.id, alteracao);
      aoSalvar();
    } catch (err) {
      mostrarToast(mensagemErroAcao(err), 'erro');
    } finally {
      setSalvando(false);
    }
  }

  function salvarDominio() {
    const dominio = normalizarDominioScan(texto);
    if (texto.trim() && !dominio) {
      mostrarToast('Type a domain, like templetoons.com', 'erro');
      return;
    }
    void salvar({ dominio });
  }

  const alterado = (normalizarDominioScan(texto) ?? '') !== (grupo.dominio ?? '');

  return (
    <li className="fonte-item grupo-scan-item">
      <span className="grupo-scan-nome">{grupo.nome}</span>
      <span className="scraper-data">
        {grupo.obras} {grupo.obras === 1 ? 'work' : 'works'}
        {grupo.dominio && grupo.dominio_automatico ? ' · site guessed from the name' : ''}
      </span>
      <div className="fonte-acoes">
        <input
          type="text"
          className="grupo-scan-dominio"
          list={idLista}
          placeholder="site domain"
          aria-label={`Site of ${grupo.nome}`}
          value={texto}
          disabled={salvando || grupo.ignorar}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && alterado) salvarDominio();
          }}
        />
        {alterado && (
          <button type="button" onClick={salvarDominio} disabled={salvando}>
            Save
          </button>
        )}
        <label className="grupo-scan-ignorar">
          <input
            type="checkbox"
            checked={grupo.ignorar}
            disabled={salvando}
            onChange={(e) => void salvar({ ignorar: e.target.checked })}
          />{' '}
          Ignore
        </label>
      </div>
    </li>
  );
}

/**
 * Settings > Sources: scans que o comix lista nas obras (grupos_scan) e o site
 * de cada uma. O modo comix do "Find new sources" só busca nas scans com site.
 */
export function GruposScanComix({ sitesSuportados }: { sitesSuportados: string[] }) {
  const [aberta, setAberta] = useState(false);
  const [grupos, setGrupos] = useState<GrupoScan[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const idLista = 'grupos-scan-dominios';

  const recarregar = useCallback(() => {
    listarGruposScan()
      .then((g) => {
        setGrupos(ordenar(g));
        setErro(null);
      })
      .catch((err) => setErro(mensagemErroAcao(err)));
  }, []);

  useEffect(() => {
    if (aberta) recarregar();
  }, [aberta, recarregar]);

  // Sugestões do campo: os domínios aprovados (nome do site quando já é um domínio).
  const sugestoes = useMemo(
    () => [...new Set(sitesSuportados.filter((n) => n.includes('.')).map((n) => dominioDeUrl(`https://${n}`)))],
    [sitesSuportados]
  );
  const semSite = grupos.filter((g) => !g.dominio && !g.ignorar).length;

  return (
    <div className="fila-aprovacoes">
      <button
        type="button"
        className="fila-aprovacoes-toggle"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
      >
        Comix scan groups{aberta && grupos.length > 0 ? ` (${semSite} without a site)` : ''}
      </button>
      {aberta && (
        <div className="fila-aprovacoes-corpo">
          <p className="atualizacao-subtitulo-nota">
            Groups that comix lists for your works. Give each one its own site so the comix search can add the direct
            link, or ignore it. Groups appear here after the first comix search.
          </p>
          {erro && <p className="execucao-status execucao-erro">{erro}</p>}
          <datalist id={idLista}>
            {sugestoes.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
          {grupos.length === 0 ? (
            <p className="fontes-vazio">No groups yet.</p>
          ) : (
            <ul className="fontes-lista">
              {grupos.map((g) => (
                <LinhaGrupo key={g.id} grupo={g} idLista={idLista} aoSalvar={recarregar} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
