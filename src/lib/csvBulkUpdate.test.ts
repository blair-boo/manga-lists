import { describe, expect, it } from 'vitest';
import {
  buildUpdatePayload,
  obrasParaCsv,
  parseArquivoObras,
  parseCsvFile,
  sourcesDaLinha,
  unirArrays,
} from './csvBulkUpdate';
import type { Fonte, Obra } from '../types';

describe('sourcesDaLinha', () => {
  it('nenhuma das três colunas presente retorna undefined (não mexe nas fontes)', () => {
    expect(sourcesDaLinha({ id: '1' })).toBeUndefined();
  });

  it('coluna sources presente e vazia retorna array vazio (limpa)', () => {
    expect(sourcesDaLinha({ id: '1', sources: '' })).toEqual([]);
  });

  it('separa por ; e ignora espaços', () => {
    expect(sourcesDaLinha({ sources: 'https://a.com/x; https://b.com/y' })).toEqual([
      'https://a.com/x',
      'https://b.com/y',
    ]);
  });

  it('colapsa URLs duplicadas dentro da mesma coluna', () => {
    expect(sourcesDaLinha({ sources: 'https://a.com/x; https://a.com/x' })).toEqual(['https://a.com/x']);
  });

  it('une as três colunas (sources, comix, official_sources) numa lista só', () => {
    expect(
      sourcesDaLinha({
        sources: 'https://a.com/x',
        comix: 'https://comix.to/y',
        official_sources: 'https://manta.net/z',
      })
    ).toEqual(['https://a.com/x', 'https://comix.to/y', 'https://manta.net/z']);
  });

  it('colapsa URL duplicada entre colunas diferentes', () => {
    expect(sourcesDaLinha({ sources: 'https://a.com/x', comix: 'https://a.com/x' })).toEqual(['https://a.com/x']);
  });

  it('só comix presente no cabeçalho já ativa a reconciliação (as outras contam como vazias)', () => {
    expect(sourcesDaLinha({ comix: 'https://comix.to/y' })).toEqual(['https://comix.to/y']);
  });
});

describe('parseCsvFile', () => {
  it('lê o cabeçalho e as linhas, pulando linhas vazias', () => {
    const { linhas, linhasComProblema } = parseCsvFile(
      'id,titulo,autor\n1,Solo Leveling,Chugong\n\n2,Omniscient Reader,singNsong\n'
    );
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatchObject({ id: '1', titulo: 'Solo Leveling', autor: 'Chugong' });
    expect(linhas[1]).toMatchObject({ id: '2', titulo: 'Omniscient Reader' });
    expect(linhasComProblema).toBe(0);
  });

  it('reporta linha com campos a mais (ex.: vírgula não citada num timestamp reformatado)', () => {
    // atualizado_em reformatado por planilha com vírgula sem aspas quebra o
    // alinhamento dessa linha; id/titulo/autor (antes do ponto de quebra)
    // ainda são lidos normalmente.
    const csv =
      'id,titulo,autor,criado_em,atualizado_em\n' +
      'abc-123,Solo Leveling,Chugong,7/12/2026 6:51:32 PM,7/23/2026, 8:30:10 PM\n' +
      'def-456,Omniscient Reader,singNsong,7/12/2026 6:51:32 PM,7/23/2026 8:31:00 PM\n';
    const { linhas, linhasComProblema } = parseCsvFile(csv);
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatchObject({ id: 'abc-123', titulo: 'Solo Leveling', autor: 'Chugong' });
    expect(linhasComProblema).toBe(1);
  });
});

describe('buildUpdatePayload', () => {
  it('coluna ausente do CSV não entra no payload (não mexe)', () => {
    const payload = buildUpdatePayload({ id: '1', titulo: 'X' });
    expect(payload).toEqual({});
  });

  it('coluna presente porém vazia limpa o campo (null)', () => {
    const payload = buildUpdatePayload({ id: '1', titulo: 'X', autor: '', score: '', tags: '' });
    expect(payload).toEqual({ autor: null, score: null, tags: null });
  });

  it('preenche texto e número quando presentes', () => {
    const payload = buildUpdatePayload({ id: '1', autor: 'Chugong', score: '5', capitulo_atual: '12.5' });
    expect(payload).toEqual({ autor: 'Chugong', score: 5, capitulo_atual: 12.5 });
  });

  it('lê a coluna "notes" pro campo observacoes', () => {
    expect(buildUpdatePayload({ notes: 'Reler quando sair o volume 3' })).toEqual({
      observacoes: 'Reler quando sair o volume 3',
    });
    expect(buildUpdatePayload({ notes: '' })).toEqual({ observacoes: null });
  });

  it('coluna "observacoes" (nome antigo) não é reconhecida — só "notes"', () => {
    expect(buildUpdatePayload({ observacoes: 'texto' })).toEqual({});
  });

  it('atualiza novelupdates_url e classificacao', () => {
    const payload = buildUpdatePayload({
      novelupdates_url: 'https://www.novelupdates.com/series/solo-leveling/',
      classificacao: 'R-18',
    });
    expect(payload).toEqual({
      novelupdates_url: 'https://www.novelupdates.com/series/solo-leveling/',
      classificacao: 'R-18',
    });
  });

  it('limpa novelupdates_url quando a célula vem vazia', () => {
    expect(buildUpdatePayload({ novelupdates_url: '' })).toEqual({ novelupdates_url: null });
  });

  it('booleanos: presente vira true/false, vazio vira false', () => {
    expect(buildUpdatePayload({ nostalgic: 'true', fim_de_temporada: 'false' })).toEqual({
      nostalgic: true,
      fim_de_temporada: false,
    });
    expect(buildUpdatePayload({ nostalgic: '' })).toEqual({ nostalgic: false });
  });

  it('ignora a coluna pdf de planilhas exportadas antes de ela sair do app', () => {
    expect(buildUpdatePayload({ pdf: 'true' })).toEqual({});
  });

  it('número inválido é ignorado (não limpa)', () => {
    expect(buildUpdatePayload({ score: 'abc' })).toEqual({});
  });

  it('coluna status_publicacao presente trava status_publicacao_manual (mesma célula vazia ou preenchida)', () => {
    expect(buildUpdatePayload({ status_publicacao: 'Hiatus' })).toEqual({
      status_publicacao: 'Hiatus',
      status_publicacao_manual: true,
    });
    expect(buildUpdatePayload({ status_publicacao: '' })).toEqual({
      status_publicacao: null,
      status_publicacao_manual: true,
    });
  });

  it('status_publicacao ausente do CSV não mexe na trava manual', () => {
    expect(buildUpdatePayload({ autor: 'Chugong' })).toEqual({ autor: 'Chugong' });
  });

  it('arrays separados por ;', () => {
    const payload = buildUpdatePayload({ generos: 'Action; Fantasy;Drama' });
    expect(payload.generos).toEqual(['Action', 'Fantasy', 'Drama']);
  });

  it('arrays no formato {a,b} do Postgres', () => {
    const payload = buildUpdatePayload({ tags: '{isekai, cultivo}' });
    expect(payload.tags).toEqual(['isekai', 'cultivo']);
  });

  it('arrays no formato JSON', () => {
    const payload = buildUpdatePayload({ titulos_alternativos: '["Na Honjaman Level Up", "俺だけレベルアップな件"]' });
    expect(payload.titulos_alternativos).toEqual(['Na Honjaman Level Up', '俺だけレベルアップな件']);
  });
});

describe('unirArrays', () => {
  it('soma valores novos sem duplicar, preservando a ordem do atual primeiro', () => {
    expect(unirArrays(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('atual nulo/ausente vira só os valores novos', () => {
    expect(unirArrays(null, ['x'])).toEqual(['x']);
    expect(unirArrays(undefined, ['x'])).toEqual(['x']);
  });
});

describe('buildUpdatePayload — modo complementar (Modo 2)', () => {
  it('célula vazia não mexe no campo (em vez de limpar)', () => {
    expect(buildUpdatePayload({ autor: '', score: '', tags: '' }, 'complementar')).toEqual({});
  });

  it('célula com valor sobrescreve campo texto/número normalmente', () => {
    expect(buildUpdatePayload({ autor: 'Chugong', score: '5' }, 'complementar')).toEqual({ autor: 'Chugong', score: 5 });
  });

  it('campo array une com o valor atual da obra em vez de substituir', () => {
    const obraAtual = { generos: ['Action'], tags: null, titulos_alternativos: null };
    const payload = buildUpdatePayload({ generos: 'Fantasy; Action' }, 'complementar', obraAtual);
    expect(payload.generos).toEqual(['Action', 'Fantasy']);
  });

  it('sem obraAtual, campo array vira só os valores novos', () => {
    const payload = buildUpdatePayload({ tags: 'isekai' }, 'complementar');
    expect(payload.tags).toEqual(['isekai']);
  });

  it('status_publicacao só trava a edição manual quando vem com valor (célula vazia não mexe em nada)', () => {
    expect(buildUpdatePayload({ status_publicacao: '' }, 'complementar')).toEqual({});
    expect(buildUpdatePayload({ status_publicacao: 'Hiatus' }, 'complementar')).toEqual({
      status_publicacao: 'Hiatus',
      status_publicacao_manual: true,
    });
  });
});

describe('obrasParaCsv', () => {
  const obra: Obra = {
    id: 'abc-123',
    tipo: 'Manga',
    titulo: 'Solo Leveling',
    titulos_alternativos: ['Na Honjaman Level Up'],
    autor: 'Chugong',
    artistas: null,
    capa_url: null,
    capitulo_atual: 110,
    status_leitura: 'Reading',
    status_publicacao: 'Ongoing',
    status_publicacao_manual: true,
    fim_de_temporada: false,
    ultimo_capitulo_lancado: 179,
    ultimo_capitulo_via_scraper: true,
    score: 5,
    generos: ['Action', 'Fantasy'],
    tags: null,
    observacoes: 'Reler depois do anime',
    obra_vinculada_id: null,
    classificacao: 'R-18',
    novelupdates_url: 'https://www.novelupdates.com/series/solo-leveling/',
    anilist_url: null,
    myanimelist_url: null,
    mangaupdates_url: null,
    mangadex_url: null,
    mangabaka_url: null,
    favorito: false,
    nostalgic: false,
    criado_em: '2026-01-01T00:00:00Z',
    atualizado_em: '2026-01-01T00:00:00Z',
  };

  it('gera CSV que o buildUpdatePayload lê de volta (round-trip)', () => {
    const csv = obrasParaCsv([obra]);
    const { linhas } = parseCsvFile(csv);
    const [linha] = linhas;
    expect(linha.id).toBe('abc-123');
    expect(linha.titulo).toBe('Solo Leveling');
    expect(linha.notes).toBe('Reler depois do anime');
    expect(linha.observacoes).toBeUndefined();

    const payload = buildUpdatePayload(linha);
    expect(payload.autor).toBe('Chugong');
    expect(payload.score).toBe(5);
    expect(payload.observacoes).toBe('Reler depois do anime');
    expect(payload.generos).toEqual(['Action', 'Fantasy']);
    expect(payload.titulos_alternativos).toEqual(['Na Honjaman Level Up']);
    expect(payload.classificacao).toBe('R-18');
    expect(payload.novelupdates_url).toBe('https://www.novelupdates.com/series/solo-leveling/');
    expect(payload.ultimo_capitulo_via_scraper).toBe(true);
    expect(payload.ultimo_capitulo_lancado).toBe(179);
    // tags null no banco → coluna presente e vazia no CSV → volta como null (limpa)
    expect(payload.tags).toBeNull();
  });

  it('coluna sources lista as URLs de fontes genéricas, separadas por ;', () => {
    const fontesPorObra = new Map<string, Fonte[]>([
      [
        'abc-123',
        [
          { url: 'https://ezmanga.org/solo-leveling' } as Fonte,
          { url: 'https://nyxscans.com/solo-leveling' } as Fonte,
        ],
      ],
    ]);
    const csv = obrasParaCsv([obra], fontesPorObra);
    const { linhas } = parseCsvFile(csv);
    expect(linhas[0].sources).toBe('https://ezmanga.org/solo-leveling; https://nyxscans.com/solo-leveling');
    expect(linhas[0].comix).toBe('');
    expect(linhas[0].official_sources).toBe('');
  });

  it('separa comix.to na coluna comix e os sites licenciados em official_sources', () => {
    const fontesPorObra = new Map<string, Fonte[]>([
      [
        'abc-123',
        [
          { url: 'https://comix.to/solo-leveling' } as Fonte,
          { url: 'https://ezmanga.org/solo-leveling' } as Fonte,
          { url: 'https://manta.net/solo-leveling' } as Fonte,
          { url: 'https://www.webtoons.com/en/action/solo-leveling' } as Fonte,
          { url: 'https://tappytoon.com/solo-leveling' } as Fonte,
          { url: 'https://tapas.io/solo-leveling' } as Fonte,
          { url: 'https://www.lezhinus.com/en/solo-leveling' } as Fonte,
        ],
      ],
    ]);
    const csv = obrasParaCsv([obra], fontesPorObra);
    const { linhas } = parseCsvFile(csv);
    expect(linhas[0].comix).toBe('https://comix.to/solo-leveling');
    expect(linhas[0].sources).toBe('https://ezmanga.org/solo-leveling');
    expect(linhas[0].official_sources).toBe(
      'https://manta.net/solo-leveling; https://www.webtoons.com/en/action/solo-leveling; ' +
        'https://tappytoon.com/solo-leveling; https://tapas.io/solo-leveling; https://www.lezhinus.com/en/solo-leveling'
    );
  });

  it('sem fontesPorObra, as três colunas de fontes saem vazias', () => {
    const csv = obrasParaCsv([obra]);
    const { linhas } = parseCsvFile(csv);
    expect(linhas[0].sources).toBe('');
    expect(linhas[0].comix).toBe('');
    expect(linhas[0].official_sources).toBe('');
  });
});

describe('parseArquivoObras (CSV)', () => {
  it('cai no mesmo parser que parseCsvFile pra arquivo .csv', async () => {
    const file = new File(['id,titulo\n1,Solo Leveling\n'], 'obras.csv', { type: 'text/csv' });
    const resultado = await parseArquivoObras(file);
    expect(resultado.linhas).toEqual([{ id: '1', titulo: 'Solo Leveling' }]);
    expect(resultado.linhasComProblema).toBe(0);
  });
});

describe('parseArquivoObras (XLSX)', () => {
  it('lê a primeira aba com o mesmo casamento de cabeçalho do CSV, incluindo as três colunas de fontes', async () => {
    const XLSX = await import('xlsx');
    const planilha = XLSX.utils.aoa_to_sheet([
      ['id', 'titulo', 'score', 'sources', 'comix', 'official_sources'],
      ['abc-123', 'Solo Leveling', 5, 'https://ezmanga.org/x', 'https://comix.to/x', 'https://manta.net/x'],
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, planilha, 'obras');
    const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const file = new File([buffer], 'obras.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const resultado = await parseArquivoObras(file);
    expect(resultado.linhas).toEqual([
      {
        id: 'abc-123',
        titulo: 'Solo Leveling',
        score: '5',
        sources: 'https://ezmanga.org/x',
        comix: 'https://comix.to/x',
        official_sources: 'https://manta.net/x',
      },
    ]);
    expect(resultado.linhasComProblema).toBe(0);

    const payload = buildUpdatePayload(resultado.linhas[0]);
    expect(payload.score).toBe(5);
    expect(sourcesDaLinha(resultado.linhas[0])).toEqual([
      'https://ezmanga.org/x',
      'https://comix.to/x',
      'https://manta.net/x',
    ]);
  });
});
