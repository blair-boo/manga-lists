import { describe, expect, it } from 'vitest';
import {
  decodificarPayloadNu,
  encontrarDestinoNu,
  interpretarStatusNu,
  juntarTitulos,
  separarNomes,
  slugSerieNu,
} from './novelUpdatesImport';
import { montarFavoritoNovelUpdates } from './favoritoNovelUpdates';
import type { Obra } from '../types';

const BRUTO = {
  v: 1,
  url: 'https://www.novelupdates.com/series/grant-me-grace/',
  titulo: 'Grant Me Grace',
  associados: ['Grant me Your Grace', 'Please give me grace', '은총을 허락하소서'],
  autores: ['이은비'],
  artistas: ['Monstera', '몬스테라'],
  ano: '2024',
  status: ['Completed 127 Ch', 'Main Story 101 Ch', 'Side Stories 26 Ch'],
  generos: ['Drama'],
  tags: ['Aristocracy'],
  sinopse: 'First paragraph…\n\nSecond.',
  capaUrl: 'https://cdn.novelupdates.com/images/capa.png',
  capaBase64: null,
};

function codificar(dados: unknown): string {
  return Buffer.from(JSON.stringify(dados), 'utf8').toString('base64url');
}

function obra(over: Partial<Obra>): Obra {
  return { id: 'x', tipo: 'Novel', titulo: 'Outra', titulos_alternativos: null, novelupdates_url: null, obra_vinculada_id: null, ...over } as Obra;
}

const nu = decodificarPayloadNu(codificar(BRUTO));

describe('decodificarPayloadNu', () => {
  it('lê os campos, com acentos e coreano intactos', () => {
    expect(nu).toMatchObject({ titulo: 'Grant Me Grace', ano: 2024, autores: ['이은비'], sinopse: BRUTO.sinopse });
    expect(nu.associados).toContain('은총을 허락하소서');
  });

  it('recusa pacote ilegível ou de outro site', () => {
    expect(() => decodificarPayloadNu('%%%')).toThrow(/Could not read/);
    expect(() => decodificarPayloadNu(codificar({ ...BRUTO, url: 'https://example.com/series/x/' }))).toThrow(/not data/);
    expect(() => decodificarPayloadNu(codificar(null))).toThrow(/not data/);
  });

  it('descarta campos fora do formato', () => {
    const d = decodificarPayloadNu(
      codificar({ ...BRUTO, ano: 'N/A', autores: ['N/A', 3], tags: 'x', capaUrl: 'javascript:alert(1)', capaBase64: 'data:text/html,x' })
    );
    expect(d).toMatchObject({ ano: null, autores: [], tags: [], capaUrl: null, capaBase64: null });
  });
});

describe('interpretarStatusNu', () => {
  it.each([
    [BRUTO.status, 'Completed', '127 Ch, Main Story 101 Ch, Side Stories 26 Ch'],
    [['121 Chapters (Completed)'], 'Completed', '121 Chapters'],
    [['3 Volumes', '200 Chapters (Ongoing)'], 'Ongoing', '3 Volumes, 200 Chapters'],
    [['Hiatus'], 'Hiatus', null],
    [['50 Chapters'], null, '50 Chapters'],
    [[], null, null],
  ])('%j', (linhas, status, detalhe) => {
    expect(interpretarStatusNu(linhas)).toEqual({ status, detalhe });
  });
});

describe('separarNomes', () => {
  it('junta as duas escritas da mesma pessoa e mantém a original quando é a única', () => {
    expect(separarNomes(['Monstera', '몬스테라'])).toEqual({ usados: ['Monstera (몬스테라)'], outros: [], sugestao: null });
    expect(separarNomes(['이은비'])).toEqual({ usados: ['이은비'], outros: [], sugestao: null });
  });

  it('liga cada pessoa ao seu nome, em qualquer ordem', () => {
    expect(separarNomes(['솔체', 'Kim Roah', '김로아', 'Solche', 'Plutus']).usados).toEqual(['Kim Roah (김로아)', 'Solche (솔체)', 'Plutus']);
  });

  it('não junta sem ter certeza, só sugere quando sobra um par', () => {
    expect(separarNomes(['Dry Fish Girl', '건어물녀'])).toEqual({
      usados: ['Dry Fish Girl'],
      outros: ['건어물녀'],
      sugestao: ['Dry Fish Girl (건어물녀)'],
    });
    expect(separarNomes(['Team Twinkle', 'Dry Fish Girl', '건어물녀'])).toMatchObject({ outros: ['건어물녀'], sugestao: null });
  });
});

describe('juntarTitulos', () => {
  it('junta tudo sem repetir, com os da obra primeiro e marcados', () => {
    const opcoes = juntarTitulos([nu.titulo, ...nu.associados], obra({ titulo: 'Grant me your grace', titulos_alternativos: ['Graça'] }));
    expect(opcoes.map((o) => [o.titulo, o.daObra, o.marcado])).toEqual([
      ['Grant me your grace', true, true],
      ['Graça', true, true],
      ['Grant Me Grace', false, true],
      ['Please give me grace', false, true],
      ['은총을 허락하소서', false, false],
    ]);
  });
});

describe('encontrarDestinoNu', () => {
  const porTitulo = obra({ id: 'titulo', titulo: 'Grant me Your Grace' });
  const porLink = obra({ id: 'link', novelupdates_url: 'http://novelupdates.com/series/Grant-Me-Grace?x=1' });
  const manhwa = obra({ id: 'manhwa', tipo: 'Manhwa', titulo: 'Grant Me Grace' });

  it('prefere o link ao título', () => {
    expect(encontrarDestinoNu([porTitulo, porLink], nu)).toMatchObject({ novel: { id: 'link' }, motivo: 'link' });
    expect(encontrarDestinoNu([porTitulo], nu)).toMatchObject({ novel: { id: 'titulo' }, motivo: 'titulo' });
  });

  it('nunca atualiza a adaptação: oferece vincular', () => {
    expect(encontrarDestinoNu([manhwa], nu)).toMatchObject({ novel: null, motivo: null, adaptacao: { id: 'manhwa' } });
    expect(encontrarDestinoNu([{ ...manhwa, obra_vinculada_id: 'y' }], nu).adaptacao).toBeNull();
    expect(encontrarDestinoNu([manhwa, porTitulo], nu)).toMatchObject({ novel: { id: 'titulo' }, adaptacao: null });
  });

  it('não casa títulos em coreano diferentes entre si', () => {
    expect(encontrarDestinoNu([obra({ titulo: '다른 제목' })], nu).novel).toBeNull();
  });
});

describe('favorito', () => {
  it('gera um javascript: válido apontando para o app', () => {
    const codigo = montarFavoritoNovelUpdates('https://exemplo.test/app/');
    expect(codigo).toMatch(/^javascript:/);
    const fonte = decodeURIComponent(codigo.slice('javascript:'.length));
    expect(fonte).toContain("'https://exemplo.test/app/importar-novel#d='");
    expect(fonte).not.toContain('__APP_URL__');
    expect(() => new Function(fonte)).not.toThrow();
  });

  it('reconhece só páginas de série', () => {
    expect(slugSerieNu('https://www.novelupdates.com/genre/drama/')).toBeNull();
    expect(slugSerieNu('nada')).toBeNull();
  });
});
