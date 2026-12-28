import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { gerarEpub, type LivroNovel } from './gerarEpub';

const LIVRO: LivroNovel = {
  titulo: 'Cat & Garden',
  titulosAssociados: ['The Cat', '고양이'],
  autor: 'Ana <A>',
  artistas: null,
  serie: null,
  numeroSerie: null,
  ano: 2024,
  status: 'Completed',
  publisher: 'Readhive',
  sinopse: 'First.\n\nSecond.',
  capa: new Uint8Array([0xff, 0xd8, 0xff]),
  capitulos: [
    { titulo: 'Chapter 1', paragrafos: ['“Hi” & <bye>\u0001', '***', 'End.'] },
    { titulo: 'A Note', paragrafos: ['***.', '***'] },
  ],
  separadores: new Set(['***']),
};

async function abrir(livro: LivroNovel) {
  const blob = await gerarEpub(livro);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const zip = await JSZip.loadAsync(bytes);
  return { bytes, zip, ler: (nome: string) => zip.file(`OEBPS/${nome}`)!.async('string') };
}

describe('gerarEpub', () => {
  it('começa pelo mimetype sem compressão', async () => {
    const { bytes } = await abrir(LIVRO);
    expect(new TextDecoder().decode(bytes.slice(30, 58))).toBe('mimetypeapplication/epub+zip');
  });

  it('segue a ordem do modelo e marca a capa nos metadados', async () => {
    const { ler } = await abrir(LIVRO);
    const opf = await ler('livro.opf');
    expect([...opf.matchAll(/idref="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'capa',
      'rosto',
      'dados',
      'sumario',
      'capitulo-001',
      'capitulo-002',
    ]);
    expect(opf).toContain('properties="cover-image"');
    expect(opf).toContain('<dc:title>Cat &amp; Garden</dc:title>');
    expect(opf).toContain('<dc:creator>Ana &lt;A&gt;</dc:creator>');
  });

  it('põe série e número abaixo de Artist(s) e nos metadados', async () => {
    const { ler } = await abrir({ ...LIVRO, artistas: 'Bia', serie: 'Cats & Co', numeroSerie: 1.5 });
    expect(await ler('dados.xhtml')).toContain(
      '<p><strong>Artist(s):</strong> Bia</p>\n<p><strong>Series:</strong> Cats &amp; Co</p>\n<p><strong>Number:</strong> 1.5</p>\n<p><strong>Year:'
    );
    const opf = await ler('livro.opf');
    expect(opf).toContain('<meta name="calibre:series" content="Cats &amp; Co"/>');
    expect(opf).toContain('<meta name="calibre:series_index" content="1.5"/>');
    expect(opf).toContain('<meta refines="#serie" property="group-position">1.5</meta>');
  });

  it('não mostra nem grava série e número vazios', async () => {
    const { ler } = await abrir(LIVRO);
    expect(await ler('dados.xhtml')).not.toMatch(/Series|Number/);
    expect(await ler('livro.opf')).not.toMatch(/series|collection|group-position/);
  });

  it('centraliza o título da folha de rosto no próprio h1', async () => {
    // Há leitores que alinham todo h1 à esquerda: herdar do body não basta.
    const { ler } = await abrir(LIVRO);
    expect(await ler('estilo.css')).toMatch(/\.rosto h1 \{[^}]*text-align: center/);
  });

  it('mantém todos os parágrafos e troca só os separadores escolhidos', async () => {
    const { ler } = await abrir(LIVRO);
    const cap1 = await ler('capitulo-001.xhtml');
    expect(cap1).toContain('<p>“Hi” &amp; &lt;bye&gt;</p>\n<p class="separador">✦ ✧ ✦</p>\n<p>End.</p>');
    expect(await ler('capitulo-002.xhtml')).toContain('<p>***.</p>\n<p class="separador">');
  });

  it('põe a sinopse inteira na página de dados, em bloco compacto, e nos metadados', async () => {
    const { ler } = await abrir(LIVRO);
    expect(await ler('dados.xhtml')).toContain(
      '<div class="sinopse">\n<h2>Synopsis</h2>\n<p>First.</p>\n<p>Second.</p>\n</div>'
    );
    expect(await ler('livro.opf')).toContain('<dc:description>First.\n\nSecond.</dc:description>');
  });

  it('deixa de fora os campos sem dado e a capa ausente', async () => {
    const { ler, zip } = await abrir({ ...LIVRO, capa: null, sinopse: null });
    const dados = await ler('dados.xhtml');
    expect(dados).toContain('<strong>Associated Names:</strong> The Cat, 고양이');
    expect(dados).not.toMatch(/Artist|Synopsis/);
    expect(zip.file('OEBPS/capa.xhtml')).toBeNull();
    expect(await ler('livro.opf')).not.toContain('capa');
  });

  it('não fixa fonte e liga o sumário a cada capítulo', async () => {
    const { ler } = await abrir(LIVRO);
    expect(await ler('estilo.css')).not.toContain('font-family');
    expect(await ler('sumario.xhtml')).toContain('<a href="capitulo-002.xhtml">A Note</a>');
    expect(await ler('toc.ncx')).toContain('src="capitulo-001.xhtml"');
  });
});
