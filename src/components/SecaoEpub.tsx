import { Link } from 'react-router-dom';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { criarLinkEpub } from '../lib/epubStorage';
import { apagarEpubDaObra, descreverEpub, epubDesatualizado, epubsDaObra } from '../lib/epubsObra';
import { familiaDeTipo } from '../lib/obra';
import type { EpubGuardado, Obra } from '../types';
import { useDialogos } from './Dialogo';
import { IconeLixeira, IconeMais } from './Icones';
import { useToast } from './Toast';

/** EPUBs guardados na obra, separados da marca "Kindle": gerar, abrir e apagar. */
export function SecaoEpub({ obra }: { obra: Obra }) {
  const { confirmar } = useDialogos();
  const { mostrarToast } = useToast();
  const epubs = epubsDaObra(obra);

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

  // Só novels vão pelo formatador.
  if (familiaDeTipo(obra.tipo) === 'manga' && epubs.length === 0) return null;

  return (
    <div className="secao-epub">
      <div className="secao-epub-topo">
        <span className="secao-epub-titulo">EPUBs</span>
        <Link
          to={`/settings/novels?obra=${obra.id}`}
          className="btn-icone"
          title="Generate EPUB"
          aria-label="Generate EPUB"
        >
          <IconeMais />
        </Link>
      </div>
      {epubDesatualizado(obra) && (
        <p className="secao-epub-aviso">New chapters are out: up to {obra.ultimo_capitulo_lancado}.</p>
      )}
      {epubs.length > 0 && (
        <ul className="secao-epub-epubs" aria-label="Stored EPUBs">
          {epubs.map((epub) => (
            <li key={epub.path}>
              <button
                type="button"
                className="secao-epub-arquivo"
                title="Open EPUB"
                disabled={ocupado}
                onClick={() => void abrir.executar(epub)}
              >
                {descreverEpub(epub)}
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
