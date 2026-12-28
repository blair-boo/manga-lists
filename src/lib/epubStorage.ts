import { supabase } from './supabaseClient';

/** Bucket privado: só a usuária logada lê e grava (ver supabase/storage.sql). */
const BUCKET = 'reader';
const VALIDADE_LINK_S = 5 * 60;

/**
 * Guarda o EPUB da obra e devolve o caminho. Um arquivo por obra: gerar de novo
 * substitui, e o antigo é apagado se tinha outro nome.
 */
export async function guardarEpub(epub: Blob, obraId: string, nomeArquivo: string, pathAnterior: string | null): Promise<string> {
  const path = `${obraId}/out/${nomeArquivo}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, epub, { upsert: true, contentType: 'application/epub+zip' });
  if (error) throw error;
  if (pathAnterior && pathAnterior !== path) {
    // O novo já está salvo: uma falha aqui só deixa o antigo sobrando.
    await apagarEpubs([pathAnterior]).catch((err) => console.warn('EPUB antigo não apagado', err));
  }
  return path;
}

/** Endereço temporário que baixa o arquivo com o nome certo. */
export async function criarLinkEpub(path: string): Promise<string> {
  const nome = path.split('/').at(-1)!;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, VALIDADE_LINK_S, { download: nome });
  if (error) throw error;
  return data.signedUrl;
}

export async function apagarEpubs(paths: string[]): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).remove(paths);
  if (error) throw error;
}
