import { useCallback } from 'react';
import { montarFavoritoNovelUpdates } from '../lib/favoritoNovelUpdates';
import { useToast } from './Toast';

const CODIGO = montarFavoritoNovelUpdates(new URL(import.meta.env.BASE_URL, window.location.origin).href);

/** Instruções e botão para instalar o favorito do Novel Updates. */
export function FavoritoNovelUpdates() {
  const { mostrarToast } = useToast();

  // O React troca endereços `javascript:` em href por um erro, então o atributo
  // é gravado direto no elemento. O código é do próprio app, sem dado externo.
  const gravarHref = useCallback((link: HTMLAnchorElement | null) => {
    link?.setAttribute('href', CODIGO);
  }, []);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(CODIGO);
      mostrarToast('Bookmarklet copied ✓');
    } catch {
      mostrarToast('Could not copy. Drag the button to the bookmarks bar instead.', 'erro');
    }
  }

  return (
    <div className="importar-favorito">
      <ol>
        <li>Drag the button below to your bookmarks bar, or copy the code and paste it as the address of a new bookmark.</li>
        <li>Open the page of a series on Novel Updates.</li>
        <li>Click the bookmark: this page opens with the data filled in, and nothing is saved until you confirm.</li>
      </ol>
      <div className="importar-favorito-acoes">
        <a ref={gravarHref} className="importar-favorito-link" onClick={(e) => e.preventDefault()}>
          Send to Ratsnest
        </a>
        <button type="button" onClick={() => void copiar()}>
          Copy code
        </button>
      </div>
    </div>
  );
}
