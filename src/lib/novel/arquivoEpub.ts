import { SITES_NOVEL } from './lerTxt';

/** Mesmo padrão dos TXTs: Titulo_Da_Obra-Site_EN.epub, com _Vol_2 depois do título quando há volume. */
export function nomeArquivoEpub(titulo: string, publisher: string | null, volume: number | null = null): string {
  const limpar = (texto: string) =>
    texto
      .normalize('NFKD')
      .replace(/[\u0300-\u036f'’]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const site = limpar(publisher ?? '').replace(/_/g, '');
  const vol = volume === null ? '' : `_Vol_${limpar(String(volume))}`;
  return `${limpar(titulo) || 'Novel'}${vol}${site ? `-${site}` : ''}_EN.epub`;
}

const CHAVE_PUBLISHERS = 'novel_publishers';

function publishersUsados(): string[] {
  try {
    const salvo: unknown = JSON.parse(localStorage.getItem(CHAVE_PUBLISHERS) ?? '[]');
    return Array.isArray(salvo) ? salvo.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/** Sites conhecidos mais os que a usuária já digitou neste navegador. */
export function listarPublishers(): string[] {
  return [...new Set([...SITES_NOVEL, ...publishersUsados()])].sort((a, b) => a.localeCompare(b));
}

export function lembrarPublisher(nome: string): void {
  if (!nome || listarPublishers().includes(nome)) return;
  try {
    localStorage.setItem(CHAVE_PUBLISHERS, JSON.stringify([...publishersUsados(), nome]));
  } catch {
    // Sem armazenamento local, o nome só não aparece na lista da próxima vez.
  }
}

export function baixarBlob(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.click();
  // O Safari ainda está lendo o endereço quando click() retorna.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
