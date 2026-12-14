import { useState } from 'react';
import type { SiteComRun, StatusAgregadoRun } from '../hooks/useSitesSuportados';
import type { ScraperRun, SiteSuportado } from '../types';
import {
  capacidadesDoAdaptador,
  explicacaoAtencao,
  fichaDoAdaptador,
  motivoAtencao,
  nomeDoAdaptador,
  precisaAtencao,
  ROTULO_SAUDE,
} from '../lib/adaptadores';
import { marcarDominioForaDoAr } from '../lib/dominiosForaDoAr';
import { definirGrupoDominio } from '../lib/scraperConfig';
import { mensagemDeErro } from '../lib/erros';
import { useDialogos } from './Dialogo';
import { IconeAtencao } from './Icones';
import { useToast } from './Toast';

const STATUS_LABEL: Record<ScraperRun['status'], string> = {
  rodando: 'In progress',
  concluido: 'Done',
  erro: 'Error',
  alerta: 'Warning',
  nao_suportado: 'Not supported',
  sem_adaptador: 'No adapter',
};

const STATUS_CLASSE: Record<ScraperRun['status'], string> = {
  rodando: 'site-status-rodando',
  concluido: 'site-status-ok',
  erro: 'site-status-erro',
  alerta: 'site-status-alerta',
  nao_suportado: 'site-status-nao-suportado',
  sem_adaptador: 'site-status-sem-adaptador',
};

const AGREGADO_LABEL: Record<StatusAgregadoRun, string> = {
  sem_runs: 'no run yet',
  rodando: 'In progress',
  erro: 'Error',
  alerta: 'Warning',
  concluido: 'Done',
};

const AGREGADO_CLASSE: Record<StatusAgregadoRun, string> = {
  sem_runs: 'site-status-nunca',
  rodando: 'site-status-rodando',
  erro: 'site-status-erro',
  alerta: 'site-status-alerta',
  concluido: 'site-status-ok',
};

/**
 * Status geral de um lote de runs por domínio ("Latest run" acima da tabela).
 * Só existe em quatro estados: no run yet / In progress / Error / Done —
 * "No adapter" e "Not supported" são detalhe por domínio, não status geral.
 */
export function StatusAgregadoScraper({
  status,
  carregando,
  erro,
}: {
  status: StatusAgregadoRun;
  carregando?: boolean;
  erro?: string | null;
}) {
  if (carregando) return <span className="site-status">Loading…</span>;
  if (erro) return <span className="site-status site-status-erro">Error: {erro}</span>;
  return <span className={`site-status ${AGREGADO_CLASSE[status]}`}>{AGREGADO_LABEL[status]}</span>;
}

/** Só o status de conclusão de uma run, compacto (colunas Works/Chapters e "Latest run"). */
export function StatusResumidoScraper({
  run,
  carregando,
  erro,
}: {
  run: ScraperRun | null;
  carregando?: boolean;
  erro?: string | null;
}) {
  if (carregando) return <span className="site-status">Loading…</span>;
  if (erro) return <span className="site-status site-status-erro">Error: {erro}</span>;
  if (!run) return <span className="site-status site-status-nunca">no run yet</span>;
  return <span className={`site-status ${STATUS_CLASSE[run.status]}`}>{STATUS_LABEL[run.status]}</span>;
}

function formatarDataHora(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
}

interface Props {
  sites: SiteComRun[];
  carregando: boolean;
  erro: string | null;
  /** Recarrega a lista depois de editar um domínio (grupo de espelhos). */
  recarregar?: () => void;
}

export function ListaSitesSuportados({ sites, carregando, erro, recarregar }: Props) {
  const [expandido, setExpandido] = useState<string | null>(null);
  const [aberta, setAberta] = useState(false);
  const comProblema = sites.filter(({ site }) => precisaAtencao(site)).length;

  return (
    <div className="dominios-sem-adaptador">
      <button
        type="button"
        className="fila-aprovacoes-toggle"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
      >
        {aberta ? '▾' : '▸'} Approved domains ({carregando ? '…' : sites.length})
        {!carregando && comProblema > 0 && <span className="site-status site-status-erro"> · {comProblema} need attention</span>}
      </button>

      {aberta && (
        <ListaSitesSuportadosCorpo
          sites={sites}
          carregando={carregando}
          erro={erro}
          recarregar={recarregar}
          expandido={expandido}
          setExpandido={setExpandido}
        />
      )}
    </div>
  );
}

function ListaSitesSuportadosCorpo({
  sites,
  carregando,
  erro,
  recarregar,
  expandido,
  setExpandido,
}: Props & { expandido: string | null; setExpandido: (v: string | null) => void }) {
  if (carregando) return <p className="execucao-status">Loading sites…</p>;
  if (erro) return <p className="execucao-status execucao-erro">Error loading sites: {erro}</p>;
  if (sites.length === 0) return <p className="execucao-status">No supported sites.</p>;

  return (
    <div className="sites-suportados">
      <div className="sites-suportados-cabecalho">
        <span className="site-nome-col">Site</span>
        <span className="site-status-col">Works</span>
        <span className="site-status-col">Chapters</span>
      </div>

      {sites.map(({ site, ultimaRunObras, ultimaRunCapitulos }) => {
        const aberto = expandido === site.id;
        return (
          <div key={site.id} className="site-linha">
            <button
              type="button"
              className="site-linha-topo"
              onClick={() => setExpandido(aberto ? null : site.id)}
              aria-expanded={aberto}
            >
              {precisaAtencao(site) && (
                <span className="site-atencao" title={motivoAtencao(site)} aria-label={motivoAtencao(site)}>
                  <IconeAtencao />
                </span>
              )}
              <span className="site-nome">
                {site.nome}
                <span className="site-adaptador">{site.sem_scraper ? 'Not scraped (official platform)' : nomeDoAdaptador(site.adaptador)}</span>
              </span>
              <span className="site-status-col">
                <StatusResumidoScraper run={ultimaRunObras} />
              </span>
              <span className="site-status-col">
                {site.saude ? <SaudeDominio site={site} /> : <StatusResumidoScraper run={ultimaRunCapitulos} />}
              </span>
            </button>

            {aberto && <DetalheSite site={site} ultimaRunObras={ultimaRunObras} aoSalvar={recarregar} />}
          </div>
        );
      })}
    </div>
  );
}

const SAUDE_CLASSE: Record<NonNullable<SiteSuportado['saude']>, string> = {
  ok: 'site-status-ok',
  degradado: 'site-status-alerta',
  parado: 'site-status-erro',
  sem_adaptador: 'site-status-sem-adaptador',
  sem_scraper: 'site-status-nao-suportado',
};

function SaudeDominio({ site }: { site: SiteSuportado }) {
  if (!site.saude) return null;
  const falhouReteste = site.adaptador && !site.sem_scraper && site.reteste?.ok === false;
  if (falhouReteste && site.saude === 'ok') {
    return <span className="site-status site-status-alerta">Check failed</span>;
  }
  return <span className={`site-status ${SAUDE_CLASSE[site.saude]}`}>{ROTULO_SAUDE[site.saude]}</span>;
}

function DetalheSite({
  site,
  ultimaRunObras,
  aoSalvar,
}: {
  site: SiteSuportado;
  ultimaRunObras: ScraperRun | null;
  aoSalvar?: () => void;
}) {
  const { pedirTexto, confirmar } = useDialogos();
  const { mostrarToast } = useToast();
  const ficha = fichaDoAdaptador(site.adaptador);
  const atencao = explicacaoAtencao(site);

  async function editarGrupo() {
    const valor = await pedirTexto({
      titulo: 'Mirror group',
      mensagem: 'Main domain of this site (e.g. comix.to). Mirrors in the same group share the adapter. Leave empty to remove.',
      valorInicial: site.grupo ?? '',
      confirmarRotulo: 'Save',
    });
    if (valor === null) return;
    try {
      await definirGrupoDominio(site.id, valor);
      mostrarToast('Mirror group saved. Adapter detection started.');
      aoSalvar?.();
    } catch (err) {
      mostrarToast(mensagemDeErro(err), 'erro');
    }
  }

  async function marcarForaDoAr() {
    const ok = await confirmar({
      titulo: 'Mark as offline',
      mensagem: `${site.nome} will move to "Offline domains" and the scraper will stop checking it. Sources on it stay in your works, with a warning icon, until you delete the domain for good.`,
      confirmarRotulo: 'Mark as offline',
    });
    if (!ok) return;
    try {
      const motivo = site.reteste?.ok === false ? (site.reteste.diagnostico ?? site.reteste.status) : null;
      await marcarDominioForaDoAr(site.id, motivo);
      mostrarToast('Domain moved to Offline domains.');
      aoSalvar?.();
    } catch (err) {
      mostrarToast(mensagemDeErro(err), 'erro');
    }
  }

  return (
    <div className="site-detalhe">
      {atencao && (
        <p className="site-detalhe-atencao">
          <IconeAtencao />
          <span>
            <strong>Needs attention, {atencao.titulo}:</strong> {atencao.texto}
          </span>
        </p>
      )}
      <p>
        <strong>Adapter:</strong> {site.sem_scraper ? 'none, official platform kept as link only' : nomeDoAdaptador(site.adaptador)}
      </p>
      {ficha && (
        <>
          <p>Fetches: {capacidadesDoAdaptador(ficha).join(', ')}</p>
          <p>Recognizes the site by: {ficha.reconhecimento}</p>
          <p>
            Depends on: {ficha.dependencias_externas.length > 0 ? ficha.dependencias_externas.join('; ') : 'only the site itself'}
          </p>
        </>
      )}
      <p>
        <strong>Mirror group:</strong> {site.grupo ?? 'none'}{' '}
        <button type="button" className="site-detalhe-acao" onClick={() => void editarGrupo()}>
          Edit
        </button>
      </p>
      {site.saude_detalhe && (
        <p>
          Chapters, last run: {site.saude_detalhe} ({formatarDataHora(site.saude_em ?? null)})
        </p>
      )}
      {site.adaptador && <p>Last chapter found: {formatarDataHora(site.ultimo_sucesso_em ?? null)}</p>}
      {site.reteste && (
        <p>
          Weekly adapter check: {site.reteste.ok === null ? 'Skipped' : site.reteste.ok ? 'OK' : 'Failed'} (
          {formatarDataHora(site.reteste.em)})
          {site.reteste.diagnostico ? `, ${site.reteste.diagnostico}` : ''}
        </p>
      )}
      {ultimaRunObras ? (
        <>
          <p>Works, started: {formatarDataHora(ultimaRunObras.iniciado_em)}</p>
          <p>Works, finished: {formatarDataHora(ultimaRunObras.finalizado_em)}</p>
          {ultimaRunObras.mensagem && <p>{ultimaRunObras.mensagem}</p>}
        </>
      ) : (
        <p>This site's catalog hasn't been scanned yet.</p>
      )}
      <p>
        <button type="button" className="site-detalhe-acao" onClick={() => void marcarForaDoAr()}>
          Mark as offline
        </button>
      </p>
    </div>
  );
}
