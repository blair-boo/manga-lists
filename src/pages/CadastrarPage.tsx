import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { criarObraComFontes, vincularObras, type NovaObra } from '../db/repo';
import { useListasPorCategoria } from '../hooks/useListas';
import { TagPicker } from '../components/TagPicker';
import { CapaUploader } from '../components/CapaUploader';
import { VinculoObraSelect } from '../components/VinculoObraSelect';
import { useToast } from '../components/Toast';
import { IconeMais } from '../components/Icones';
import { ModalBase } from '../components/ModalBase';
import { registrarDominioManual } from '../lib/scraperConfig';
import { renomearCapaSeNecessario } from '../lib/capaStorage';
import { mensagemDeErro } from '../lib/erros';
import type { Classificacao, Obra, StatusLeitura, StatusPublicacao, Tipo } from '../types';

interface Resultado {
  obra: Obra;
  jaExistia: boolean;
}

export function CadastrarPage() {
  const navigate = useNavigate();
  const tipos = useListasPorCategoria('tipo');
  const statusLeituraOpcoes = useListasPorCategoria('status_leitura');
  const statusPublicacaoOpcoes = useListasPorCategoria('status_publicacao');
  const generosOpcoes = useListasPorCategoria('genero');
  const tagsOpcoes = useListasPorCategoria('tag');
  const { mostrarToast } = useToast();

  // Campos do cadastro rápido (sempre visíveis)
  const [titulo, setTitulo] = useState('');
  const [titulosAlternativos, setTitulosAlternativos] = useState<string[]>([]);
  const [capaUrl, setCapaUrl] = useState('');
  const [statusLeitura, setStatusLeitura] = useState('');
  const [capituloAtual, setCapituloAtual] = useState('');
  const [urlsFontes, setUrlsFontes] = useState<string[]>(['']);

  // Campos exclusivos do cadastro completo (revelados pelo botão)
  const [tipo, setTipo] = useState('');
  const [statusPublicacao, setStatusPublicacao] = useState('');
  const [fimDeTemporada, setFimDeTemporada] = useState(false);
  const [score, setScore] = useState('');
  const [classificacao, setClassificacao] = useState<Classificacao | null>(null);
  const [kindle, setKindle] = useState(false);

  function handleStatusPublicacao(v: string) {
    setStatusPublicacao(v);
    if (v !== 'Hiatus') setFimDeTemporada(false); // não deixa "End of Season" órfão
  }
  const [generos, setGeneros] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [observacoes, setObservacoes] = useState('');
  const [temVinculo, setTemVinculo] = useState(false);
  const [obraVinculadaId, setObraVinculadaId] = useState('');

  const [completo, setCompleto] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const capaUploadRef = useRef<{ titulo: string; tipo: Tipo | null } | null>(null);

  function limparFormulario() {
    setTitulo('');
    setTitulosAlternativos([]);
    setCapaUrl('');
    setStatusLeitura('');
    setCapituloAtual('');
    setUrlsFontes(['']);
    setTipo('');
    setStatusPublicacao('');
    setFimDeTemporada(false);
    setScore('');
    setClassificacao(null);
    setKindle(false);
    setGeneros([]);
    setTags([]);
    setObservacoes('');
    setTemVinculo(false);
    setObraVinculadaId('');
    capaUploadRef.current = null;
  }

  function handleUrlChange(index: number, valor: string) {
    setUrlsFontes((atual) => atual.map((u, i) => (i === index ? valor : u)));
  }

  function adicionarUrl() {
    setUrlsFontes((atual) => [...atual, '']);
  }

  function removerUrl(index: number) {
    setUrlsFontes((atual) => atual.filter((_, i) => i !== index));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const urlsValidas = urlsFontes.map((u) => u.trim()).filter(Boolean);
    if (!titulo.trim() || !tipo) return;

    setSalvando(true);

    let capaUrlFinal = capaUrl.trim() || null;
    if (capaUrlFinal && capaUploadRef.current) {
      try {
        const renomeada = await renomearCapaSeNecessario(
          capaUrlFinal,
          capaUploadRef.current.titulo,
          capaUploadRef.current.tipo,
          titulo.trim(),
          (tipo || null) as Tipo | null
        );
        if (renomeada) capaUrlFinal = renomeada;
      } catch (err) {
        mostrarToast(`Could not rename cover: ${mensagemDeErro(err)}`, 'erro');
        // segue o cadastro com a capa_url antiga; dá pra reenviar a capa depois
      }
    }

    const obra: NovaObra = {
      tipo: (tipo || null) as Tipo | null,
      titulo: titulo.trim(),
      titulos_alternativos: titulosAlternativos.length > 0 ? titulosAlternativos : null,
      autor: null,
      artistas: null,
      capa_url: capaUrlFinal,
      capitulo_atual: capituloAtual === '' ? null : Number(capituloAtual),
      status_leitura: (statusLeitura || null) as StatusLeitura | null,
      status_publicacao: (statusPublicacao || null) as StatusPublicacao | null,
      // Escolha explícita da usuária no cadastro conta como manual (mesmo critério
      // do autosave em DetalheObraPage) — o scraper não sobrescreve depois.
      status_publicacao_manual: Boolean(statusPublicacao),
      fim_de_temporada: statusPublicacao === 'Hiatus' ? fimDeTemporada : false,
      ultimo_capitulo_lancado: null,
      ultimo_capitulo_via_scraper: false,
      score: score === '' ? null : Number(score),
      generos: generos.length > 0 ? generos : null,
      tags: tags.length > 0 ? tags : null,
      observacoes: observacoes.trim() || null,
      obra_vinculada_id: null,
      classificacao,
      novelupdates_url: null,
      anilist_url: null,
      myanimelist_url: null,
      mangaupdates_url: null,
      mangadex_url: null,
      mangabaka_url: null,
      kindle_em: kindle ? new Date().toISOString() : null,
      favorito: false,
      nostalgic: false,
    };
    const r = await criarObraComFontes(obra, urlsValidas);
    setSalvando(false);
    setResultado(r);
    if (!r.jaExistia) {
      // Fontes inseridas manualmente: registra domínios novos como sites suportados.
      for (const url of urlsValidas) void registrarDominioManual(url);
      if (temVinculo && obraVinculadaId) void vincularObras(r.obra.id, obraVinculadaId);
      limparFormulario();
      setCompleto(false);
    }
  }

  return (
    <div className="cadastrar">
      <h2>Add</h2>
      <p>Fields marked with * are required.</p>

      <Link to="/importar" className="link-importar-comix">
        Import from comix.to
      </Link>
      <Link to="/importar-novel" className="link-importar-comix">
        Import from Novel Updates
      </Link>

      <form className="cadastro-obra-form" onSubmit={handleSubmit}>
        <label>
          Title *
          <input type="text" value={titulo} onChange={(e) => setTitulo(e.target.value)} required />
        </label>

        <div className="detalhe-obra-grid">
          <label>
            Type *
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} required>
              <option value="">—</option>
              {tipos.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>

          <label>
            Reading status
            <select value={statusLeitura} onChange={(e) => setStatusLeitura(e.target.value)}>
              <option value="">—</option>
              {statusLeituraOpcoes.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>

          <label>
            Current chapter
            <input
              type="number"
              step="any"
              value={capituloAtual}
              onChange={(e) => setCapituloAtual(e.target.value)}
            />
          </label>

          {completo && (
            <label>
              Publication status
              <select value={statusPublicacao} onChange={(e) => handleStatusPublicacao(e.target.value)}>
                <option value="">—</option>
                {statusPublicacaoOpcoes.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}

          {completo && statusPublicacao === 'Hiatus' && (
            <label className="check-inline">
              <input
                type="checkbox"
                checked={fimDeTemporada}
                onChange={(e) => setFimDeTemporada(e.target.checked)}
              />
              End of Season
            </label>
          )}

          {completo && (
            <label>
              Rating
              <select value={score} onChange={(e) => setScore(e.target.value)}>
                <option value="">—</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {'★'.repeat(n)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {completo && (
            <div className="classificacao-campo">
              <span className="classificacao-label">Content rating</span>
              <div className="classificacao-caixas">
                {(['R-15', 'R-18'] as Classificacao[]).map((c) => (
                  <label key={c} className="check-inline">
                    <input
                      type="checkbox"
                      checked={classificacao === c}
                      onChange={(e) => setClassificacao(e.target.checked ? c : null)}
                    />
                    {c}
                  </label>
                ))}
              </div>
            </div>
          )}

          {completo && (
            <div className="kindle-campo">
              <span className="kindle-label">Kindle</span>
              <label className="check-inline">
                <input type="checkbox" checked={kindle} onChange={(e) => setKindle(e.target.checked)} />
                Yes
              </label>
            </div>
          )}
        </div>

        {completo && (
          <>
            <TagPicker
              label="Associated Names"
              value={titulosAlternativos}
              options={[]}
              onChange={setTitulosAlternativos}
            />

            {/* Bloco topo (C): capa clicável à esquerda; Corresponding work à direita. */}
            <div className="obra-topo">
              <div className="obra-topo-capa">
                <CapaUploader
                  capaUrl={capaUrl || null}
                  titulo={titulo}
                  tipo={(tipo || null) as Tipo | null}
                  onUploaded={(url) => {
                    setCapaUrl(url);
                    capaUploadRef.current = { titulo: titulo.trim(), tipo: (tipo || null) as Tipo | null };
                  }}
                />
              </div>

              <div className="obra-topo-campos">
                {/* Mesmo padrão visual do detalhe (Handout 3, C4): rótulo + "+".
                    Aqui só dá pra linkar a uma obra existente — a obra principal
                    ainda não foi salva, então não há Create de contraparte. */}
                <div className="vinculo-obra-campo">
                  <div className="vinculo-obra-topo-linha">
                    <span className="vinculo-obra-label">Corresponding work:</span>
                    <div className="vinculo-obra-acoes-topo">
                      {!temVinculo && (
                        <button
                          type="button"
                          className="btn-icone"
                          onClick={() => setTemVinculo(true)}
                          aria-label="Add corresponding work"
                          title="Add corresponding work"
                        >
                          <IconeMais />
                        </button>
                      )}
                    </div>
                  </div>
                  {temVinculo && (
                    <div className="vinculo-obra-caixa">
                      <div className="vinculo-obra-caixa-linha">
                        <VinculoObraSelect value={obraVinculadaId} onChange={setObraVinculadaId} />
                      </div>
                      <div className="vinculo-obra-caixa-acoes">
                        <button
                          type="button"
                          className="botao-secundario"
                          onClick={() => {
                            setTemVinculo(false);
                            setObraVinculadaId('');
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <TagPicker label="Genres" value={generos} options={generosOpcoes} onChange={setGeneros} />
            <TagPicker label="Tags" value={tags} options={tagsOpcoes} onChange={setTags} />
            <label>
              Notes
              <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={4} />
            </label>
          </>
        )}

        <button
          type="button"
          className="toggle-completo"
          onClick={() => setCompleto((v) => !v)}
          aria-expanded={completo}
        >
          {completo ? '− Quick add' : '+ Full details'}
        </button>

        <div className="urls-fontes">
          <span className="urls-fontes-label">Source URL</span>
          {urlsFontes.map((url, i) => (
            <div key={i} className="urls-fontes-linha">
              <input
                type="url"
                value={url}
                onChange={(e) => handleUrlChange(i, e.target.value)}
                placeholder="https://…"
              />
              {urlsFontes.length > 1 && (
                <button type="button" onClick={() => removerUrl(i)} aria-label="Remove URL">
                  ×
                </button>
              )}
            </div>
          ))}
          <button type="button" onClick={adicionarUrl} className="adicionar-url">
            + Add another source
          </button>
        </div>

        <button type="submit" disabled={salvando}>
          {salvando ? 'Saving…' : 'Add'}
        </button>
      </form>

      {resultado && (
        <ModalBase
          aberto
          rotulo={resultado.jaExistia ? 'Work already exists' : 'Work added'}
          onFechar={() => setResultado(null)}
          classe="cadastro-rapido-resultado"
        >
          <p>
            {resultado.jaExistia
              ? `A work titled "${resultado.obra.titulo}" already exists.`
              : `"${resultado.obra.titulo}" added.`}
          </p>
          <div className="modal-acoes">
            <button type="button" onClick={() => navigate(`/obra/${resultado.obra.id}`)} data-autofocus>
              Go to work
            </button>
          </div>
        </ModalBase>
      )}
    </div>
  );
}
