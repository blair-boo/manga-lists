import { describe, expect, it } from 'vitest';
import { FILTROS_PADRAO, obrasFiltradasOrdenadas, type FiltrosSalvos } from './filtrosLista';
import type { Fonte, Obra } from '../types';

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
    favorito: false,
    nostalgic: false,
    criado_em: '2026-01-01T00:00:00Z',
    atualizado_em: '2026-01-01T00:00:00Z',
    ...parcial,
  };
}

const semFontes = new Map<string, Fonte[]>();

describe('obrasFiltradasOrdenadas', () => {
  it('sem filtro nenhum, ordena por título', () => {
    const obras = [obraFake({ id: '1', titulo: 'Zeta' }), obraFake({ id: '2', titulo: 'Alfa' })];
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, FILTROS_PADRAO, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2', '1']);
  });

  it('busca por título bate título e títulos alternativos', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'One Piece' }),
      obraFake({ id: '2', titulo: 'Outro', titulos_alternativos: ['One Piece Colored'] }),
      obraFake({ id: '3', titulo: 'Sem relação' }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, busca: 'one piece' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id).sort()).toEqual(['1', '2']);
  });

  it('filtroNovel em "incluir" só mostra Novel; Manga/Manhwa/Manhua contam como manga', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', tipo: 'Manga' }),
      obraFake({ id: '2', titulo: 'B', tipo: 'Manhwa' }),
      obraFake({ id: '3', titulo: 'C', tipo: 'Manhua' }),
      obraFake({ id: '4', titulo: 'D', tipo: 'Novel' }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroNovel: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['4']);
  });

  it('filtroKindle: a data preenchida é a marca, e obra antiga sem o campo conta como desmarcada', () => {
    const obras = [obraFake({ id: '1', titulo: 'A', kindle_em: '2026-01-01T00:00:00Z' }), obraFake({ id: '2', titulo: 'B' })];
    const ids = (filtroKindle: 'incluir' | 'excluir') =>
      obrasFiltradasOrdenadas(obras, semFontes, { ...FILTROS_PADRAO, filtroKindle }, 'titulo').map((o) => o.id);
    expect(ids('incluir')).toEqual(['1']);
    expect(ids('excluir')).toEqual(['2']);
  });

  it('filtroEpub: separado do Kindle, vale a lista nova e a cópia antiga', () => {
    const epub = { id: 'e', path: 'p', publisher: null, volume: null, primeiro: null, ultimo: null, gerado_em: null, tamanho: null };
    const obras = [
      obraFake({ id: '1', titulo: 'A', epubs: [epub] }),
      obraFake({ id: '2', titulo: 'B', epub_path: 'p' }),
      obraFake({ id: '3', titulo: 'C', epubs: [], kindle_em: '2026-01-01T00:00:00Z' }),
    ];
    const ids = (filtroEpub: 'incluir' | 'excluir') =>
      obrasFiltradasOrdenadas(obras, semFontes, { ...FILTROS_PADRAO, filtroEpub }, 'titulo').map((o) => o.id);
    expect(ids('incluir')).toEqual(['1', '2']);
    expect(ids('excluir')).toEqual(['3']);
  });

  it('filtroNostalgic: incluir só mostra marcadas, excluir esconde as marcadas', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', nostalgic: true }),
      obraFake({ id: '2', titulo: 'B', nostalgic: false }),
    ];
    const incluir: FiltrosSalvos = { ...FILTROS_PADRAO, filtroNostalgic: 'incluir' };
    expect(obrasFiltradasOrdenadas(obras, semFontes, incluir, 'titulo').map((o) => o.id)).toEqual(['1']);
    const excluir: FiltrosSalvos = { ...FILTROS_PADRAO, filtroNostalgic: 'excluir' };
    expect(obrasFiltradasOrdenadas(obras, semFontes, excluir, 'titulo').map((o) => o.id)).toEqual(['2']);
  });

  it('filtroUnsourced em "excluir" some com quem não tem fonte', () => {
    const obras = [obraFake({ id: '1', titulo: 'A' }), obraFake({ id: '2', titulo: 'B' })];
    const fontesPorObra = new Map<string, Fonte[]>([
      [
        '1',
        [
          {
            id: 'f1',
            obra_id: '1',
            site: 'site',
            url: 'https://site.com',
            ultimo_capitulo_detectado: null,
            atualizado_por_scraper: false,
            confiavel: true,
            status_aprovacao: 'aprovado',
            descoberta_automaticamente: false,
            ultima_verificacao: null,
            tipo_detectado: null,
            tipo_manual: false,
            ordem: 0,
            criado_em: '2026-01-01T00:00:00Z',
          },
        ],
      ],
    ]);
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroUnsourced: 'excluir' };
    const resultado = obrasFiltradasOrdenadas(obras, fontesPorObra, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['1']);
  });

  it('filtroSemCapa em "incluir" só mostra obras sem capa', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', capa_url: 'https://img/a.jpg' }),
      obraFake({ id: '2', titulo: 'B', capa_url: null }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemCapa: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('filtroSemCapa em "excluir" some com quem não tem capa', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', capa_url: 'https://img/a.jpg' }),
      obraFake({ id: '2', titulo: 'B', capa_url: null }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemCapa: 'excluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['1']);
  });

  it('capa como string vazia conta como sem capa', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', capa_url: 'https://img/a.jpg' }),
      obraFake({ id: '2', titulo: 'B', capa_url: '' }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemCapa: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('filtroSemNu em "incluir" só mostra obras sem novelupdates_url', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', novelupdates_url: 'https://novelupdates.com/a' }),
      obraFake({ id: '2', titulo: 'B', novelupdates_url: null }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemNu: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('novelupdates_url undefined (registro legado) conta como sem link', () => {
    const obras = [
      obraFake({ id: '1', titulo: 'A', novelupdates_url: 'https://novelupdates.com/a' }),
      obraFake({ id: '2', titulo: 'B', novelupdates_url: undefined as unknown as null }),
    ];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemNu: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('filtroSemNota em "incluir" só mostra obras sem nota', () => {
    const obras = [obraFake({ id: '1', titulo: 'A', score: 4 }), obraFake({ id: '2', titulo: 'B', score: null })];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemNota: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('filtroSemNota em "excluir" some com quem não tem nota', () => {
    const obras = [obraFake({ id: '1', titulo: 'A', score: 4 }), obraFake({ id: '2', titulo: 'B', score: null })];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemNota: 'excluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['1']);
  });

  it('nota 0 não conta como ausente', () => {
    const obras = [obraFake({ id: '1', titulo: 'A', score: 0 }), obraFake({ id: '2', titulo: 'B', score: null })];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemNota: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('filtroSemTipo em "incluir" só mostra obras sem tipo', () => {
    const obras = [obraFake({ id: '1', titulo: 'A', tipo: 'Manga' }), obraFake({ id: '2', titulo: 'B', tipo: null })];
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroSemTipo: 'incluir' };
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, filtros, 'titulo');
    expect(resultado.map((o) => o.id)).toEqual(['2']);
  });

  it('obraFixada passa direto mesmo falhando o filtro ativo', () => {
    const obras = [obraFake({ id: '1', titulo: 'A' }), obraFake({ id: '2', titulo: 'B' })];
    const comFonte = new Map<string, Fonte[]>([
      ['1', [{ id: 'f1' } as Fonte]],
      ['2', [{ id: 'f2' } as Fonte]],
    ]);
    const filtros: FiltrosSalvos = { ...FILTROS_PADRAO, filtroUnsourced: 'incluir' };
    // Sem obraFixada, nenhuma obra tem fonte "faltando" -> nenhuma bate o filtro.
    expect(obrasFiltradasOrdenadas(obras, comFonte, filtros, 'titulo').map((o) => o.id)).toEqual([]);
    // Com '1' fixada, ela aparece mesmo tendo ganhado uma fonte (deixou de bater "Unsourced").
    expect(obrasFiltradasOrdenadas(obras, comFonte, filtros, 'titulo', '1').map((o) => o.id)).toEqual(['1']);
  });

  it('obraFixada inexistente na lista não quebra nem aparece do nada', () => {
    const obras = [obraFake({ id: '1', titulo: 'A' })];
    const resultado = obrasFiltradasOrdenadas(obras, semFontes, FILTROS_PADRAO, 'titulo', 'nao-existe');
    expect(resultado.map((o) => o.id)).toEqual(['1']);
  });
});
