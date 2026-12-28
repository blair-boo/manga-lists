import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, verificarBancoLocal } from '../db/localDb';
import { createObra, criarObraVinculada, updateObra, type NovaObra } from '../db/repo';
import { ERRO_BANCO_LOCAL_TRAVADO } from '../sync/sync';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useListasPorCategoria } from '../hooks/useListas';
import { FavoritoNovelUpdates } from '../components/FavoritoNovelUpdates';
import { useToast } from '../components/Toast';
import { VinculoObraSelect } from '../components/VinculoObraSelect';
import { deletarCapaAntigaSeDiferente } from '../lib/capaStorage';
import { mensagemDeErro } from '../lib/erros';
import { baixarImagemViaProxy } from '../lib/imageProxy';
import {
  decodificarPayloadNu,
  encontrarDestinoNu,
  interpretarStatusNu,
  juntarTitulos,
  separarNomes,
  type NovelUpdatesObra,
} from '../lib/novelUpdatesImport';
import { familiaDeTipo } from '../lib/obra';
import { salvarCamposObra } from '../lib/salvarObra';
import { uploadCapa } from '../lib/uploadCapa';
import { classificarValoresLista } from '../lib/valoresLista';
import type { Obra, StatusPublicacao } from '../types';

/** Lido uma vez, na abertura: o pacote do favorito vem no fragmento da URL. */
function lerFragmento(): { nu: NovelUpdatesObra | null; erro: string | null } {
  const hash = window.location.hash;
  if (!hash.startsWith('#d=')) return { nu: null, erro: null };
  try {
    return { nu: decodificarPayloadNu(hash.slice(3)), erro: null };
  } catch (err) {
    return { nu: null, erro: mensagemDeErro(err) };
  }
}

const ehNovel = (obra: Obra) => familiaDeTipo(obra.tipo) !== 'manga';

/** Importação de uma novel a partir do favorito do Novel Updates. */
export function ImportarNovelPage() {
  const [{ nu, erro }] = useState(lerFragmento);
  const obras = useLiveQuery(() => db.obras.toArray(), []);

  // Tira o pacote da barra de endereços pra não ficar no histórico.
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  }, []);

  return (
    <div className="importar-page">
      <h2>Import from Novel Updates</h2>
      {erro && <p className="importar-erro">{erro}</p>}
      {!nu && <FavoritoNovelUpdates />}
      {nu && (obras ? <Conferencia nu={nu} obras={obras} /> : <p>Loading…</p>)}
    </div>
  );
}

/** Escolha da obra de destino; o formulário recomeça do zero quando ela muda. */
function Conferencia({ nu, obras }: { nu: NovelUpdatesObra; obras: Obra[] }) {
  const [destino] = useState(() => encontrarDestinoNu(obras, nu));
  const [obraId, setObraId] = useState(destino.novel?.id ?? '');
  const [vincular, setVincular] = useState(destino.adaptacao !== null);
  const obra = obras.find((o) => o.id === obraId) ?? null;
  const vinculada = obra?.obra_vinculada_id ? obras.find((o) => o.id === obra.obra_vinculada_id) : null;

  return (
    <>
      <div className="importar-alvo">
        <p className="importar-alvo-motivo">
          {!obra
            ? 'A new work will be created. To update one you already have, choose it below.'
            : obra.id !== destino.novel?.id
              ? 'This work will be updated.'
              : destino.motivo === 'link'
                ? 'You already have this work (same Novel Updates link). It will be updated.'
                : 'You already have a work with this title. It will be updated.'}
        </p>
        <VinculoObraSelect value={obraId} onChange={setObraId} filtrar={ehNovel} placeholder="Search your novels…" />
        {!obra && destino.adaptacao && (
          <label className="importar-linha">
            <input type="checkbox" checked={vincular} onChange={(e) => setVincular(e.target.checked)} />
            <span>
              Link to "{destino.adaptacao.titulo}" ({destino.adaptacao.tipo}), the same story
            </span>
          </label>
        )}
        {vinculada && (
          <p className="importar-alvo-motivo">
            Title, associated names, genres and tags are shared with the linked {vinculada.tipo ?? 'work'}.
          </p>
        )}
      </div>
      <Formulario
        key={obraId}
        nu={nu}
        obras={obras}
        obra={obra}
        adaptacao={!obra && vincular ? destino.adaptacao : null}
      />
    </>
  );
}

interface FormularioProps {
  nu: NovelUpdatesObra;
  obras: Obra[];
  /** Obra que será atualizada, ou null para criar uma nova. */
  obra: Obra | null;
  /** Adaptação a vincular à obra nova. */
  adaptacao: Obra | null;
}

function Formulario({ nu, obras, obra, adaptacao }: FormularioProps) {
  const navigate = useNavigate();
  const { mostrarToast } = useToast();
  const opcoesStatus = useListasPorCategoria('status_publicacao');
  const generosConhecidos = useListasPorCategoria('genero');
  const tagsConhecidas = useListasPorCategoria('tag');

  // --- Valores do Novel Updates ----------------------------------------------
  const titulos = useMemo(() => juntarTitulos(nu, obra), [nu, obra]);
  const statusNu = useMemo(() => interpretarStatusNu(nu.status), [nu]);
  const autores = useMemo(() => separarNomes(nu.autores), [nu]);
  const artistas = useMemo(() => separarNomes(nu.artistas), [nu]);
  const linhaStatus = statusNu.detalhe ? `Novel Updates status: ${statusNu.detalhe}` : null;
  const podeAnotarStatus = linhaStatus !== null && !(obra?.observacoes ?? '').includes(linhaStatus);

  // --- Campos editáveis: o que a obra já tem sempre vem na frente --------------
  const [principal, setPrincipal] = useState(titulos[0].titulo);
  const [marcados, setMarcados] = useState(() => new Set(titulos.filter((t) => t.marcado).map((t) => t.titulo)));
  const [autor, setAutor] = useState(obra?.autor || autores.usados.join(', '));
  const [artista, setArtista] = useState(obra?.artistas || artistas.usados.join(', '));
  const [ano, setAno] = useState(String(obra?.ano ?? nu.ano ?? ''));
  const [status, setStatus] = useState<string>(obra?.status_publicacao ?? statusNu.status ?? '');
  const [anotarStatus, setAnotarStatus] = useState(!obra?.observacoes);
  const [sinopse, setSinopse] = useState(obra?.sinopse || nu.sinopse || '');

  const generos = useSelecaoValores(nu.generos, generosConhecidos, obra?.generos);
  const tags = useSelecaoValores(nu.tags, tagsConhecidas, obra?.tags);

  // --- Capa ---------------------------------------------------------------------
  const capaNu = nu.capaBase64 ?? nu.capaUrl;
  const [usarCapa, setUsarCapa] = useState(!obra?.capa_url);
  const [capaFalhou, setCapaFalhou] = useState(false);
  const [capaArquivo, setCapaArquivo] = useState<File | null>(null);
  const capaArquivoUrl = useUrlDeArquivo(capaArquivo);
  const inputCapaRef = useRef<HTMLInputElement>(null);

  function alternarTitulo(titulo: string) {
    setMarcados((atual) => alternar(atual, titulo));
  }

  async function obterCapa(): Promise<File> {
    if (capaArquivo) return capaArquivo;
    const blob = nu.capaBase64 ? await (await fetch(nu.capaBase64)).blob() : (await baixarImagemViaProxy(nu.capaUrl!)).blob;
    const ext = (blob.type.split('/')[1] || 'jpg').split(/[;+]/)[0].replace('jpeg', 'jpg');
    return new File([blob], `capa.${ext}`, { type: blob.type });
  }

  const { executar: salvar, executando: salvando, erro } = useAsyncAction(async () => {
    if (!(await verificarBancoLocal())) throw new Error(ERRO_BANCO_LOCAL_TRAVADO);
    if (!obra && obras.some((o) => ehNovel(o) && o.titulo.trim().toLowerCase() === principal.toLowerCase())) {
      throw new Error(`You already have a novel called "${principal}". Choose it above to update it.`);
    }

    const alternativos = titulos.map((t) => t.titulo).filter((t) => t !== principal && marcados.has(t));
    const notas = podeAnotarStatus && anotarStatus ? [obra?.observacoes, linhaStatus].filter(Boolean).join('\n') : null;
    const campos: Partial<NovaObra> = {
      titulo: principal,
      titulos_alternativos: ouNull(alternativos),
      autor: autor.trim() || null,
      artistas: artista.trim() || null,
      ano: ano.trim() ? Math.trunc(Number(ano)) : null,
      sinopse: sinopse.trim() || null,
      status_publicacao: (status || null) as StatusPublicacao | null,
      generos: ouNull([...(obra?.generos ?? []), ...generos.selecionados]),
      tags: ouNull([...(obra?.tags ?? []), ...tags.selecionados]),
      novelupdates_url: nu.url,
      ...(notas ? { observacoes: notas } : {}),
      // Status escolhido à mão (diferente do que veio do site) trava contra o
      // scraper, como na tela da obra; o que veio do site não trava.
      ...(status && status !== statusNu.status && status !== obra?.status_publicacao ? { status_publicacao_manual: true } : {}),
    };

    let salva: Pick<Obra, 'id' | 'tipo' | 'capa_url'>;
    if (obra) {
      const patch = somenteAlterados(campos, obra);
      if (!obra.tipo) patch.tipo = 'Novel';
      if (Object.keys(patch).length > 0) {
        await salvarCamposObra(obra, patch, (m) => mostrarToast(`Could not rename cover: ${m}`, 'erro'));
      }
      // Relida: a troca de título renomeia o arquivo da capa.
      salva = (await db.obras.get(obra.id)) ?? obra;
    } else {
      const nova: NovaObra = { ...OBRA_VAZIA, ...campos, titulo: principal };
      salva = adaptacao ? await criarObraVinculada(adaptacao.id, nova) : await createObra(nova);
    }

    if (usarCapa && (capaArquivo || capaNu)) {
      try {
        const novaUrl = await uploadCapa(await obterCapa(), principal, salva.tipo);
        await updateObra(salva.id, { capa_url: novaUrl });
        await deletarCapaAntigaSeDiferente(salva.capa_url, novaUrl);
      } catch (err) {
        mostrarToast(`The work was saved without the cover: ${mensagemDeErro(err)}`, 'erro');
      }
    }

    mostrarToast(obra ? 'Work updated ✓' : 'Work saved ✓');
    navigate(`/obra/${salva.id}`);
  });

  return (
    <>
      <section className="importar-secao">
        <h3>Titles</h3>
        <p className="importar-ja-existe">Choose the main title. The checked ones are kept as associated names.</p>
        <ul className="importar-titulos">
          {titulos.map(({ titulo, daObra }) => (
            <li key={titulo}>
              <input
                type="radio"
                name="titulo-principal"
                aria-label={`Use "${titulo}" as the main title`}
                title="Main title"
                checked={principal === titulo}
                onChange={() => {
                  // O título que deixa de ser o principal continua como associado.
                  setMarcados((atual) => new Set(atual).add(principal));
                  setPrincipal(titulo);
                }}
              />
              <label className="importar-linha">
                <input
                  type="checkbox"
                  checked={principal === titulo || marcados.has(titulo)}
                  disabled={principal === titulo}
                  onChange={() => alternarTitulo(titulo)}
                />
                <span className="importar-titulo-texto">
                  {titulo}
                  {principal === titulo && <strong> (main)</strong>}
                  {obra && !daObra && <span className="importar-ja-existe"> new</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="importar-secao">
        <h3>Details</h3>
        <Campo rotulo="Author" valor={autor} valorNu={autores.usados.join(', ')} outros={autores.outros} aoUsar={setAutor}>
          <input type="text" value={autor} onChange={(e) => setAutor(e.target.value)} />
        </Campo>
        <Campo rotulo="Artists" valor={artista} valorNu={artistas.usados.join(', ')} outros={artistas.outros} aoUsar={setArtista}>
          <input type="text" value={artista} onChange={(e) => setArtista(e.target.value)} />
        </Campo>
        <Campo rotulo="Year" valor={ano} valorNu={String(nu.ano ?? '')} aoUsar={setAno}>
          <input type="number" value={ano} onChange={(e) => setAno(e.target.value)} />
        </Campo>
        <Campo rotulo="Publication status" valor={status} valorNu={statusNu.status ?? ''} aoUsar={setStatus}>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Not set</option>
            {[...new Set([...opcoesStatus, ...(status ? [status] : [])])].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Campo>
        {podeAnotarStatus && (
          <label className="importar-linha">
            <input type="checkbox" checked={anotarStatus} onChange={(e) => setAnotarStatus(e.target.checked)} />
            <span>Add to notes: "{linhaStatus}"</span>
          </label>
        )}
        <Campo rotulo="Synopsis" valor={sinopse} valorNu={nu.sinopse ?? ''} aoUsar={setSinopse}>
          <textarea rows={8} value={sinopse} onChange={(e) => setSinopse(e.target.value)} />
        </Campo>
      </section>

      <section className="importar-secao">
        <h3>Cover</h3>
        <label className="importar-linha">
          <input
            type="checkbox"
            checked={usarCapa && Boolean(capaArquivo || capaNu)}
            disabled={!capaArquivo && !capaNu}
            onChange={(e) => setUsarCapa(e.target.checked)}
          />
          <span>{obra?.capa_url ? 'Replace the current cover' : 'Save this cover'}</span>
        </label>
        <div className="importar-capas">
          {obra?.capa_url && <img src={obra.capa_url} alt="Current cover" />}
          {capaArquivoUrl ? (
            <img src={capaArquivoUrl} alt="Chosen cover" />
          ) : (
            capaNu && !capaFalhou && <img src={capaNu} alt="Novel Updates cover" onError={() => setCapaFalhou(true)} />
          )}
        </div>
        <button type="button" className="importar-botao-capa" onClick={() => inputCapaRef.current?.click()}>
          Choose another image
        </button>
        <input
          ref={inputCapaRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const arquivo = e.target.files?.[0];
            e.target.value = '';
            if (!arquivo) return;
            setCapaArquivo(arquivo);
            setUsarCapa(true);
          }}
        />
      </section>

      <SecaoValores titulo="Genres" selecao={generos} />
      <SecaoValores titulo="Tags" selecao={tags} />

      <div className="importar-acoes">
        <button type="button" disabled={salvando} onClick={() => void salvar()}>
          {salvando ? 'Saving…' : 'Save'}
        </button>
      </div>
      {erro && <p className="importar-erro">Could not save: {erro}</p>}
    </>
  );
}

const OBRA_VAZIA: NovaObra = {
  tipo: 'Novel',
  titulo: '',
  titulos_alternativos: null,
  autor: null,
  artistas: null,
  ano: null,
  sinopse: null,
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
};

function ouNull(lista: string[]): string[] | null {
  return lista.length > 0 ? lista : null;
}

function alternar(conjunto: Set<string>, valor: string): Set<string> {
  const novo = new Set(conjunto);
  if (!novo.delete(valor)) novo.add(valor);
  return novo;
}

function somenteAlterados(campos: Partial<NovaObra>, obra: Obra): Partial<NovaObra> {
  return Object.fromEntries(
    Object.entries(campos).filter(([campo, valor]) => JSON.stringify(valor) !== JSON.stringify(obra[campo as keyof Obra] ?? null))
  );
}

function useUrlDeArquivo(arquivo: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!arquivo) return;
    const nova = URL.createObjectURL(arquivo);
    setUrl(nova);
    return () => URL.revokeObjectURL(nova);
  }, [arquivo]);
  return arquivo ? url : null;
}

/** Campo editável que avisa quando o Novel Updates tem um valor diferente. */
function Campo({
  rotulo,
  valor,
  valorNu,
  outros = [],
  aoUsar,
  children,
}: {
  rotulo: string;
  valor: string;
  valorNu: string;
  /** Grafias do mesmo campo em outra escrita, só como informação. */
  outros?: string[];
  aoUsar: (valor: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="importar-campo">
      <label>
        {rotulo}
        {children}
      </label>
      {valorNu && valorNu !== valor.trim() && (
        <div className="importar-campo-nu">
          <span>Novel Updates: {valorNu}</span>
          <button type="button" aria-label={`Use the Novel Updates value for ${rotulo}`} onClick={() => aoUsar(valorNu)}>
            Use
          </button>
        </div>
      )}
      {outros.length > 0 && <span className="importar-ja-existe">Also listed as {outros.join(', ')}</span>}
    </div>
  );
}

interface SelecaoValores {
  conhecidos: string[];
  novos: string[];
  selecionados: string[];
  alternar: (valor: string) => void;
}

/**
 * Gêneros ou tags da página que a obra ainda não tem. Os que já existem no app
 * entram marcados; os novos ficam desmarcados, pra não encher as listas.
 */
function useSelecaoValores(valores: string[], conhecidosNoApp: string[], daObra: string[] | null | undefined): SelecaoValores {
  // Guarda só o que a usuária mudou: as listas do app chegam depois do primeiro
  // render, e o padrão precisa acompanhar.
  const [invertidos, setInvertidos] = useState<Set<string>>(new Set());
  const { conhecidos, novos } = useMemo(() => {
    const c = classificarValoresLista(valores, conhecidosNoApp);
    return { conhecidos: c.conhecidos.filter((v) => !(daObra ?? []).includes(v)), novos: c.novos.filter((v) => !(daObra ?? []).includes(v)) };
  }, [valores, conhecidosNoApp, daObra]);

  return {
    conhecidos,
    novos,
    selecionados: [...conhecidos.filter((v) => !invertidos.has(v)), ...novos.filter((v) => invertidos.has(v))],
    alternar: (valor) => setInvertidos((atual) => alternar(atual, valor)),
  };
}

function SecaoValores({ titulo, selecao }: { titulo: string; selecao: SelecaoValores }) {
  const { conhecidos, novos, selecionados, alternar: aoAlternar } = selecao;
  if (conhecidos.length === 0 && novos.length === 0) return null;

  const grade = (valores: string[]) => (
    <div className="importar-grid">
      {valores.map((v) => (
        <label key={v} className="importar-linha">
          <input type="checkbox" checked={selecionados.includes(v)} onChange={() => aoAlternar(v)} />
          {v}
        </label>
      ))}
    </div>
  );

  return (
    <section className="importar-secao">
      <h3>{titulo}</h3>
      {conhecidos.length > 0 && grade(conhecidos)}
      {novos.length > 0 && (
        <details className="importar-novos">
          <summary>
            {novos.length} not in your {titulo.toLowerCase()} yet
          </summary>
          {grade(novos)}
        </details>
      )}
    </section>
  );
}
