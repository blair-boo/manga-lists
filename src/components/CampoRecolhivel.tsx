import { useState, type ReactNode } from 'react';

/**
 * Campo de texto longo que começa recolhido quando está vazio. Depois que a
 * pessoa abre, fecha ou digita, vale o que ela fez: apagar o texto não fecha o
 * campo no meio da edição. Usar `key` por obra pra voltar ao padrão.
 */
export function CampoRecolhivel({
  rotulo,
  preenchido,
  children,
}: {
  rotulo: string;
  preenchido: boolean;
  children: ReactNode;
}) {
  const [escolha, setEscolha] = useState<boolean | null>(null);
  const aberto = escolha ?? preenchido;

  return (
    <details className="campo-recolhivel" open={aberto} onChange={() => setEscolha(true)}>
      <summary
        onClick={(e) => {
          e.preventDefault();
          setEscolha(!aberto);
        }}
      >
        {rotulo}
      </summary>
      {children}
    </details>
  );
}
