import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/localDb';
import { chavesDosDominios, excluirDominioDefinitivo, fonteNoDominio, marcarDominioNoAr } from '../lib/dominiosForaDoAr';
import { mensagemDeErro } from '../lib/erros';
import type { SiteSuportado } from '../types';
import { useDialogos } from './Dialogo';
import { IconeForaDoAr } from './Icones';
import { useToast } from './Toast';

function formatarData(iso: string | null | undefined): string {
  if (!iso) return 'unknown';
  return new Date(iso).toLocaleDateString('en-US', { dateStyle: 'short' });
}

interface Props {
  dominios: SiteSuportado[];
  recarregar?: () => void;
}

/**
 * "Offline domains": domínios aprovados que saíram do ar (migration 0030).
 * O scraper não visita; a usuária confere de tempos em tempos e decide se
 * volta pra lista de aprovados ou se exclui de vez (o que apaga as fontes).
 */
export function ListaDominiosForaDoAr({ dominios, recarregar }: Props) {
  const [aberta, setAberta] = useState(false);
  const { confirmar } = useDialogos();
  const { mostrarToast } = useToast();
  const fontes = useLiveQuery(() => db.fontes.toArray(), []);

  const fontesPorDominio = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const d of dominios) {
      const chaves = chavesDosDominios([d]);
      mapa.set(d.id, (fontes ?? []).filter((f) => fonteNoDominio(f, chaves)).length);
    }
    return mapa;
  }, [dominios, fontes]);

  if (dominios.length === 0) return null;

  async function voltouAoAr(site: SiteSuportado) {
    try {
      await marcarDominioNoAr(site.id);
      mostrarToast(`${site.nome} is back in Approved domains.`);
      recarregar?.();
    } catch (err) {
      mostrarToast(mensagemDeErro(err), 'erro');
    }
  }

  async function excluir(site: SiteSuportado) {
    const qtd = fontesPorDominio.get(site.id) ?? 0;
    const ok = await confirmar({
      titulo: 'Delete domain',
      mensagem: `Delete ${site.nome} for good? This also deletes ${qtd} source${qtd === 1 ? '' : 's'} linked to it in your works, and the domain won't be suggested again.`,
      confirmarRotulo: 'Delete',
      perigoso: true,
    });
    if (!ok) return;
    try {
      const apagadas = await excluirDominioDefinitivo(site);
      mostrarToast(`${site.nome} deleted, along with ${apagadas} source${apagadas === 1 ? '' : 's'}.`);
      recarregar?.();
    } catch (err) {
      mostrarToast(mensagemDeErro(err), 'erro');
    }
  }

  return (
    <div className="dominios-sem-adaptador">
      <button
        type="button"
        className="fila-aprovacoes-toggle"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
      >
        {aberta ? '▾' : '▸'} Offline domains ({dominios.length})
      </button>

      {aberta && (
        <div className="sites-suportados">
          <p className="execucao-status">
            The scraper doesn't check these. Visit them from time to time: if one is back, return it to Approved domains;
            if it's gone for good, delete it (its sources are deleted too).
          </p>
          {dominios.map((site) => (
            <div key={site.id} className="site-linha dominio-fora-do-ar">
              <span className="site-atencao">
                <IconeForaDoAr />
              </span>
              <span className="site-nome">
                {site.url_base ? (
                  <a href={site.url_base} target="_blank" rel="noreferrer">
                    {site.nome}
                  </a>
                ) : (
                  site.nome
                )}
                <span className="site-adaptador">
                  Offline since {formatarData(site.fora_do_ar_em)} · {fontesPorDominio.get(site.id) ?? 0} linked source
                  {(fontesPorDominio.get(site.id) ?? 0) === 1 ? '' : 's'}
                  {site.fora_do_ar_motivo ? ` · ${site.fora_do_ar_motivo}` : ''}
                </span>
              </span>
              <span className="dominio-fora-do-ar-acoes">
                <button type="button" className="site-detalhe-acao" onClick={() => void voltouAoAr(site)}>
                  Back online
                </button>
                <button type="button" className="site-detalhe-acao site-detalhe-acao-perigo" onClick={() => void excluir(site)}>
                  Delete
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
