import { describe, expect, it, vi } from 'vitest';

// dominiosForaDoAr importa repo.ts e supabaseClient, que lança sem as
// variáveis de ambiente (ver src/db/repo.test.ts).
vi.mock('./supabaseClient', () => ({ supabase: {} }));

import { chavesDosDominios, fonteNoDominio } from './dominiosForaDoAr';

describe('domínios fora do ar', () => {
  const chaves = chavesDosDominios([
    { nome: 's2read.com', url_base: 'https://s2read.com', host: 's2read.com' },
    { nome: 'nyxscans', url_base: 'https://www.nyxscans.com', host: null },
  ]);

  it('junta nome e host de cada domínio', () => {
    expect(chaves).toEqual(new Set(['s2read.com', 'nyxscans', 'nyxscans.com']));
  });

  it('casa a fonte pelo site ou pelo host da URL', () => {
    expect(fonteNoDominio({ site: 'S2Read.com', url: 'https://x.com/a' }, chaves)).toBe(true);
    expect(fonteNoDominio({ site: null, url: 'https://www.nyxscans.com/series/x' }, chaves)).toBe(true);
    expect(fonteNoDominio({ site: 'nyxscans', url: '/series/x' }, chaves)).toBe(true);
    expect(fonteNoDominio({ site: 'outro.com', url: 'https://outro.com/a' }, chaves)).toBe(false);
  });

  it('sem domínio fora do ar, nada casa', () => {
    expect(fonteNoDominio({ site: 's2read.com', url: 'https://s2read.com/a' }, new Set())).toBe(false);
  });
});
