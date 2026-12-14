import { describe, expect, it } from 'vitest';
import {
  capitulosAtrasados,
  familiaDeTipo,
  livreSeDiferente,
  percentualLido,
  temNovoCapitulo,
  ultimoLivreDaObra,
} from './obra';
import type { Obra } from '../types';

function obraFake(parcial: Partial<Obra>): Obra {
  return {
    id: 'x',
    tipo: null,
    titulo: 'Obra de teste',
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
    ...parcial,
  };
}

describe('familiaDeTipo', () => {
  it('agrupa Manga/Manhwa/Manhua na família manga', () => {
    expect(familiaDeTipo('Manga')).toBe('manga');
    expect(familiaDeTipo('Manhwa')).toBe('manga');
    expect(familiaDeTipo('Manhua')).toBe('manga');
  });

  it('Novel vira novel, e null fica indefinido', () => {
    expect(familiaDeTipo('Novel')).toBe('novel');
    expect(familiaDeTipo(null)).toBeNull();
  });
});

describe('temNovoCapitulo', () => {
  it('true quando o scraper confirmou capítulo maior que o lido', () => {
    expect(
      temNovoCapitulo(obraFake({ ultimo_capitulo_via_scraper: true, ultimo_capitulo_lancado: 12, capitulo_atual: 10 }))
    ).toBe(true);
  });

  it('false quando o valor não veio do scraper', () => {
    expect(
      temNovoCapitulo(obraFake({ ultimo_capitulo_via_scraper: false, ultimo_capitulo_lancado: 12, capitulo_atual: 10 }))
    ).toBe(false);
  });

  it('false quando está em dia ou faltam dados', () => {
    expect(
      temNovoCapitulo(obraFake({ ultimo_capitulo_via_scraper: true, ultimo_capitulo_lancado: 10, capitulo_atual: 10 }))
    ).toBe(false);
    expect(
      temNovoCapitulo(obraFake({ ultimo_capitulo_via_scraper: true, ultimo_capitulo_lancado: null, capitulo_atual: 10 }))
    ).toBe(false);
    expect(
      temNovoCapitulo(obraFake({ ultimo_capitulo_via_scraper: true, ultimo_capitulo_lancado: 12, capitulo_atual: null }))
    ).toBe(false);
  });
});

describe('capitulosAtrasados', () => {
  it('conta capítulos não lidos, com mínimo em zero', () => {
    expect(capitulosAtrasados(obraFake({ ultimo_capitulo_lancado: 15, capitulo_atual: 10 }))).toBe(5);
    expect(capitulosAtrasados(obraFake({ ultimo_capitulo_lancado: 10, capitulo_atual: 15 }))).toBe(0);
    expect(capitulosAtrasados(obraFake({ ultimo_capitulo_lancado: null, capitulo_atual: 10 }))).toBe(0);
  });
});

describe('percentualLido', () => {
  it('null quando não há ultimo_capitulo_lancado (a barra não aparece)', () => {
    expect(percentualLido(obraFake({ ultimo_capitulo_lancado: null, capitulo_atual: 10 }))).toBeNull();
    expect(percentualLido(obraFake({ ultimo_capitulo_lancado: 0, capitulo_atual: 10 }))).toBeNull();
  });

  it('calcula o percentual normal pra status_leitura diferente de Finished', () => {
    expect(percentualLido(obraFake({ status_leitura: 'Reading', ultimo_capitulo_lancado: 20, capitulo_atual: 10 }))).toBe(50);
    expect(percentualLido(obraFake({ status_leitura: 'Reading', ultimo_capitulo_lancado: 20, capitulo_atual: null }))).toBe(0);
  });

  it('Finished sempre fica em 100%, mesmo com capitulo_atual bem abaixo do último lançado', () => {
    expect(percentualLido(obraFake({ status_leitura: 'Finished', ultimo_capitulo_lancado: 179, capitulo_atual: 1 }))).toBe(100);
    expect(percentualLido(obraFake({ status_leitura: 'Finished', ultimo_capitulo_lancado: 179, capitulo_atual: null }))).toBe(100);
  });

  it('Finished não passa de 100% mesmo se capitulo_atual for maior que o último lançado', () => {
    expect(percentualLido(obraFake({ status_leitura: 'Finished', ultimo_capitulo_lancado: 100, capitulo_atual: 500 }))).toBe(100);
  });

  it('sem Finished, ainda respeita o teto de 100% (não passa de 100 mesmo lendo além do último detectado)', () => {
    expect(percentualLido(obraFake({ status_leitura: 'Reading', ultimo_capitulo_lancado: 100, capitulo_atual: 500 }))).toBe(100);
  });
});

describe('último capítulo livre', () => {
  it('usa o maior livre entre as fontes, sem passar do lançado', () => {
    const fontes = [
      { ultimo_capitulo_detectado: 120, ultimo_capitulo_livre_detectado: 50 }, // tapas, pago depois do 50
      { ultimo_capitulo_detectado: 100, ultimo_capitulo_livre_detectado: 100 }, // scan sem paywall
    ];
    expect(ultimoLivreDaObra(fontes)).toBe(100);
  });

  it('fonte sem livre gravado conta o detectado (número manual ou anterior à migration)', () => {
    expect(ultimoLivreDaObra([{ ultimo_capitulo_detectado: 30, ultimo_capitulo_livre_detectado: null }])).toBe(30);
    expect(ultimoLivreDaObra([])).toBeNull();
  });

  it('só mostra o livre quando ele é menor que o lançado', () => {
    expect(livreSeDiferente(416, 318)).toBe(318);
    expect(livreSeDiferente(416, 416)).toBeNull();
    expect(livreSeDiferente(416, null)).toBeNull();
    expect(livreSeDiferente(null, 3)).toBeNull();
  });
});
