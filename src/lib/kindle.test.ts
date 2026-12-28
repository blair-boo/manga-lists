import { describe, expect, it } from 'vitest';
import { descreverKindle, faixaDeCapitulos, kindleDesatualizado } from './kindle';

const OBRA = {
  kindle_em: '2026-12-28T15:00:00Z',
  kindle_site: 'Readhive',
  kindle_primeiro_capitulo: 1,
  kindle_ultimo_capitulo: 117,
  ultimo_capitulo_lancado: null as number | null,
};

describe('kindle', () => {
  it('descreve só as partes conhecidas', () => {
    expect(descreverKindle(OBRA)).toBe('Kindle · Readhive · ch. 1 to 117 · 28/12/2026');
    expect(descreverKindle({ ...OBRA, kindle_site: null, kindle_primeiro_capitulo: null })).toBe('Kindle · up to ch. 117 · 28/12/2026');
    expect(descreverKindle({ ...OBRA, ultimo_capitulo_lancado: 127 })).toMatch(/\(new chapters, up to 127\)$/);
  });

  it('só avisa de capítulos novos quando há os dois números e a marca', () => {
    expect(kindleDesatualizado({ ...OBRA, ultimo_capitulo_lancado: 118 })).toBe(true);
    expect(kindleDesatualizado({ ...OBRA, ultimo_capitulo_lancado: 117 })).toBe(false);
    expect(kindleDesatualizado(OBRA)).toBe(false);
    expect(kindleDesatualizado({ ...OBRA, kindle_ultimo_capitulo: null, ultimo_capitulo_lancado: 118 })).toBe(false);
    expect(kindleDesatualizado({ ...OBRA, kindle_em: null, ultimo_capitulo_lancado: 118 })).toBe(false);
  });

  it('tira a faixa dos números dos títulos', () => {
    expect(faixaDeCapitulos([{ numero: null }, { numero: 2 }, { numero: 10.5 }])).toEqual({
      kindle_primeiro_capitulo: 2,
      kindle_ultimo_capitulo: 10.5,
    });
    expect(faixaDeCapitulos([{ numero: null }])).toEqual({ kindle_primeiro_capitulo: null, kindle_ultimo_capitulo: null });
  });
});
