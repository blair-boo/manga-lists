import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import {
  CHAVE_ALERTA_SCRAPING_API,
  interpretarAlerta,
  type AlertaScrapingApi,
} from '../lib/scrapingApiAlerta';

/** Lê o alerta do Supabase. Erro/linha ausente viram null — o aviso some, não quebra a tela. */
async function carregarAlerta(): Promise<AlertaScrapingApi | null> {
  const { data, error } = await supabase
    .from('configuracoes_scraper')
    .select('valor')
    .eq('chave', CHAVE_ALERTA_SCRAPING_API)
    .maybeSingle();
  if (error || !data) return null;
  return interpretarAlerta(data.valor);
}

/** Data/hora local da detecção, ou vazio. */
function formatarDeteccao(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * Aviso de que o comix voltou a barrar o scraper.
 *
 * As APIs pagas de scraping que contornavam o Cloudflare do comix foram
 * removidas em 14/12/2026 (o comix responde direto desde agosto). O risco é o
 * scraper parar em silêncio se o bloqueio voltar: este banner fecha esse
 * buraco. Só aparece quando uma run registrou bloqueio num domínio do comix
 * (scraper/vigia_bloqueio.py); no estado normal não renderiza nada.
 */
export function AlertaScrapingApi() {
  const [alerta, setAlerta] = useState<AlertaScrapingApi | null>(null);

  useEffect(() => {
    let cancelado = false;
    carregarAlerta()
      .then((a) => {
        if (!cancelado) setAlerta(a);
      })
      .catch(() => {
        /* aviso é diagnóstico: falha ao ler não pode atrapalhar a tela */
      });
    return () => {
      cancelado = true;
    };
  }, []);

  if (!alerta) return null;

  return (
    <div className="alerta-scraping-api" role="alert">
      <strong className="alerta-scraping-api-titulo">Comix is blocking the scraper</strong>
      <ul className="alerta-scraping-api-hosts">
        {alerta.hosts.map(({ host, motivo }) => (
          <li key={host}>
            <strong>{host}</strong>: {motivo}
          </li>
        ))}
      </ul>
      <p className="alerta-scraping-api-texto">
        The scraper can't read {alerta.hosts.length === 1 ? 'this site' : 'these sites'} through direct access
        anymore, so new chapters from comix won't show up until this is fixed.
        {alerta.detectadoEm && <> Detected {formatarDeteccao(alerta.detectadoEm)}.</>}
      </p>
    </div>
  );
}
