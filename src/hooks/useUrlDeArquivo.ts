import { useEffect, useState } from 'react';

/** Endereço temporário para mostrar um arquivo escolhido, liberado ao trocar ou sair. */
export function useUrlDeArquivo(arquivo: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!arquivo) return;
    const nova = URL.createObjectURL(arquivo);
    setUrl(nova);
    return () => URL.revokeObjectURL(nova);
  }, [arquivo]);
  return arquivo ? url : null;
}
