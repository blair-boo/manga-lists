import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { INTERVALO_ACOMPANHAMENTO_MS, situacaoDoDisparo, type Disparo } from '../lib/execucaoScraper';
import type { ScraperRun, ScraperTipo } from '../types';

/**
 * Acima disso, uma run com status 'rodando' é tratada como travada em vez de
 * "em andamento". Sem isso, uma run que quebrou no meio (o script morreu sem
 * gravar 'concluido'/'erro') fica "rodando" pra sempre no banco, e a tela
 * mostra "Stop search" indefinidamente mesmo sem nada rodando de verdade —
 * aconteceu de verdade com 'fontes' e 'novelupdates' (runs de semanas atrás
 * ainda marcadas 'rodando'). Generoso acima da maior run observada (~2h).
 */
const LIMITE_RODANDO_MS = 3 * 60 * 60 * 1000;

function runPareceTravada(run: ScraperRun): boolean {
  return run.status === 'rodando' && Date.now() - new Date(run.iniciado_em).getTime() > LIMITE_RODANDO_MS;
}

export function useScraperRun(tipo: ScraperTipo) {
  const [run, setRun] = useState<ScraperRun | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [disparo, setDisparo] = useState<Disparo | null>(null);
  const [naoIniciou, setNaoIniciou] = useState(false);

  // Só a primeira leitura mostra "Loading status…" (`carregando` começa true):
  // as releituras do acompanhamento atualizam a tela sem piscar.
  const recarregar = useCallback(async () => {
    const { data, error } = await supabase
      .from('scraper_runs')
      .select('*')
      .eq('tipo', tipo)
      .order('iniciado_em', { ascending: false })
      .limit(1);
    if (error) {
      setErro(error.message);
    } else {
      setErro(null);
      setRun((data?.[0] as ScraperRun) ?? null);
    }
    setCarregando(false);
  }, [tipo]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  const travada = run !== null && runPareceTravada(run);
  const rodando = run !== null && run.status === 'rodando' && !travada;

  const iniciando = disparo !== null;

  /** Chamar logo depois de disparar o workflow: passa a acompanhar até a run terminar. */
  const marcarDisparo = useCallback(() => {
    setNaoIniciou(false);
    setDisparo({ runAnteriorId: run?.id ?? null, em: Date.now() });
  }, [run]);

  useEffect(() => {
    if (disparo && situacaoDoDisparo(disparo, run, Date.now()) === 'iniciou') setDisparo(null);
  }, [disparo, run]);

  useEffect(() => {
    if (!rodando && !disparo) return;
    const id = window.setInterval(() => {
      void recarregar();
      if (disparo && situacaoDoDisparo(disparo, null, Date.now()) === 'nao_iniciou') {
        setDisparo(null);
        setNaoIniciou(true);
      }
    }, INTERVALO_ACOMPANHAMENTO_MS);
    return () => window.clearInterval(id);
  }, [rodando, disparo, recarregar]);

  return { run, rodando, travada, carregando, erro, recarregar, iniciando, naoIniciou, marcarDisparo };
}
