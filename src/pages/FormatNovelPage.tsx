import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useDialogos } from '../components/Dialogo';
import { EscolhaTitulos } from '../components/EscolhaTitulos';
import { useToast } from '../components/Toast';
import { VinculoObraSelect } from '../components/VinculoObraSelect';
import { db } from '../db/localDb';
import { updateObra, type NovaObra } from '../db/repo';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useListasPorCategoria } from '../hooks/useListas';
import { useUrlDeArquivo } from '../hooks/useUrlDeArquivo';
import { acharEpub, descreverEpub, epubsDaObra, faixaDeCapitulos, guardarEpubNaObra } from '../lib/epubsObra';
import { escolherDuplicata } from '../lib/duplicatas';
import { mensagemDeErro } from '../lib/erros';
import { baixarImagemViaProxy } from '../lib/imageProxy';
import { baixarBlob, lembrarPublisher, listarPublishers, nomeArquivoEpub } from '../lib/novel/arquivoEpub';
import { conferirCapitulos } from '../lib/novel/conferir';
import { descreverProblema } from '../lib/novel/descreverProblema';
import { escolhaInicial, titulosAssociados } from '../lib/novel/escolhaTitulos';
import { gerarEpub } from '../lib/novel/gerarEpub';
import { lerTxtNovel, numeroDoTitulo, type CapituloNovel, type NovelTxt } from '../lib/novel/lerTxt';
import { prepararCapa } from '../lib/novel/prepararCapa';
import { encontrarSeparadores, SEPARADOR_PADRAO } from '../lib/novel/separadores';
import { juntarTitulos } from '../lib/novelUpdatesImport';
import { familiaDeTipo } from '../lib/obra';
import { salvarCamposObra, somenteAlterados } from '../lib/salvarObra';
import type { Obra, StatusPublicacao } from '../types';

const ehNovel = (obra: Obra) => familiaDeTipo(obra.tipo) !== 'manga';

interface Arquivo {
  nome: string;
  novel: NovelTxt;
}

/** Settings > Novels: TXT de uma novel + dados da obra = EPUB no modelo aprovado. */
export function FormatNovelPage() {
  const obras = useLiveQuery(() => db.obras.toArray(), []);
  const [parametros, setParametros] = useSearchParams();
  const [arquivo, setArquivo] = useState<Arquivo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [obraId, setObraId] = useState(parametros.get('obra') ?? '');
  const obra = (obras ?? []).find((o) => o.id === obraId) ?? null;

  async function escolherArquivo(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErro(null);
    try {
      const novel = lerTxtNovel(await file.text(), file.name);
      if (novel.capitulos.length === 0) {
        throw new Error('No chapters found. Each chapter title must be between two lines of equal signs.');
      }
      setArquivo({ nome: file.name, novel });
      if (!obraId && novel.titulo) {
        setObraId(escolherDuplicata((obras ?? []).filter(ehNovel), novel.titulo)?.obra.id ?? '');
      }
    } catch (err) {
      setArquivo(null);
      setErro(mensagemDeErro(err));
    }
  }

  function recomecar() {
    setArquivo(null);
    setObraId('');
    setErro(null);
    // Sem isso, recarregar a página traria a obra anterior de volta.
    setParametros({}, { replace: true });
    window.scrollTo(0, 0);
  }

  return (
    <div className="format-pagina">
      <div className="format-cabecalho">
        <h1>Novels</h1>
        <p className="format-subtitulo">Turn a downloaded .txt novel into an EPUB for the Kindle.</p>
      </div>

      <section className="format-secao">
        <h2>1. Text file</h2>
        <label className="format-upload-label">
          <input type="file" accept=".txt,text/plain" onChange={(e) => void escolherArquivo(e)} hidden />
          <span className="format-upload-botao">{arquivo ? 'Choose another .txt' : 'Choose .txt file'}</span>
        </label>
        {arquivo && (
          <p className="format-arquivo-atual">
            {arquivo.nome}: {arquivo.novel.capitulos.length} chapters
          </p>
        )}
        {erro && <p className="format-erro">{erro}</p>}
      </section>

      <section className="format-secao">
        <h2>2. Work</h2>
        <VinculoObraSelect value={obraId} onChange={setObraId} filtrar={ehNovel} placeholder="Search your novels…" />
        {!obra && (
          <p className="format-subtitulo">
            The book details come from the work. If it is not in your list yet,{' '}
            <Link to="/importar-novel">import it from Novel Updates</Link>. You can also go on without one.
          </p>
        )}
      </section>

      {arquivo && obras && <Livro key={`${arquivo.nome}|${obraId}`} novel={arquivo.novel} obra={obra} aoRecomecar={recomecar} />}
    </div>
  );
}

const OUTRO = '__outro__';

/** Conferência, dados do livro e geração. Recomeça quando o arquivo ou a obra muda. */
function Livro({ novel, obra, aoRecomecar }: { novel: NovelTxt; obra: Obra | null; aoRecomecar: () => void }) {
  const { confirmar } = useDialogos();
  const { mostrarToast } = useToast();
  const opcoesStatus = useListasPorCategoria('status_publicacao');

  // --- Capítulos: o texto solto do começo entra como um capítulo, nunca some ------
  const [capitulos, setCapitulos] = useState<CapituloNovel[]>(() =>
    novel.textoInicial.length > 0
      ? [{ titulo: 'Foreword', numero: null, posicao: null, linha: 1, paragrafos: novel.textoInicial }, ...novel.capitulos]
      : novel.capitulos
  );
  const [excluidos, setExcluidos] = useState<ReadonlySet<number>>(new Set());
  const problemas = useMemo(() => conferirCapitulos(capitulos), [capitulos]);
  const separadores = useMemo(() => encontrarSeparadores(novel.capitulos), [novel]);
  const [trocar, setTrocar] = useState<ReadonlySet<string>>(
    () => new Set(separadores.filter((s) => s.sugerido).map((s) => s.texto))
  );

  // --- Dados do livro -----------------------------------------------------------------
  const titulos = useMemo(() => juntarTitulos(novel.titulo ? [novel.titulo] : [], obra), [novel, obra]);
  const [escolha, setEscolha] = useState(() => escolhaInicial(titulos));
  const [tituloDigitado, setTituloDigitado] = useState('');
  const titulo = escolha.principal || tituloDigitado.trim();
  const [autor, setAutor] = useState(obra?.autor ?? '');
  const [artistas, setArtistas] = useState(obra?.artistas ?? '');
  const guardados = obra ? epubsDaObra(obra) : [];
  const [serie, setSerie] = useState(obra?.serie ?? '');
  const [numeroSerie, setNumeroSerie] = useState(String(guardados[0]?.volume ?? ''));
  const volume = numeroSerie.trim() ? Number(numeroSerie) : null;
  const [ano, setAno] = useState(String(obra?.ano ?? ''));
  const [status, setStatus] = useState<string>(obra?.status_publicacao ?? '');
  const [sinopse, setSinopse] = useState(obra?.sinopse ?? '');
  const [publishers] = useState(() => [...new Set([...listarPublishers(), ...(novel.site ? [novel.site] : [])])]);
  const [publisherLista, setPublisherLista] = useState(novel.site ?? '');
  const [publisherOutro, setPublisherOutro] = useState('');
  const publisher = publisherLista === OUTRO ? publisherOutro.trim() : publisherLista;
  const [atualizarObra, setAtualizarObra] = useState(false);
  const substituido = acharEpub(guardados, { publisher: publisher || null, volume });
  const [gerado, setGerado] = useState<string | null>(null);

  // --- Capa ------------------------------------------------------------------------------
  const [capaArquivo, setCapaArquivo] = useState<File | null>(null);
  const capaArquivoUrl = useUrlDeArquivo(capaArquivo);
  const capaUrl = capaArquivoUrl ?? obra?.capa_url ?? null;
  const inputCapaRef = useRef<HTMLInputElement>(null);

  const incluidos = capitulos.filter((_, i) => !excluidos.has(i));
  // Um capítulo desmarcado já foi resolvido pela usuária.
  const pendentes = problemas.filter((p) => p.numeros || !p.capitulos.some((i) => excluidos.has(i)));

  async function obterCapa(): Promise<Uint8Array | null> {
    let original: Blob | null = capaArquivo;
    if (!original && obra?.capa_url) original = await baixarCapaDaObra(obra.capa_url);
    return original ? new Uint8Array(await (await prepararCapa(original)).arrayBuffer()) : null;
  }

  const { executar: gerar, executando: gerando, erro } = useAsyncAction(async () => {
    setGerado(null);
    if (!titulo) throw new Error('Type the title of the book.');
    if (incluidos.length === 0) throw new Error('Select at least one chapter.');
    if (pendentes.length > 0) {
      const ok = await confirmar({
        titulo: 'Generate anyway?',
        mensagem: `The check found ${contar(pendentes.length, 'thing')} to look at in this file.`,
        confirmarRotulo: 'Generate',
      });
      if (!ok) return;
    }

    let capa: Uint8Array | null;
    try {
      capa = await obterCapa();
    } catch (err) {
      const ok = await confirmar({
        titulo: 'Generate without a cover?',
        mensagem: `The cover could not be used: ${mensagemDeErro(err)}`,
        confirmarRotulo: 'Generate without cover',
      });
      if (!ok) return;
      capa = null;
    }

    // Obra já marcada continua marcada, então só pergunta quando falta a marca.
    const marcarKindle =
      !!obra &&
      !obra.kindle_em &&
      (await confirmar({
        titulo: 'Mark as Kindle?',
        mensagem: `Mark "${obra.titulo}" as being on your Kindle? The EPUB is generated either way.`,
        confirmarRotulo: 'Yes',
        cancelarRotulo: 'No',
      }));

    const dados = {
      autor: autor.trim() || null,
      artistas: artistas.trim() || null,
      ano: ano.trim() ? Math.trunc(Number(ano)) : null,
      sinopse: sinopse.trim() || null,
    };
    const epub = await gerarEpub({
      ...dados,
      titulo,
      titulosAssociados: titulosAssociados(titulos, escolha),
      serie: serie.trim() || null,
      numeroSerie: volume,
      status: status || null,
      publisher: publisher || null,
      capa,
      capitulos: incluidos,
      separadores: trocar,
    });
    lembrarPublisher(publisher);
    const nomeArquivo = nomeArquivoEpub(titulo, publisher || null, volume);
    baixarBlob(epub, nomeArquivo);
    setGerado(nomeArquivo);

    if (obra && atualizarObra) {
      const campos: Partial<NovaObra> = { ...dados, status_publicacao: (status || null) as StatusPublicacao | null };
      const patch = somenteAlterados(campos, obra);
      // Mudança de status à mão trava contra o scraper, como na tela da obra.
      if ('status_publicacao' in patch) patch.status_publicacao_manual = true;
      if (Object.keys(patch).length > 0) await salvarCamposObra(obra, patch);
    }

    if (obra) {
      const copia = { publisher: publisher || null, volume, ...faixaDeCapitulos(incluidos) };
      await updateObra(obra.id, {
        serie: serie.trim() || null,
        ...(marcarKindle && { kindle_em: new Date().toISOString() }),
      });
      try {
        await guardarEpubNaObra(obra.id, epub, nomeArquivo, copia);
      } catch (err) {
        throw new Error(`The EPUB was downloaded, but a copy could not be stored in the work: ${mensagemDeErro(err)}`);
      }
    }
    mostrarToast(`EPUB generated with ${contar(incluidos.length, 'chapter')} ✓`);
  });

  return (
    <>
      <section className="format-secao">
        <h2>3. Check the text</h2>
        {pendentes.length === 0 ? (
          <p className="format-subtitulo">No empty, missing, repeated or unreadable chapters found.</p>
        ) : (
          <ul className="format-problemas">
            {pendentes.map((p) => (
              <li key={`${p.tipo}|${p.capitulos.join()}|${p.numeros?.join() ?? ''}`}>{descreverProblema(p, capitulos)}</li>
            ))}
          </ul>
        )}
        {novel.textoInicial.length > 0 && (
          <p className="format-subtitulo">
            The text before the first chapter was added as "Foreword". Rename it or uncheck it below.
          </p>
        )}

        {separadores.length > 0 && (
          <>
            <h3>Scene separators</h3>
            <p className="format-subtitulo">The checked lines become {SEPARADOR_PADRAO}. The others stay as they are.</p>
            {separadores.map((s) => (
              <label key={s.texto} className="importar-linha">
                <input type="checkbox" checked={trocar.has(s.texto)} onChange={() => setTrocar((t) => alternar(t, s.texto))} />
                <span>
                  {s.texto}{' '}
                  <span className="importar-ja-existe">
                    {contar(s.vezes, 'time')}, first in "{novel.capitulos[s.capitulos[0]].titulo}"
                  </span>
                </span>
              </label>
            ))}
          </>
        )}

        <details className="format-capitulos">
          <summary>
            Chapters ({incluidos.length} of {capitulos.length})
          </summary>
          <ol>
            {capitulos.map((cap, i) => (
              <li key={i}>
                <input
                  type="checkbox"
                  aria-label={`Include "${cap.titulo}"`}
                  title="Include this chapter"
                  checked={!excluidos.has(i)}
                  onChange={() => setExcluidos((x) => alternar(x, i))}
                />
                <TituloCapitulo
                  titulo={cap.titulo}
                  aoMudar={(novo) => setCapitulos((lista) => lista.map((c, k) => (k === i ? { ...c, titulo: novo, numero: numeroDoTitulo(novo) } : c)))}
                />
              </li>
            ))}
          </ol>
        </details>
      </section>

      <section className="format-secao">
        <h2>4. Book details</h2>
        {titulos.length > 0 ? (
          <>
            <p className="format-subtitulo">Choose the main title. The checked ones are listed as associated names.</p>
            <EscolhaTitulos opcoes={titulos} escolha={escolha} aoMudar={setEscolha} />
          </>
        ) : (
          <label className="format-campo">
            Title
            <input type="text" value={tituloDigitado} onChange={(e) => setTituloDigitado(e.target.value)} />
          </label>
        )}
        <div className="format-campos">
          <label className="format-campo">
            Author
            <input type="text" value={autor} onChange={(e) => setAutor(e.target.value)} />
          </label>
          <label className="format-campo">
            Artists
            <input type="text" value={artistas} onChange={(e) => setArtistas(e.target.value)} />
          </label>
          <label className="format-campo">
            Series (optional)
            <input type="text" value={serie} onChange={(e) => setSerie(e.target.value)} />
          </label>
          <label className="format-campo">
            Number (optional)
            <input type="number" min="0" step="any" value={numeroSerie} onChange={(e) => setNumeroSerie(e.target.value)} />
          </label>
          <label className="format-campo">
            Year
            <input type="number" value={ano} onChange={(e) => setAno(e.target.value)} />
          </label>
          <label className="format-campo">
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Not set</option>
              {[...new Set([...opcoesStatus, ...(status ? [status] : [])])].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="format-campo">
            Publisher
            <select value={publisherLista} onChange={(e) => setPublisherLista(e.target.value)}>
              <option value="">Not set</option>
              {publishers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value={OUTRO}>Other…</option>
            </select>
          </label>
          {publisherLista === OUTRO && (
            <label className="format-campo">
              Publisher name
              <input type="text" value={publisherOutro} onChange={(e) => setPublisherOutro(e.target.value)} />
            </label>
          )}
        </div>
        <label className="format-campo">
          Synopsis
          <textarea rows={8} value={sinopse} onChange={(e) => setSinopse(e.target.value)} />
        </label>
        {obra && (
          <label className="importar-linha">
            <input type="checkbox" checked={atualizarObra} onChange={(e) => setAtualizarObra(e.target.checked)} />
            <span>Also save author, artists, year, status and synopsis to the work</span>
          </label>
        )}
      </section>

      <section className="format-secao">
        <h2>5. Cover</h2>
        {capaUrl ? (
          <img className="format-capa" src={capaUrl} alt="Book cover" />
        ) : (
          <p className="format-subtitulo">No cover yet. Without one, the book starts at the title page.</p>
        )}
        <button type="button" className="importar-botao-capa" onClick={() => inputCapaRef.current?.click()}>
          {capaUrl ? 'Choose another image' : 'Choose image'}
        </button>
        <input
          ref={inputCapaRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const imagem = e.target.files?.[0];
            e.target.value = '';
            if (imagem) setCapaArquivo(imagem);
          }}
        />
      </section>

      <section className="format-secao">
        <h2>6. EPUB</h2>
        <p className="format-subtitulo">
          {obra
            ? 'The file is downloaded and a private copy is stored in the work.'
            : 'The file is only downloaded. Choose a work above to store a copy.'}
        </p>
        {obra && !gerado && (
          <p className="format-subtitulo">
            {substituido
              ? `This replaces the stored copy: ${descreverEpub(substituido)}.`
              : guardados.length > 0
                ? 'The copies already stored have another publisher or number, so they are kept.'
                : 'Series, if filled, is saved in the work too.'}
          </p>
        )}
        <div className="format-downloads">
          <button type="button" onClick={() => void gerar()} disabled={gerando}>
            {gerando ? 'Generating…' : 'Generate EPUB'}
          </button>
        </div>
        {erro && <p className="format-erro">{erro}</p>}
        {gerado && !gerando && (
          <div className="format-pronto" role="status">
            <p>{gerado} was downloaded. What next?</p>
            <div className="format-downloads">
              <button type="button" onClick={aoRecomecar}>
                Format another novel
              </button>
              {obra && <Link to={`/obra/${obra.id}`}>Go to the work page</Link>}
            </div>
          </div>
        )}
      </section>
    </>
  );
}

/** Só confirma ao sair do campo: a conferência relê todos os capítulos a cada mudança. */
function TituloCapitulo({ titulo, aoMudar }: { titulo: string; aoMudar: (titulo: string) => void }) {
  const [texto, setTexto] = useState(titulo);
  useEffect(() => setTexto(titulo), [titulo]);
  return (
    <input
      type="text"
      aria-label="Chapter title"
      value={texto}
      onChange={(e) => setTexto(e.target.value)}
      onBlur={() => {
        const novo = texto.trim();
        if (!novo) setTexto(titulo);
        else if (novo !== titulo) aoMudar(novo);
      }}
    />
  );
}

/** A capa do app fica no Supabase Storage; as de outros sites precisam do proxy. */
async function baixarCapaDaObra(url: string): Promise<Blob> {
  try {
    const resposta = await fetch(url);
    if (resposta.ok) return await resposta.blob();
  } catch {
    // Outro site sem permissão de leitura: tenta pelo proxy.
  }
  return (await baixarImagemViaProxy(url)).blob;
}

function alternar<T>(conjunto: ReadonlySet<T>, valor: T): Set<T> {
  const novo = new Set(conjunto);
  if (!novo.delete(valor)) novo.add(valor);
  return novo;
}

function contar(n: number, nome: string): string {
  return `${n} ${nome}${n === 1 ? '' : 's'}`;
}
