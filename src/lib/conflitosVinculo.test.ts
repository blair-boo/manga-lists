import { describe, expect, it } from 'vitest';
import {
  analisarPar,
  combinarValores,
  montarPatches,
  temDivergenciaParaAviso,
  valoresIguais,
} from './conflitosVinculo';
import type { Obra } from '../types';

function obra(over: Partial<Obra> = {}): Obra {
  return {
    id: 'x',
    tipo: 'Manhwa',
    titulo: 'Titulo',
    titulos_alternativos: null,
    autor: null,
    artistas: null,
    capa_url: null,
    capitulo_atual: null,
    status_leitura: null,
    status_publicacao: null,
    status_publicacao_manual: false,
    fim_de_temporada: false,
    ultimo_capitulo_lancado: null,
    ultimo_capitulo_via_scraper: false,
    score: null,
    generos: null,
    tags: null,
    observacoes: null,
    obra_vinculada_id: null,
    classificacao: null,
    novelupdates_url: null,
    anilist_url: null,
    myanimelist_url: null,
    mangaupdates_url: null,
    mangadex_url: null,
    mangabaka_url: null,
    pdf: false,
    favorito: false,
    nostalgic: false,
    criado_em: '2026-01-01T00:00:00Z',
    atualizado_em: '2026-01-01T00:00:00Z',
    ...over,
  };
}

describe('combinarValores', () => {
  it('une listas sem duplicar, ignorando caixa e preservando a ordem', () => {
    expect(combinarValores('generos', ['Action', 'Drama'], ['drama', 'Fantasy'])).toEqual(['Action', 'Drama', 'Fantasy']);
  });

  it('une autores separados por vírgula sem duplicar', () => {
    expect(combinarValores('autor', 'Ana, Bia', 'bia, Caio')).toBe('Ana, Bia, Caio');
  });

  it('devolve null quando os dois lados estão vazios', () => {
    expect(combinarValores('tags', null, [])).toBeNull();
  });
});

describe('valoresIguais', () => {
  it('compara listas como conjunto', () => {
    expect(valoresIguais('generos', ['A', 'B'], ['b', 'a'])).toBe(true);
    expect(valoresIguais('generos', ['A'], ['A', 'B'])).toBe(false);
  });

  it('ignora caixa e espaços em texto', () => {
    expect(valoresIguais('titulo', ' Solo ', 'solo')).toBe(true);
  });
});

describe('analisarPar', () => {
  it('preenche o lado vazio, inclusive o autor', () => {
    const a = obra({ autor: 'Ana', generos: ['Action'] });
    const b = obra({ titulo: 'Titulo' });
    const r = analisarPar(a, b);
    expect(r.conflitos).toHaveLength(0);
    expect(r.preenchimentos).toEqual([
      { campo: 'generos', destino: 'b', valor: ['Action'] },
      { campo: 'autor', destino: 'b', valor: 'Ana' },
    ]);
  });

  it('detecta conflito quando os dois lados têm valores diferentes', () => {
    const r = analisarPar(obra({ titulo: 'A' }), obra({ titulo: 'B' }));
    expect(r.conflitos.map((c) => c.campo)).toEqual(['titulo']);
    expect(r.conflitos[0].podeCombinar).toBe(false);
  });

  it('autor diferente permite combinar e manter cada um', () => {
    const r = analisarPar(obra({ autor: 'Ana' }), obra({ autor: 'Bia' }));
    expect(r.conflitos).toHaveLength(1);
    expect(r.conflitos[0]).toMatchObject({ campo: 'autor', podeCombinar: true, permiteManterCada: true });
  });

  it('não vê conflito quando só muda ordem e caixa', () => {
    const r = analisarPar(obra({ tags: ['A', 'B'] }), obra({ tags: ['b', 'a'] }));
    expect(r.conflitos).toHaveLength(0);
  });
});

describe('temDivergenciaParaAviso', () => {
  it('autor diferente dos dois lados não dispara o aviso', () => {
    expect(temDivergenciaParaAviso(analisarPar(obra({ autor: 'Ana' }), obra({ autor: 'Bia' })))).toBe(false);
  });

  it('autor vazio de um lado dispara o aviso', () => {
    expect(temDivergenciaParaAviso(analisarPar(obra({ autor: 'Ana' }), obra()))).toBe(true);
  });

  it('conflito em outro campo dispara o aviso', () => {
    expect(temDivergenciaParaAviso(analisarPar(obra({ tags: ['A'] }), obra({ tags: ['B'] })))).toBe(true);
  });
});

describe('montarPatches', () => {
  const a = obra({ titulo: 'A', autor: 'Ana', generos: ['X'] });
  const b = obra({ titulo: 'B', autor: 'Bia', generos: ['Y'], tags: ['t'] });
  const analise = analisarPar(a, b);

  it('aplica preenchimentos mesmo sem escolhas e deixa conflitos como estão', () => {
    const { patchA, patchB } = montarPatches(analise, {});
    expect(patchA).toEqual({ tags: ['t'] });
    expect(patchB).toEqual({});
  });

  it('keep a e keep b copiam o valor escolhido para o outro lado', () => {
    const { patchA, patchB } = montarPatches(analise, { titulo: 'a', autor: 'b' });
    expect(patchB).toEqual({ titulo: 'A' });
    expect(patchA).toEqual({ tags: ['t'], autor: 'Bia' });
  });

  it('combinar grava a união nos dois lados; cada não altera nada', () => {
    const { patchA, patchB } = montarPatches(analise, { generos: 'combinar', autor: 'cada' });
    expect(patchA.generos).toEqual(['X', 'Y']);
    expect(patchB.generos).toEqual(['X', 'Y']);
    expect(patchA.autor).toBeUndefined();
    expect(patchB.autor).toBeUndefined();
  });
});
