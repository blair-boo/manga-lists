import fonte from '../bookmarklets/novelupdates.js?raw';

/** Endereço `javascript:` do favorito, apontando para o app em `urlApp` (com barra no final). */
export function montarFavoritoNovelUpdates(urlApp: string): string {
  return `javascript:${encodeURIComponent(fonte.replaceAll('__APP_URL__', urlApp).trim())}`;
}
