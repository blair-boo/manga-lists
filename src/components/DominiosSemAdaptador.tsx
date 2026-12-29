import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { buscarTudoPaginado } from '../lib/paginacao';
import { controlarScraper } from '../lib/scraperControl';
import { useScraperRun } from '../hooks/useScraperRun';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { StatusExecucaoScraper } from './StatusExecucaoScraper';
import type { DiagnosticoAdaptador, SiteSuportado } from '../types';

/** Rótulo amigável para cada parse_status do diagnóstico. */
const STATUS_ROTULO: Record<string, string> = {
  ok: 'recognized and parsed',
  estrutura_vazia: 'recognized, valid but empty (possibly ok)',
  estrutura_invalida: 'recognized, but format diverged — closest match',
  acesso_bloqueado: 'access blocked (e.g. Cloudflare) — access issue, not parsing',
  erro: 'unexpected failure',
  '-': 'not applicable',
};

function EntradasDiagnostico({ diagnostico }: { diagnostico: DiagnosticoAdaptador | null }) {
  if (!diagnostico || diagnostico.entradas.length === 0) {
    return <p className="diag-vazio">No diagnostic yet — run detection.</p>;
  }
  return (
    <ul className="diag-lista">
      {diagnostico.entradas.map((e) => (
        <li key={e.adapter_id} className={`diag-entrada diag-${e.parse_status}`}>
          <strong>{e.adapter_id}</strong>: {e.mensagem || STATUS_ROTULO[e.parse_status] || e.parse_status}
        </li>
      ))}
    </ul>
  );
}

/**
 * Fila "domínio sem adaptador" (ver HANDOUT_ARQUITETURA_SCRAPERS, Modo
 * Diagnóstico). Lista TODOS os domínios de sites_suportados sem adaptador
 * designado — pendentes de aprovação ou já aprovados — e mostra o relatório
 * de diagnóstico anexado. O botão "Detect adapters" roda a auto-detecção em
 * todos eles; quando um adaptador de verdade reconhece o domínio (já provado
 * em outro site da mesma família), o domínio é promovido a aprovado
 * automaticamente e passa a aparecer em "Approved domains" — ver
 * designar_adaptadores.py. Sem detecção bem-sucedida, um domínio pendente
 * ainda pode ser decidido manualmente na fila "Domain approvals".
 */
export function DominiosSemAdaptador() {
  const [aberta, setAberta] = useState(false);
  const [expandido, setExpandido] = useState<string | null>(null);
  const [sites, setSites] = useState<SiteSuportado[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const {
    run: designarRun,
    rodando,
    travada,
    carregando: designarCarregando,
    erro: designarErro,
    recarregar: designarRecarregar,
    iniciando,
    naoIniciou,
    marcarDisparo,
  } = useScraperRun('designar');

  const recarregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const data = await buscarTudoPaginado<SiteSuportado>((from, to) =>
        supabase.from('sites_suportados').select('*').is('adaptador', null).order('nome').range(from, to)
      );
      setSites(data);
    } catch (err) {
      setErro(err instanceof Error ? err.message : String(err));
    }
    setCarregando(false);
  }, []);

  // Relê a lista quando uma run termina: os domínios designados saem dela.
  useEffect(() => {
    if (!rodando) void recarregar();
  }, [rodando, recarregar]);

  const { executar: detectar, executando: acionando, erro: erroAcao } = useAsyncAction(
    useCallback(async () => {
      await controlarScraper('designar', 'start');
      marcarDisparo();
      await designarRecarregar();
    }, [designarRecarregar, marcarDisparo])
  );

  return (
    <div className="dominios-sem-adaptador">
      <button
        type="button"
        className="fila-aprovacoes-toggle"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
      >
        {aberta ? '▾' : '▸'} Domains without adapter ({carregando ? '…' : sites.length})
      </button>

      {aberta && (
        <div className="fila-aprovacoes-corpo">
          <div className="scraper-controles">
            <button type="button" onClick={detectar} disabled={acionando || iniciando || rodando}>
              {acionando ? 'Please wait…' : iniciando || rodando ? 'In progress…' : 'Detect adapters'}
            </button>
            <button type="button" className="botao-secundario" onClick={() => void recarregar()} disabled={carregando}>
              Refresh
            </button>
          </div>
          {erroAcao && <p className="execucao-status execucao-erro">{erroAcao}</p>}

          <StatusExecucaoScraper
            run={designarRun}
            carregando={designarCarregando}
            erro={designarErro}
            iniciando={iniciando}
            naoIniciou={naoIniciou}
            travada={travada}
          />

          {carregando ? (
            <p className="execucao-status">Loading…</p>
          ) : erro ? (
            <p className="execucao-status execucao-erro">Error loading: {erro}</p>
          ) : sites.length === 0 ? (
            <p className="execucao-status">Every registered domain has an adapter. Nothing to review.</p>
          ) : (
            <ul className="dominios-lista">
              {/* Diagnóstico oculto até clicar no nome do domínio (Handout 3, Bloco B).
                  O link "open" fica fora do botão de toggle — botão dentro de botão
                  não é HTML válido. */}
              {sites.map((site) => (
                <li key={site.id} className="dominio-item">
                  <button
                    type="button"
                    className="dominio-cabecalho dominio-cabecalho-clicavel"
                    onClick={() => setExpandido(expandido === site.id ? null : site.id)}
                    aria-expanded={expandido === site.id}
                  >
                    <span className="dominio-nome">{site.nome}</span>
                    <span className={`badge ${site.ativo ? 'badge-aprovado' : 'badge-pendente'}`}>
                      {site.ativo ? 'approved' : 'pending approval'}
                    </span>
                  </button>
                  {site.url_base && (
                    <a href={site.url_base} target="_blank" rel="noreferrer" className="dominio-link">
                      open
                    </a>
                  )}
                  {expandido === site.id && <EntradasDiagnostico diagnostico={site.diagnostico} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
