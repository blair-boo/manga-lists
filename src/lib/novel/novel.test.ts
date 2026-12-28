import { describe, expect, it } from 'vitest';
import { nomeArquivoEpub } from './arquivoEpub';
import { conferirCapitulos, pareceIlegivel } from './conferir';
import { descreverProblema, resumirNumeros } from './descreverProblema';
import { descobrirSite, lerTxtNovel, numeroDoTitulo, type CapituloNovel } from './lerTxt';
import { encontrarSeparadores } from './separadores';

// Textos inventados: o repositório é público e não leva texto de novel.
const IGUAIS = '='.repeat(60);
const FRASE = 'The cat walked to the garden and it was happy that the sun had come out for him.';

function cabecalho(titulo: string, posicao?: number): string[] {
  return [IGUAIS, ...(posicao === undefined ? [] : [`CAPITULO ${posicao}`]), titulo, IGUAIS, ''];
}

function cap(titulo: string, paragrafos = Array<string>(10).fill(`${titulo}: ${FRASE}`), posicao: number | null = null): CapituloNovel {
  return { titulo, numero: numeroDoTitulo(titulo), posicao, linha: 1, paragrafos };
}

const tipos = (caps: CapituloNovel[]) => conferirCapitulos(caps).map((p) => p.tipo);

describe('lerTxtNovel', () => {
  const topo = ['Garden Cat', 'Fonte: https://www.readhive.org/series/1/', IGUAIS, ''];

  it('lê o formato antigo e o revisado com o mesmo resultado', () => {
    const corpo = (comPosicao: boolean) =>
      [
        ...topo,
        ...cabecalho('Chapter 1', comPosicao ? 1 : undefined),
        'One.',
        '',
        'Two.',
        '',
        ...cabecalho('A Note of Gratitude', comPosicao ? 2 : undefined),
        'Thanks.',
      ].join('\n');
    const antigo = lerTxtNovel(corpo(true));
    const revisado = lerTxtNovel(corpo(false));
    expect(antigo).toMatchObject({ titulo: 'Garden Cat', site: 'Readhive', textoInicial: [] });
    expect(antigo.capitulos.map((c) => [c.titulo, c.numero, c.posicao, c.paragrafos])).toEqual([
      ['Chapter 1', 1, 1, ['One.', 'Two.']],
      ['A Note of Gratitude', null, 2, ['Thanks.']],
    ]);
    expect(revisado.capitulos.map((c) => c.paragrafos)).toEqual(antigo.capitulos.map((c) => c.paragrafos));
    expect(revisado.capitulos[0].posicao).toBeNull();
  });

  it('lê o formato novo, com chaves no topo e [SEM TEXTO]', () => {
    const txt = ['Cat: the Return', 'Fonte: https://x.test/a', 'Site: Lunarx', 'Capitulos salvos: 2', IGUAIS, '']
      .concat(cabecalho('Chapter 1', 1), '[SEM TEXTO]', '', cabecalho('Chapter 2', 2), 'Text.')
      .join('\r\n');
    const novel = lerTxtNovel(`\uFEFF${txt}`);
    expect(novel).toMatchObject({ titulo: 'Cat: the Return', site: 'Lunarx', fonte: 'https://x.test/a' });
    expect(novel.capitulos.map((c) => c.paragrafos)).toEqual([[], ['Text.']]);
  });

  it('não confunde capítulo vazio ou de uma linha com cabeçalho', () => {
    const novel = lerTxtNovel([...topo, ...cabecalho('Chapter 1'), ...cabecalho('Chapter 2'), 'Only line.', ...cabecalho('Chapter 3'), 'End.'].join('\n'));
    expect(novel.capitulos.map((c) => [c.titulo, c.paragrafos])).toEqual([
      ['Chapter 1', []],
      ['Chapter 2', ['Only line.']],
      ['Chapter 3', ['End.']],
    ]);
  });

  it('guarda o texto antes do primeiro capítulo e o depois de uma linha de iguais solta', () => {
    const novel = lerTxtNovel([...topo, 'Loose note.', ...cabecalho('Chapter 1'), 'A.', IGUAIS, '', 'B.', 'C.'].join('\n'));
    expect(novel.textoInicial).toEqual(['Loose note.']);
    expect(novel.capitulos[0].paragrafos).toEqual(['A.', 'B.', 'C.']);
  });

  it('arquivo sem capítulos não inventa nenhum', () => {
    expect(lerTxtNovel('Just a text\nwith lines')).toMatchObject({ capitulos: [], textoInicial: ['with lines'] });
    expect(lerTxtNovel('')).toMatchObject({ titulo: null, capitulos: [] });
  });
});

describe('numeroDoTitulo', () => {
  it.each([
    ['Chapter 12', 12],
    ['Chapter 113 – Side Story 2', 113],
    ['Ch. 7.5: Rain', 7.5],
    ['Capítulo 3', 3],
    ['12. Rain', 12],
    ['12', 12],
    ['Side Story 2', null],
    ['100 Days of Rain', null],
    ['Epilogue', null],
  ])('%s', (titulo, numero) => expect(numeroDoTitulo(titulo)).toBe(numero));
});

describe('descobrirSite', () => {
  it('usa a linha Site, depois a fonte, depois o nome do arquivo', () => {
    expect(descobrirSite('Sleepy Translations', 'https://readhive.org', '')).toBe('SleepyTranslations');
    expect(descobrirSite(null, 'https://readhive.org/x', 'A-Lunarx_EN.txt')).toBe('Readhive');
    expect(descobrirSite(null, null, 'Garden_Cat-Lunarx_EN.txt')).toBe('Lunarx');
    expect(descobrirSite(null, null, 'Garden_Cat_Completed_Novellatte.txt')).toBe('Novellatte');
    expect(descobrirSite(null, 'https://www.othersite.com/x', 'a.txt')).toBe('Othersite');
    expect(descobrirSite(null, null, 'a.txt')).toBeNull();
  });
});

describe('conferirCapitulos', () => {
  it('não reclama de um arquivo certo', () => {
    expect(conferirCapitulos([cap('Chapter 1'), cap('Chapter 2'), cap('Chapter 3 – Side Story 1'), cap('Epilogue')])).toEqual([]);
  });

  it('aponta vazio, curto e números que faltam', () => {
    const problemas = conferirCapitulos([cap('Chapter 1'), cap('Chapter 2', []), cap('Chapter 5', ['Soon.']), cap('Chapter 6')]);
    expect(problemas).toEqual([
      { tipo: 'vazio', capitulos: [1] },
      { tipo: 'curto', capitulos: [2] },
      { tipo: 'faltando', capitulos: [1], numeros: [3, 4] },
    ]);
  });

  it('aponta um arquivo que começa no meio da novel', () => {
    expect(conferirCapitulos([cap('Chapter 4'), cap('Chapter 5')])).toEqual([{ tipo: 'faltando', capitulos: [], numeros: [1, 2, 3] }]);
  });

  it('aponta posições puladas no download, mesmo sem número no título', () => {
    const problemas = conferirCapitulos([cap('Rain', undefined, 1), cap('Snow', undefined, 3)]);
    expect(problemas).toEqual([{ tipo: 'falhou', capitulos: [0], numeros: [2] }]);
    // Mesmo buraco na numeração e na posição: um aviso só.
    expect(tipos([cap('Chapter 1', undefined, 1), cap('Chapter 3', undefined, 3)])).toEqual(['faltando']);
  });

  it('aponta repetidos por número e por texto, mas não partes do mesmo capítulo', () => {
    expect(tipos([cap('Chapter 1'), cap('Chapter 1: Rain')])).toEqual(['repetido']);
    expect(tipos([cap('Rain', [FRASE]), cap('Snow', [FRASE])])).toEqual(['repetido']);
    expect(tipos([cap('Chapter 1 (1)'), cap('Chapter 1 (2)'), cap('Chapter 2')])).toEqual([]);
  });

  it('conta cada série em separado e aponta a ordem trocada', () => {
    expect(tipos([cap('Chapter 1'), cap('Chapter 2'), cap('Side Story Chapter 1'), cap('Side Story Chapter 2')])).toEqual([]);
    expect(tipos([cap('Vol 1 Chapter 1'), cap('Vol 1 Chapter 2'), cap('Vol 2 Chapter 1')])).toEqual([]);
    expect(tipos([cap('Chapter 1'), cap('Chapter 3'), cap('Chapter 2')])).toEqual(['fora-de-ordem']);
  });

  it('aponta texto embaralhado, inteiro ou só num trecho', () => {
    const embaralhado = FRASE.replace(/[a-z]/gi, (l) => String.fromCharCode(((l.toLowerCase().charCodeAt(0) - 97 + 7) % 26) + 97));
    expect(tipos([cap('Chapter 1'), cap('Chapter 2', Array(10).fill(embaralhado))])).toEqual(['ilegivel']);
    expect(tipos([cap('Chapter 1'), cap('Chapter 2', [...Array(9).fill(FRASE), embaralhado])])).toEqual(['trecho-ilegivel']);
    expect(pareceIlegivel('\uE001\uE002\uE003 abc')).toBe(true);
    expect(pareceIlegivel('고양이가 정원을 걸었다. '.repeat(50))).toBe(false);
  });
});

describe('encontrarSeparadores', () => {
  it('separa símbolos de pontuação solta e ignora falas', () => {
    const caps = [cap('Chapter 1', ['A.', '✦ ❖ ✦', '“…!”', '.', '***']), cap('Chapter 2', ['✦ ❖ ✦', '1', '…'])];
    expect(encontrarSeparadores(caps).map((c) => [c.texto, c.vezes, c.capitulos, c.sugerido])).toEqual([
      ['✦ ❖ ✦', 2, [0, 1], true],
      ['***', 1, [0], true],
      ['.', 1, [0], false],
      ['…', 1, [1], false],
    ]);
  });
});

describe('textos e nomes', () => {
  it('resume números em faixas e descreve o problema', () => {
    expect(resumirNumeros([3, 4, 5, 9])).toBe('3-5, 9');
    const caps = [cap('Chapter 1'), cap('Chapter 4')];
    expect(conferirCapitulos(caps).map((p) => descreverProblema(p, caps))).toEqual([
      'Missing from the numbering: 2-3, after "Chapter 1" (line 1).',
    ]);
  });

  it('nomeia o EPUB no padrão dos TXTs', () => {
    expect(nomeArquivoEpub('Café & the Cat’s Garden', 'Sleepy Translations')).toBe('Cafe_the_Cats_Garden-SleepyTranslations_EN.epub');
    expect(nomeArquivoEpub('고양이', null)).toBe('Novel_EN.epub');
  });
});
