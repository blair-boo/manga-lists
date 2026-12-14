import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { buscarTudoPaginado } from '../lib/paginacao';
import { chavesDosDominios } from '../lib/dominiosForaDoAr';
import type { SiteSuportado } from '../types';

/**
 * Nomes dos domínios aprovados para scraping (sites_suportados.ativo=true).
 * Usado para marcar fontes de domínio não aprovado como "unmonitored"
 * (handout consolidado, Bloco C4). Busca direto do Supabase — essa tabela
 * não é offline-first.
 */
export function useSitesAtivos(): Set<string> {
  const [ativos, setAtivos] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelado = false;
    void buscarTudoPaginado<{ nome: string }>((from, to) =>
      supabase.from('sites_suportados').select('nome').eq('ativo', true).order('nome').range(from, to)
    )
      .then((linhas) => {
        if (!cancelado) setAtivos(new Set(linhas.map((s) => String(s.nome).toLowerCase())));
      })
      .catch(() => {
        /* lista de apoio: falha aqui não deve derrubar a tela (mantém o Set vazio) */
      });
    return () => {
      cancelado = true;
    };
  }, []);

  return ativos;
}

/**
 * Nomes (com o case original) dos sites_suportados ativos — usado por
 * FilaAprovacoes pra separar fontes "supported" vs "web", que compara
 * `fonte.site` sem normalizar case (useSitesAtivos não serve aqui porque
 * devolve os nomes em lowercase).
 */
export function useNomesSitesAtivos(): string[] {
  const [nomes, setNomes] = useState<string[]>([]);

  useEffect(() => {
    let cancelado = false;
    void buscarTudoPaginado<{ nome: string }>((from, to) =>
      supabase.from('sites_suportados').select('nome').eq('ativo', true).order('nome').range(from, to)
    )
      .then((linhas) => {
        if (!cancelado) setNomes(linhas.map((r) => r.nome as string));
      })
      .catch(() => {
        /* idem: sem lista, a tela só não separa "supported" de "web" */
      });
    return () => {
      cancelado = true;
    };
  }, []);

  return nomes;
}

/**
 * Nomes e hosts (minúsculos) dos domínios marcados fora do ar (migration
 * 0030), pra pôr o ícone de aviso nas fontes das obras que caem neles.
 */
export function useDominiosForaDoAr(): Set<string> {
  const [chaves, setChaves] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelado = false;
    void buscarTudoPaginado<Pick<SiteSuportado, 'nome' | 'url_base' | 'host'>>((from, to) =>
      supabase
        .from('sites_suportados')
        .select('nome, url_base, host')
        .not('fora_do_ar_em', 'is', null)
        .order('nome')
        .range(from, to)
    )
      .then((linhas) => {
        if (!cancelado) setChaves(chavesDosDominios(linhas));
      })
      .catch(() => {
        /* sem a migration 0030 (ou offline): nenhuma fonte ganha o ícone */
      });
    return () => {
      cancelado = true;
    };
  }, []);

  return chaves;
}
