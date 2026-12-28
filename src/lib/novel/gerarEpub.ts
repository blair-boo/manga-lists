// Import estático de propósito: um chunk separado muda de nome a cada deploy, e
// uma tela aberta antes dele falharia ao gerar, com tudo já preenchido.
import JSZip from 'jszip';
import type { CapituloNovel } from './lerTxt';
import { SEPARADOR_PADRAO } from './separadores';

/**
 * EPUB das novels, no modelo aprovado (ebook_template_novels): capa, folha de
 * rosto, dados com sinopse, sumário clicável e um arquivo por capítulo. Sem
 * fonte fixa: a letra é a escolhida no leitor. O cabeçalho com o nome do livro
 * e o número da página também são do leitor, um EPUB não tem páginas fixas.
 */

export interface LivroNovel {
  titulo: string;
  titulosAssociados: string[];
  autor: string | null;
  artistas: string | null;
  serie: string | null;
  /** Volume dentro da série; aceita decimal, como 1.5. */
  numeroSerie: number | null;
  ano: number | null;
  status: string | null;
  /** Nome do site de origem, sem link. */
  publisher: string | null;
  sinopse: string | null;
  /** JPEG já no tamanho final (ver prepararCapa). */
  capa: Uint8Array | null;
  capitulos: Pick<CapituloNovel, 'titulo' | 'paragrafos'>[];
  /** Linhas do texto que viram o separador padrão. */
  separadores: ReadonlySet<string>;
  /** Código do idioma do texto. */
  idioma?: string;
}

const CSS = `body { margin: 0 5%; text-align: left; line-height: 1.6; }
p { margin: 0 0 1em; text-indent: 0; text-align: left; }
h1 { line-height: 1.25; }
.capa { margin: 0; padding: 0; text-align: center; }
.capa div { text-align: center; }
.capa img { max-width: 100%; max-height: 100%; }
.rosto { text-align: center; padding-top: 2em; }
.rosto h1 { font-size: 2em; text-align: center; margin: 0 0 0.6em; }
.rosto p { text-align: center; }
.dados h1 { font-size: 1.3em; text-align: center; margin: 1em 0 2.5em; }
.dados p { font-size: 0.8em; line-height: 1.3; margin: 0 0 0.35em; }
.dados h2 { font-size: 0.8em; line-height: 1.3; margin: 0 0 0.3em; }
.sinopse { margin-top: 1em; }
.dados .sinopse p { font-size: 0.7em; }
.sumario h1 { font-size: 1.4em; text-align: center; margin: 1em 0; }
.sumario ol { list-style-type: none; margin: 0; padding: 0; }
.sumario li { font-size: 0.8em; line-height: 1.3; text-align: center; margin: 0 0 0.35em; }
.capitulo h1 { font-size: 1.8em; font-weight: normal; text-align: left; margin: 1em 0 1em; }
.separador { text-align: center; margin: 1.5em 0; }
`;

function xml(texto: string): string {
  return (
    texto
      // Caracteres de controle são proibidos em XML e impediriam o livro de abrir.
      // oxlint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
}

function pagina(titulo: string, idioma: string, classe: string, corpo: string, tipo?: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${idioma}" lang="${idioma}">
<head>
<title>${xml(titulo)}</title>
<link rel="stylesheet" type="text/css" href="estilo.css"/>
</head>
<body class="${classe}"${tipo ? ` epub:type="${tipo}"` : ''}>
${corpo}
</body>
</html>
`;
}

function paragrafos(texto: string): string {
  return texto
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${xml(l)}</p>`)
    .join('\n');
}

function paginaDeDados(livro: LivroNovel): string {
  const campos: [string, string | null][] = [
    ['Associated Names', livro.titulosAssociados.join(', ') || null],
    ['Author(s)', livro.autor],
    ['Artist(s)', livro.artistas],
    ['Series', livro.serie],
    ['Number', livro.numeroSerie === null ? null : String(livro.numeroSerie)],
    ['Year', livro.ano === null ? null : String(livro.ano)],
    ['Status', livro.status],
    ['Publisher', livro.publisher],
  ];
  // Campo sem dado não vira uma linha vazia no livro.
  const linhas = campos.filter(([, valor]) => valor).map(([nome, valor]) => `<p><strong>${nome}:</strong> ${xml(valor!)}</p>`);
  const sinopse = livro.sinopse ? `\n<div class="sinopse">\n<h2>Synopsis</h2>\n${paragrafos(livro.sinopse)}\n</div>` : '';
  return `<h1>${xml(livro.titulo.toUpperCase())}</h1>\n${linhas.join('\n')}${sinopse}`;
}

/** Série no padrão do EPUB 3 e no do Calibre, que outros leitores também usam. Número sem série não tem onde entrar. */
function metadadosDaSerie({ serie, numeroSerie }: LivroNovel): string[] {
  if (!serie) return [];
  const linhas = [
    `<meta property="belongs-to-collection" id="serie">${xml(serie)}</meta>`,
    '<meta refines="#serie" property="collection-type">series</meta>',
    `<meta name="calibre:series" content="${xml(serie)}"/>`,
  ];
  if (numeroSerie !== null) {
    linhas.push(
      `<meta refines="#serie" property="group-position">${numeroSerie}</meta>`,
      `<meta name="calibre:series_index" content="${numeroSerie}"/>`
    );
  }
  return linhas;
}

function paginaDeCapitulo(cap: LivroNovel['capitulos'][number], separadores: ReadonlySet<string>): string {
  const corpo = cap.paragrafos.map((p) =>
    separadores.has(p) ? `<p class="separador">${SEPARADOR_PADRAO}</p>` : `<p>${xml(p)}</p>`
  );
  return [`<h1>${xml(cap.titulo)}</h1>`, ...corpo].join('\n');
}

export async function gerarEpub(livro: LivroNovel): Promise<Blob> {
  const zip = new JSZip();
  const idioma = livro.idioma ?? 'en';
  const uuid = `urn:uuid:${crypto.randomUUID()}`;
  const autor = livro.autor?.trim() || null;

  const digitos = Math.max(3, String(livro.capitulos.length).length);
  const capitulos = livro.capitulos.map((cap, i) => ({
    ...cap,
    id: `capitulo-${String(i + 1).padStart(digitos, '0')}`,
  }));

  // O mimetype precisa ser o primeiro arquivo do zip e sem compressão.
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/livro.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`
  );

  const oebps = zip.folder('OEBPS')!;
  oebps.file('estilo.css', CSS);
  if (livro.capa) {
    oebps.file('capa.jpg', livro.capa);
    oebps.file('capa.xhtml', pagina('Cover', idioma, 'capa', '<div><img src="capa.jpg" alt="Cover"/></div>', 'cover'));
  }
  oebps.file(
    'rosto.xhtml',
    pagina(
      livro.titulo,
      idioma,
      'rosto',
      `<h1>${xml(livro.titulo)}</h1>${autor ? `\n<p>--------</p>\n<p>${xml(autor.toUpperCase())}</p>` : ''}`,
      'titlepage'
    )
  );
  oebps.file('dados.xhtml', pagina(livro.titulo, idioma, 'dados', paginaDeDados(livro)));
  oebps.file(
    'sumario.xhtml',
    pagina(
      'Contents',
      idioma,
      'sumario',
      `<nav epub:type="toc" id="toc">
<h1>Contents</h1>
<ol>
${capitulos.map((c) => `<li><a href="${c.id}.xhtml">${xml(c.titulo)}</a></li>`).join('\n')}
</ol>
</nav>`
    )
  );
  for (const cap of capitulos) {
    oebps.file(`${cap.id}.xhtml`, pagina(cap.titulo, idioma, 'capitulo', paginaDeCapitulo(cap, livro.separadores), 'chapter'));
  }

  // Sumário do EPUB 2, que leitores mais antigos ainda usam.
  oebps.file(
    'toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${uuid}"/></head>
<docTitle><text>${xml(livro.titulo)}</text></docTitle>
<navMap>
${capitulos
  .map(
    (c, i) =>
      `<navPoint id="${c.id}" playOrder="${i + 1}"><navLabel><text>${xml(c.titulo)}</text></navLabel><content src="${c.id}.xhtml"/></navPoint>`
  )
  .join('\n')}
</navMap>
</ncx>
`
  );

  const paginas = [...(livro.capa ? ['capa'] : []), 'rosto', 'dados', 'sumario', ...capitulos.map((c) => c.id)];
  const metadados = [
    `<dc:identifier id="id">${uuid}</dc:identifier>`,
    `<dc:title>${xml(livro.titulo)}</dc:title>`,
    `<dc:language>${idioma}</dc:language>`,
    autor && `<dc:creator>${xml(autor)}</dc:creator>`,
    livro.publisher && `<dc:publisher>${xml(livro.publisher)}</dc:publisher>`,
    livro.ano !== null && `<dc:date>${livro.ano}</dc:date>`,
    livro.sinopse && `<dc:description>${xml(livro.sinopse)}</dc:description>`,
    `<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta>`,
    livro.capa && '<meta name="cover" content="imagem-capa"/>',
    ...metadadosDaSerie(livro),
  ].filter(Boolean);

  oebps.file(
    'livro.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${idioma}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metadados.join('\n')}
</metadata>
<manifest>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="estilo" href="estilo.css" media-type="text/css"/>
${livro.capa ? '<item id="imagem-capa" href="capa.jpg" media-type="image/jpeg" properties="cover-image"/>\n' : ''}${paginas
      .map((p) => `<item id="${p}" href="${p}.xhtml" media-type="application/xhtml+xml"${p === 'sumario' ? ' properties="nav"' : ''}/>`)
      .join('\n')}
</manifest>
<spine toc="ncx">
${paginas.map((p) => `<itemref idref="${p}"/>`).join('\n')}
</spine>
</package>
`
  );

  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  return new Blob([bytes], { type: 'application/epub+zip' });
}
