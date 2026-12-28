import { useState } from 'react';
import { Link } from 'react-router-dom';
import { updateObra } from '../db/repo';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { criarLinkEpub } from '../lib/epubStorage';
import { descreverKindle, kindleDesatualizado } from '../lib/kindle';
import { familiaDeTipo } from '../lib/obra';
import type { Obra } from '../types';
import { IconeKindle } from './Icones';

/** Marca "Kindle" na tela da obra: selo, marcação à mão e o EPUB guardado. */
export function SecaoKindle({ obra }: { obra: Obra }) {
  const marcada = !!obra.kindle_em;
  const [ultimo, setUltimo] = useState(String(obra.kindle_ultimo_capitulo ?? ''));

  const abrir = useAsyncAction(async () => {
    // Navega em vez de abrir outra aba: depois de esperar o link, o Safari
    // bloquearia a aba nova. O link baixa o arquivo, então a tela não muda.
    window.location.href = await criarLinkEpub(obra.epub_path!);
  });

  async function alternarMarca() {
    setUltimo('');
    await updateObra(obra.id, {
      kindle_em: marcada ? null : new Date().toISOString(),
      kindle_site: null,
      kindle_primeiro_capitulo: null,
      kindle_ultimo_capitulo: null,
    });
  }

  async function salvarUltimo() {
    const valor = ultimo.trim() === '' ? null : Number(ultimo);
    if (valor !== (obra.kindle_ultimo_capitulo ?? null)) await updateObra(obra.id, { kindle_ultimo_capitulo: valor });
  }

  // Só novels vão pelo formatador; um mangá já marcado continua podendo ser desmarcado.
  if (familiaDeTipo(obra.tipo) === 'manga' && !marcada && !obra.epub_path) return null;

  return (
    <div className="secao-kindle">
      <label className="check-inline">
        <input type="checkbox" checked={marcada} onChange={() => void alternarMarca()} />
        <IconeKindle />
        {marcada ? descreverKindle({ ...obra, ultimo_capitulo_lancado: null }) : 'Kindle'}
      </label>
      {marcada && (
        <label className="check-inline">
          Last chapter
          <input
            type="number"
            step="any"
            className="secao-kindle-capitulo"
            value={ultimo}
            onChange={(e) => setUltimo(e.target.value)}
            onBlur={() => void salvarUltimo()}
          />
        </label>
      )}
      {kindleDesatualizado(obra) && (
        <p className="secao-kindle-aviso">New chapters are out: up to {obra.ultimo_capitulo_lancado}.</p>
      )}
      <div className="secao-kindle-acoes">
        {obra.epub_path && (
          <button type="button" disabled={abrir.executando} onClick={() => void abrir.executar()}>
            {abrir.executando ? 'Opening…' : 'Open EPUB'}
          </button>
        )}
        <Link to={`/settings/novels?obra=${obra.id}`}>{obra.epub_path ? 'Generate again' : 'Generate EPUB'}</Link>
      </div>
      {abrir.erro && <p className="format-erro">Could not open the EPUB: {abrir.erro}</p>}
    </div>
  );
}
