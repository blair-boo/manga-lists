import { useState } from 'react';
import { Link } from 'react-router-dom';
import { updateObra } from '../db/repo';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { criarLinkEpub } from '../lib/epubStorage';
import { apagarEpubDaObra, descreverEpub, epubsDaObra } from '../lib/epubsObra';
import { descreverKindle, kindleDesatualizado } from '../lib/kindle';
import { familiaDeTipo } from '../lib/obra';
import type { EpubGuardado, Obra } from '../types';
import { useDialogos } from './Dialogo';
import { IconeKindle, IconeLixeira } from './Icones';
import { useToast } from './Toast';

/** Marca "Kindle" na tela da obra: selo, marcação à mão e os EPUBs guardados. */
export function SecaoKindle({ obra }: { obra: Obra }) {
  const { confirmar } = useDialogos();
  const { mostrarToast } = useToast();
  const marcada = !!obra.kindle_em;
  const epubs = epubsDaObra(obra);
  const [ultimo, setUltimo] = useState(String(obra.kindle_ultimo_capitulo ?? ''));

  const abrir = useAsyncAction(async (epub: EpubGuardado) => {
    // Navega em vez de abrir outra aba: depois de esperar o link, o Safari
    // bloquearia a aba nova. O link baixa o arquivo, então a tela não muda.
    window.location.href = await criarLinkEpub(epub.path);
  });

  const apagar = useAsyncAction(async (epub: EpubGuardado) => {
    const ok = await confirmar({
      titulo: 'Delete stored EPUB',
      mensagem: `Delete "${descreverEpub(epub)}"? Files already on your devices are not affected.`,
      confirmarRotulo: 'Delete',
      perigoso: true,
    });
    if (!ok) return;
    await apagarEpubDaObra(obra.id, epub);
    mostrarToast('EPUB deleted ✓');
  });
  const ocupado = abrir.executando || apagar.executando;

  async function alternarMarca() {
    setUltimo('');
    await updateObra(obra.id, {
      kindle_em: marcada ? null : new Date().toISOString(),
      kindle_site: null,
      kindle_primeiro_capitulo: null,
      kindle_ultimo_capitulo: null,
    });
  }

  async function salvarUltimo() {
    const valor = ultimo.trim() === '' ? null : Number(ultimo);
    if (valor !== (obra.kindle_ultimo_capitulo ?? null)) await updateObra(obra.id, { kindle_ultimo_capitulo: valor });
  }

  // Só novels vão pelo formatador; um mangá já marcado continua podendo ser desmarcado.
  if (familiaDeTipo(obra.tipo) === 'manga' && !marcada && epubs.length === 0) return null;

  return (
    <div className="secao-kindle">
      <label className="check-inline">
        <input type="checkbox" checked={marcada} onChange={() => void alternarMarca()} />
        <IconeKindle />
        {marcada ? descreverKindle({ ...obra, ultimo_capitulo_lancado: null }) : 'Kindle'}
      </label>
      {marcada && (
        <label className="check-inline">
          Last chapter
          <input
            type="number"
            step="any"
            className="secao-kindle-capitulo"
            value={ultimo}
            onChange={(e) => setUltimo(e.target.value)}
            onBlur={() => void salvarUltimo()}
          />
        </label>
      )}
      {kindleDesatualizado(obra) && (
        <p className="secao-kindle-aviso">New chapters are out: up to {obra.ultimo_capitulo_lancado}.</p>
      )}
      <div className="secao-kindle-acoes">
        <Link to={`/settings/novels?obra=${obra.id}`}>Generate EPUB</Link>
      </div>
      {epubs.length > 0 && (
        <ul className="secao-kindle-epubs" aria-label="Stored EPUBs">
          {epubs.map((epub) => (
            <li key={epub.path}>
              <span>{descreverEpub(epub)}</span>
              <button type="button" disabled={ocupado} onClick={() => void abrir.executar(epub)}>
                Open EPUB
              </button>
              <button
                type="button"
                className="btn-icone btn-icone-perigo"
                title="Delete stored EPUB"
                aria-label={`Delete stored EPUB: ${descreverEpub(epub)}`}
                disabled={ocupado}
                onClick={() => void apagar.executar(epub)}
              >
                <IconeLixeira />
              </button>
            </li>
          ))}
        </ul>
      )}
      {abrir.erro && <p className="format-erro">Could not open the EPUB: {abrir.erro}</p>}
      {apagar.erro && <p className="format-erro">Could not delete the EPUB: {apagar.erro}</p>}
    </div>
  );
}
