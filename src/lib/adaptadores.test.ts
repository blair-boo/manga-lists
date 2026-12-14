import { describe, expect, it } from 'vitest';
import { capacidadesDoAdaptador, explicacaoAtencao, fichaDoAdaptador, motivoAtencao, nomeDoAdaptador, precisaAtencao } from './adaptadores';
import type { SiteSuportado } from '../types';

function site(parcial: Partial<SiteSuportado>): SiteSuportado {
  return {
    id: '1',
    nome: 'x.com',
    url_base: 'https://x.com',
    estrategia: 'fetch_direto',
    ativo: true,
    adaptador: 'madara',
    access_strategy: 'http',
    diagnostico: null,
    ...parcial,
  };
}

describe('ficha dos adaptadores', () => {
  it('acha o adaptador pelo id e descreve o que ele busca', () => {
    const madara = fichaDoAdaptador('madara');
    expect(madara?.nome).toMatch(/Madara/);
    expect(capacidadesDoAdaptador(madara!)).toEqual(['Latest chapter', 'Reader chapter list', 'Catalog scan', 'Work search']);
  });

  it('cai no id cru quando o adaptador não está na ficha', () => {
    expect(nomeDoAdaptador('sumiu')).toBe('sumiu');
    expect(nomeDoAdaptador(null)).toMatch(/No adapter/);
  });
});

describe('precisaAtencao', () => {
  it('marca adaptador parado, degradado ou com reteste falho', () => {
    expect(precisaAtencao(site({ saude: 'parado' }))).toBe(true);
    expect(precisaAtencao(site({ saude: 'degradado' }))).toBe(true);
    expect(
      precisaAtencao(site({ saude: 'ok', reteste: { em: '', adaptador: 'madara', ok: false, status: 'erro' } }))
    ).toBe(true);
    expect(precisaAtencao(site({ saude: 'ok' }))).toBe(false);
  });

  it('não conta domínio sem adaptador nem plataforma sem scraper', () => {
    expect(precisaAtencao(site({ adaptador: null, saude: 'sem_adaptador' }))).toBe(false);
    expect(precisaAtencao(site({ sem_scraper: true, saude: 'parado' }))).toBe(false);
  });
});

describe('motivoAtencao', () => {
  it('explica o problema no tooltip', () => {
    expect(motivoAtencao(site({ saude: 'parado' }))).toMatch(/stopped/);
    expect(
      motivoAtencao(site({ saude: 'ok', reteste: { em: '', adaptador: 'madara', ok: false, status: 'x', diagnostico: 'HTTP 403' } }))
    ).toBe('Weekly adapter check failed: HTTP 403');
    expect(motivoAtencao(site({ saude: 'ok' }))).toBe('');
  });
});

describe('explicacaoAtencao', () => {
  it('diz qual dos três casos disparou o aviso', () => {
    expect(explicacaoAtencao(site({ saude: 'parado' }))?.titulo).toBe('Stopped');
    expect(explicacaoAtencao(site({ saude: 'degradado' }))?.titulo).toBe('Degraded');
    const reteste = explicacaoAtencao(
      site({ saude: 'ok', reteste: { em: '', adaptador: 'madara', ok: false, status: 'x', diagnostico: 'HTTP 403' } })
    );
    expect(reteste?.titulo).toBe('Weekly check failed');
    expect(reteste?.texto).toMatch(/403/);
    expect(explicacaoAtencao(site({ saude: 'ok' }))).toBeNull();
  });
});
