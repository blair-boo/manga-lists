import type { ScraperRun } from '../types';

function formatarDataHora(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
}

const LABEL: Record<ScraperRun['status'], string> = {
  rodando: 'Running…',
  concluido: 'Done',
  erro: 'Error',
  alerta: 'Warning',
  nao_suportado: 'Not supported',
  sem_adaptador: 'No adapter',
};

const CLASSE: Record<ScraperRun['status'], string> = {
  rodando: 'execucao-rodando',
  concluido: 'execucao-ok',
  erro: 'execucao-erro',
  alerta: 'execucao-erro',
  nao_suportado: '',
  sem_adaptador: '',
};

export function StatusExecucaoScraper({
  run,
  carregando,
  erro,
}: {
  run: ScraperRun | null;
  carregando: boolean;
  erro: string | null;
}) {
  if (carregando) return <p className="execucao-status">Loading status…</p>;
  if (erro) return <p className="execucao-status execucao-erro">Error fetching status: {erro}</p>;
  if (!run) return <p className="execucao-status">No runs recorded yet.</p>;

  return (
    <div className={`execucao-status ${CLASSE[run.status]}`}>
      <p>
        <strong>{LABEL[run.status]}</strong> — started at {formatarDataHora(run.iniciado_em)}
        {run.finalizado_em && `, finished at ${formatarDataHora(run.finalizado_em)}`}
      </p>
      {run.mensagem && <p className="execucao-mensagem">{run.mensagem}</p>}
      {run.resumo && (
        <p className="execucao-mensagem">
          {Object.entries(run.resumo)
            .map(([chave, valor]) => `${chave} ${valor}`)
            .join(' · ')}
        </p>
      )}
    </div>
  );
}
