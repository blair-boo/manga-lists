import { db } from '../db/localDb';
import { deleteFonte } from '../db/repo';
import { adicionarDominioBloqueado } from './scraperConfig';
import { dominioDeUrl } from './site';
import { supabase } from './supabaseClient';
import type { Fonte, SiteSuportado } from '../types';

/**
 * Domínios fora do ar (migration 0030): saem de "Approved domains", vão pra
 * "Offline domains", o scraper deixa de visitar, e as fontes das obras nesses
 * domínios ganham um ícone de aviso. Excluir de vez apaga também as fontes.
 */

/** Nome e host (minúsculos) de cada domínio, pra casar com as fontes. */
export function chavesDosDominios(sites: Pick<SiteSuportado, 'nome' | 'url_base' | 'host'>[]): Set<string> {
  const chaves = new Set<string>();
  for (const s of sites) {
    chaves.add(s.nome.toLowerCase());
    const host = s.host ?? (s.url_base ? dominioDeUrl(s.url_base) : '');
    if (host) chaves.add(host.toLowerCase());
  }
  return chaves;
}

/** A fonte está num desses domínios? Casa pelo `site` da fonte ou pelo host da URL. */
export function fonteNoDominio(fonte: Pick<Fonte, 'site' | 'url'>, chaves: Set<string>): boolean {
  if (chaves.size === 0) return false;
  if (fonte.site && chaves.has(fonte.site.toLowerCase())) return true;
  const host = dominioDeUrl(fonte.url);
  return host !== '' && chaves.has(host);
}

export async function marcarDominioForaDoAr(id: string, motivo: string | null): Promise<void> {
  const { error } = await supabase
    .from('sites_suportados')
    .update({ fora_do_ar_em: new Date().toISOString(), fora_do_ar_motivo: motivo })
    .eq('id', id);
  if (error) throw error;
}

/** O domínio voltou: volta pra "Approved domains" e o scraper volta a visitar. */
export async function marcarDominioNoAr(id: string): Promise<void> {
  const { error } = await supabase
    .from('sites_suportados')
    .update({ fora_do_ar_em: null, fora_do_ar_motivo: null })
    .eq('id', id);
  if (error) throw error;
}

/** Fontes locais (todas as obras) que caem nesse domínio. */
export async function fontesDoDominio(site: Pick<SiteSuportado, 'nome' | 'url_base' | 'host'>): Promise<Fonte[]> {
  const chaves = chavesDosDominios([site]);
  const todas = await db.fontes.toArray();
  return todas.filter((f) => fonteNoDominio(f, chaves));
}

/**
 * Exclusão definitiva: apaga as fontes das obras nesse domínio (pelo repo,
 * pra sincronizar com os outros aparelhos), põe o domínio na lista de
 * bloqueados (pra a busca de fontes não sugerir de novo) e remove a linha.
 * Devolve quantas fontes foram apagadas.
 */
export async function excluirDominioDefinitivo(site: SiteSuportado): Promise<number> {
  const fontes = await fontesDoDominio(site);
  for (const f of fontes) {
    await deleteFonte(f.id);
  }
  await adicionarDominioBloqueado(site.host ?? site.nome, 'Offline domain deleted');
  const { error } = await supabase.from('sites_suportados').delete().eq('id', site.id);
  if (error) throw error;
  return fontes.length;
}
