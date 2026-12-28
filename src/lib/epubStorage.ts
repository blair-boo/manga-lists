import { supabase } from './supabaseClient';

/** Bucket privado: só a usuária logada lê e grava (ver supabase/storage.sql). */
const BUCKET = 'reader';
const VALIDADE_LINK_S = 5 * 60;

export async function enviarEpub(path: string, epub: Blob): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).upload(path, epub, { upsert: true, contentType: 'application/epub+zip' });
  if (error) throw error;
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
