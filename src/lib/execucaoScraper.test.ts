import { describe, expect, it } from 'vitest';
import { LIMITE_INICIO_MS, situacaoDoDisparo } from './execucaoScraper';
import type { ScraperRun } from '../types';

const run = (id: string) => ({ id }) as ScraperRun;
const disparo = { runAnteriorId: 'antiga', em: 1000 };

describe('situacaoDoDisparo', () => {
  it('aguarda enquanto a run mais recente ainda é a de antes do clique', () => {
    expect(situacaoDoDisparo(disparo, run('antiga'), 2000)).toBe('aguardando');
  });

  it('reconhece a run nova, mesmo que já tenha terminado', () => {
    expect(situacaoDoDisparo(disparo, run('nova'), 2000)).toBe('iniciou');
  });

  it('desiste quando a run não aparece dentro do limite', () => {
    expect(situacaoDoDisparo(disparo, run('antiga'), 1001 + LIMITE_INICIO_MS)).toBe('nao_iniciou');
  });

  it('funciona sem nenhuma run anterior', () => {
    const primeiro = { runAnteriorId: null, em: 1000 };
    expect(situacaoDoDisparo(primeiro, null, 2000)).toBe('aguardando');
    expect(situacaoDoDisparo(primeiro, run('nova'), 2000)).toBe('iniciou');
  });
});
