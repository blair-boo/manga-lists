import { useCallback, useState } from 'react';
import { mensagemErroAcao } from '../lib/erros';
import { controlarScraper, pararScraperManualmente } from '../lib/scraperControl';
import { useScraperRun } from '../hooks/useScraperRun';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useNomesSitesAtivos } from '../hooks/useSitesAtivos';
import { StatusExecucaoScraper } from '../components/StatusExecucaoScraper';
import { AdicionarDominioManual } from '../components/AdicionarDominioManual';
import { AprovacaoDominios } from '../components/AprovacaoDominios';
import { DominiosSemAdaptador } from '../components/DominiosSemAdaptador';
import { FilaAprovacoes } from '../components/FilaAprovacoes';
import { AvisosBuscaFontes } from '../components/AvisosBuscaFontes';
import { ListaDominiosBloqueados } from '../components/ListaDominiosBloqueados';
import { GruposScanComix } from '../components/GruposScanComix';
import { FilaTipoDivergente } from '../components/FilaTipoDivergente';
import { ConfigMatchTitulo } from '../components/ConfigMatchTitulo';
import { IconeMatchSettings } from '../components/Icones';

function SecaoScraperApprovals({ sitesSuportados }: { sitesSuportados: string[] }) {
  return (
    <section className="atualizacao-secao">
      <h3>Scraper approvals</h3>
      <p className="atualizacao-subtitulo-nota">
        A source you add manually is saved right away, but its domain only gets scraped automatically once approved
        here. You can also add a known-safe domain directly, without adding a source first — this also reactivates a
        previously rejected domain.
      </p>
      <AdicionarDominioManual />
      <AprovacaoDominios />
      <DominiosSemAdaptador />
      <FilaAprovacoes titulo="Works" escopo="suportados" sitesSuportados={sitesSuportados} />
    </section>
  );
}

type ModoWeb = 'somente' | 'excluir' | '';

function SecaoSearchSources({ sitesSuportados }: { sitesSuportados: string[] }) {
  // Nenhuma caixa marcada = busca geral (as duas famílias; web em qualquer domínio).
  const [buscarMangas, setBuscarMangas] = useState(false);
  const [buscarNovels, setBuscarNovels] = useState(false);
  const [modoWeb, setModoWeb] = useState<ModoWeb>('');
  const [viaComix, setViaComix] = useState(false);
  const { run, rodando, travada, carregando, erro, recarregar, iniciando, naoIniciou, marcarDisparo } =
    useScraperRun('fontes');

  // Só inicia/para manualmente por este botão (o workflow no GitHub não tem
  // agendamento — dispara só via 'workflow_dispatch'). Se a última run ficou
  // travada (o processo morreu sem gravar o status final — ver useScraperRun),
  // ela nunca conta como "rodando" pra UI, e clicar Find de novo marca a run
  // velha como encerrada antes de disparar a nova.
  const { executar: handleAcao, executando: acionando, erro: erroAcao } = useAsyncAction(
    useCallback(async () => {
      try {
        if (rodando && run) {
          await pararScraperManualmente('fontes', run.id);
        } else {
          if (travada && run) await pararScraperManualmente('fontes', run.id).catch(() => {});
          const tipos = buscarMangas === buscarNovels ? '' : buscarMangas ? 'manga' : 'novel';
          await controlarScraper('fontes', 'start', {
            tipos,
            web_dominios: viaComix ? '' : modoWeb,
            origem: viaComix ? 'comix' : '',
          });
          marcarDisparo();
        }
        await recarregar();
      } catch (err) {
        throw new Error(mensagemErroAcao(err));
      }
    }, [rodando, travada, run, recarregar, marcarDisparo, buscarMangas, buscarNovels, modoWeb, viaComix])
  );

  return (
    <section className="atualizacao-secao">
      <h3>Search New Sources</h3>
      <p>
        Search for new sources for your whole library, on your supported sites and on the web. Matches go through the
        title-match settings and land in the approvals queue below.
      </p>

      <fieldset className="scraper-opcoes" disabled={rodando || iniciando || acionando}>
        <legend>Works to search (none selected = all)</legend>
        <label>
          <input type="checkbox" checked={buscarMangas} onChange={(e) => setBuscarMangas(e.target.checked)} /> Mangas
          (manga, manhwa, manhua)
        </label>
        <label>
          <input type="checkbox" checked={buscarNovels} onChange={(e) => setBuscarNovels(e.target.checked)} /> Novels
        </label>
      </fieldset>

      <fieldset className="scraper-opcoes" disabled={rodando || iniciando || acionando}>
        <legend>Where to search</legend>
        <label>
          <input type="checkbox" checked={viaComix} onChange={(e) => setViaComix(e.target.checked)} /> Only the sites
          comix lists for each work (reads the scan groups on each comix page and adds the direct link on each group's
          site)
        </label>
      </fieldset>

      <fieldset className="scraper-opcoes" disabled={rodando || iniciando || acionando || viaComix}>
        <legend>Web search domains (none selected = any domain)</legend>
        <label>
          <input
            type="checkbox"
            checked={modoWeb === 'somente'}
            onChange={(e) => setModoWeb(e.target.checked ? 'somente' : '')}
          />{' '}
          Only my approved domains without a library scraper
        </label>
        <label>
          <input
            type="checkbox"
            checked={modoWeb === 'excluir'}
            onChange={(e) => setModoWeb(e.target.checked ? 'excluir' : '')}
          />{' '}
          Skip those domains
        </label>
      </fieldset>

      <div className="scraper-controles">
        <button type="button" onClick={handleAcao} disabled={acionando || iniciando}>
          {acionando ? 'Please wait…' : iniciando ? 'Starting…' : rodando ? 'Stop search' : 'Find new sources'}
        </button>
      </div>
      {erroAcao && <p className="execucao-status execucao-erro">{erroAcao}</p>}
      <AvisosBuscaFontes run={run} travada={travada} />

      <StatusExecucaoScraper
        run={run}
        carregando={carregando}
        erro={erro}
        iniciando={iniciando}
        naoIniciou={naoIniciou}
        travada={travada}
      />

      <FilaAprovacoes titulo="New sources" escopo="novas" sitesSuportados={sitesSuportados} comBlacklist />
      <GruposScanComix sitesSuportados={sitesSuportados} />
      <ListaDominiosBloqueados />
    </section>
  );
}

/** Settings > Sources: aprovação de domínio/fonte (movido de Updates) + busca de novas fontes + config de match. */
export function SourcesPage() {
  const sitesSuportados = useNomesSitesAtivos();
  const [matchAberto, setMatchAberto] = useState(false);

  return (
    <div className="sources-pagina">
      <div className="sources-topo">
        <h1>Sources</h1>
        <p className="sources-subtitulo">Approve domains and sources, and search for new ones.</p>
      </div>

      <SecaoScraperApprovals sitesSuportados={sitesSuportados} />
      <SecaoSearchSources sitesSuportados={sitesSuportados} />

      <section className="atualizacao-secao">
        <h3>Source type mismatches</h3>
        <p>
          Sources whose detected type (manga/novel) no longer matches the work they're attached to — happens when a
          type gets corrected manually. Move each one to the corresponding work, create it if it doesn't exist yet,
          discard the source, or keep it as-is to decide later.
        </p>
        <FilaTipoDivergente />
      </section>

      <section className="atualizacao-secao">
        <button
          type="button"
          className="fila-aprovacoes-toggle"
          onClick={() => setMatchAberto((v) => !v)}
          aria-expanded={matchAberto}
        >
          <IconeMatchSettings /> Match settings
        </button>
        {matchAberto && (
          <div className="fila-aprovacoes-corpo">
            <ConfigMatchTitulo />
          </div>
        )}
      </section>
    </div>
  );
}
