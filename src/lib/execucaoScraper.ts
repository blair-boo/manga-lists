import type { ScraperRun } from '../types';

/** Intervalo entre releituras enquanto uma run está começando ou rodando. */
export const INTERVALO_ACOMPANHAMENTO_MS = 8000;

/**
 * Quanto esperar a run aparecer depois do disparo. O runner do GitHub leva de
 * segundos a minutos pra gravar a linha em `scraper_runs`; passando disso a
 * tela avisa que não começou em vez de ficar em "Starting…" pra sempre.
 */
export const LIMITE_INICIO_MS = 3 * 60 * 1000;

/** Disparo feito pela tela e ainda sem run registrada no banco. */
export interface Disparo {
  /** Id da run mais recente no momento do clique (null se não havia nenhuma). */
  runAnteriorId: string | null;
  em: number;
}

export type SituacaoDisparo = 'aguardando' | 'iniciou' | 'nao_iniciou';

export function situacaoDoDisparo(disparo: Disparo, run: ScraperRun | null, agora: number): SituacaoDisparo {
  if (run && run.id !== disparo.runAnteriorId) return 'iniciou';
  return agora - disparo.em > LIMITE_INICIO_MS ? 'nao_iniciou' : 'aguardando';
}
