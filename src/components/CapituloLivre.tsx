import { livreSeDiferente } from '../lib/obra';
import type { Fonte, Obra } from '../types';

/**
 * "(N free)" ao lado do último capítulo lançado, só quando há capítulo pago
 * depois do último livre (sites como tapas, manta, tappytoon, anubis).
 */
export function LivreDaObra({ obra }: { obra: Obra }) {
  const livre = livreSeDiferente(obra.ultimo_capitulo_lancado, obra.ultimo_capitulo_livre);
  if (livre == null) return null;
  return (
    <span className="capitulo-livre" title="Last chapter you can read for free (newer ones are paid)">
      {` (${livre} free)`}
    </span>
  );
}

/** Mesmo aviso, por fonte: até onde aquele site deixa ler de graça. */
export function LivreDaFonte({ fonte }: { fonte: Fonte }) {
  const livre = livreSeDiferente(fonte.ultimo_capitulo_detectado, fonte.ultimo_capitulo_livre_detectado);
  if (livre == null) return null;
  return (
    <span className="capitulo-livre" title="Last chapter you can read for free on this site">
      {` (${livre} free)`}
    </span>
  );
}
