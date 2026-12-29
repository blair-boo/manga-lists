"""
Adaptador do NovelDex (noveldex.io), só novels.

Lê a API pública de catálogo que o próprio site documenta em /llms.txt (sem
chave, limite de 60 requisições por minuto em /api/ai/*):

  /api/ai/series/{slug}          obra com TODOS os capítulos (`is_free` diz o
                                 que está aberto; `early_access_until`, quando
                                 abre). Corta em 2000 capítulos.
  /api/ai/series/{slug}/chapters a lista paginada (100 por página)
  /api/ai/series?type=novel      catálogo (50 por página)
  /api/ai/search?q=              busca (até 20 resultados)

Nunca abre página de capítulo nem lê texto: só metadado.
"""

import json
import re
import time
from urllib.parse import quote, urlencode, urlparse

import catalogo_obras
from adapter_base import (
    ACCESS_HTTP,
    FETCHERS,
    CapituloDetectado,
    ParseResult,
    RawContent,
    SourceAdapter,
    STATUS_INVALIDA,
    STATUS_OK,
    STATUS_VAZIA,
    chave_capitulo,
    desempatar_chaves,
    fetch_http,
)
from adapters_oficiais import Episodio, _falha_de_acesso, _fmt, ultimo_lancado, ultimo_livre
from common import host_de_url

_BASE = "https://noveldex.io"
_API = f"{_BASE}/api/ai"

# 60 requisições por minuto: um pouco mais de 1 s entre uma e outra.
_INTERVALO = 1.1
_ESPERA_429 = 30.0
# 178 páginas de novels em dez/2026; o teto só existe contra paginação sem fim.
_MAX_PAGINAS_CATALOGO = 400
_MAX_PAGINAS_CAPITULOS = 100
# Pausas antes de repetir uma página do catálogo que falhou.
_ESPERAS_CATALOGO = (5.0, 30.0, 60.0)

# Título que só repete o número não acrescenta nada na aba Reader.
_TITULO_GENERICO_RE = re.compile(r"^\s*(?:chapter|ch\.?)\s*\d+(?:\.\d+)?\s*$", re.IGNORECASE)

_ultima_requisicao = 0.0


def _pedir(url: str, access_strategy: str = ACCESS_HTTP) -> RawContent:
    """GET na API respeitando o limite; um 429 espera e tenta mais uma vez."""
    global _ultima_requisicao
    baixar = FETCHERS.get(access_strategy, fetch_http)
    for tentativa in (1, 2):
        espera = _ultima_requisicao + _INTERVALO - time.monotonic()
        if espera > 0:
            time.sleep(espera)
        _ultima_requisicao = time.monotonic()
        raw = baixar(url)
        if tentativa == 2 or "429" not in (raw.diagnostico or ""):
            break
        time.sleep(_ESPERA_429)
    return raw


def _json(raw: RawContent) -> dict | None:
    if raw.status != "ok" or not raw.text:
        return None
    try:
        dados = json.loads(raw.text)
    except ValueError:
        return None
    return dados if isinstance(dados, dict) else None


def _slug_da_url(url: str) -> tuple[str, str | None]:
    """('slug', 'novel'|'comic'|None) de /series/<tipo>/<slug>[/chapter/N]."""
    partes = [p for p in urlparse(url).path.split("/") if p]
    if len(partes) >= 3 and partes[0] == "series" and partes[1] in ("novel", "comic"):
        return partes[2], partes[1]
    if len(partes) >= 2 and partes[0] == "series":
        return partes[1], None
    return "", None


def _capitulos(dados: dict) -> list[dict]:
    return [c for c in dados.get("chapters") or [] if isinstance(c, dict) and isinstance(c.get("number"), (int, float))]


def _episodios(capitulos: list[dict]) -> list[Episodio]:
    # `is_free` já considera moeda e a janela só para assinantes.
    return [Episodio(c["number"], _fmt(c["number"]), c.get("is_free") is True) for c in capitulos]


class NoveldexAdapter(SourceAdapter):
    id = "noveldex"
    display_name = "NovelDex (public catalogue API)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host noveldex.io"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        return host_de_url(url) == "noveldex.io"

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        slug, tipo = _slug_da_url(url)
        if not slug:
            return RawContent("erro", url, diagnostico="URL sem /series/<tipo>/<slug>")
        sufixo = f"?type={tipo}" if tipo else ""
        raw = _pedir(f"{_API}/series/{quote(slug)}{sufixo}", access_strategy)
        dados = _json(raw)
        if dados and dados.get("chapters_truncated"):
            todos = self._todos_os_capitulos(slug, access_strategy)
            if todos is None:
                return RawContent("erro", url, diagnostico="lista paginada de capítulos não respondeu")
            dados["chapters"] = todos
            return RawContent("ok", url, text=json.dumps(dados))
        return RawContent(raw.status, url, text=raw.text, diagnostico=raw.diagnostico)

    def _todos_os_capitulos(self, slug: str, access_strategy: str) -> list[dict] | None:
        todos: list[dict] = []
        for pagina in range(1, _MAX_PAGINAS_CAPITULOS + 1):
            dados = _json(_pedir(f"{_API}/series/{quote(slug)}/chapters?limit=100&order=asc&page={pagina}", access_strategy))
            if dados is None:
                return None  # lista pela metade daria um "último capítulo" errado
            todos.extend(dados.get("chapters") or [])
            if not (dados.get("pagination") or {}).get("has_more"):
                return todos
        return None

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        dados = _json(raw)
        if dados is None or not isinstance(dados.get("chapters"), list):
            return ParseResult(STATUS_INVALIDA, diagnostico="a API do NovelDex não devolveu a lista chapters")
        titulo = dados.get("title") or None
        tipo = _slug_da_url(raw.url)[1]
        tipo_detectado = {"novel": "novel", "comic": "manga"}.get(tipo or "")
        capitulos = _capitulos(dados)
        episodios = _episodios(capitulos)
        lancado = ultimo_lancado(episodios)
        if lancado is None:
            return ParseResult(STATUS_VAZIA, diagnostico="obra sem capítulos", titulo_site=titulo)
        tem_pago, livre = ultimo_livre(episodios)
        if tem_pago and livre is None:
            livre = 0  # a lista é completa: nenhum capítulo é livre
        if livre is not None and livre >= lancado:
            livre = None
        mais_novo = max(capitulos, key=lambda c: c["number"])
        return ParseResult(
            STATUS_OK,
            titulo_site=titulo,
            ultimo_capitulo=lancado,
            link_capitulo=mais_novo.get("url") or raw.url,
            tipo_detectado=tipo_detectado,
            ultimo_capitulo_livre=livre,
        )

    # --- Aba Reader ---------------------------------------------------------

    def listar_capitulos(self, raw: RawContent) -> list[CapituloDetectado] | None:
        dados = _json(raw)
        if dados is None or not isinstance(dados.get("chapters"), list):
            return None
        saida = []
        for c in _capitulos(dados):
            numero = _fmt(c["number"])
            bloqueado = c.get("is_free") is not True
            titulo = (c.get("title") or "").strip()
            abre_em = c.get("early_access_until")
            saida.append(
                CapituloDetectado(
                    chave=chave_capitulo(numero, False),
                    numero=numero,
                    numero_texto=f"Chapter {numero}",
                    titulo=None if _TITULO_GENERICO_RE.match(titulo) else titulo or None,
                    url=None if bloqueado else c.get("url"),
                    bloqueado=bloqueado,
                    disponivel_em=abre_em[:10] if bloqueado and abre_em else None,
                    ordem=numero,
                )
            )
        desempatar_chaves(saida)
        return saida

    # --- Catálogo e busca ---------------------------------------------------

    @staticmethod
    def _obras(itens: list, com_alternativos: bool = False) -> list[tuple[str, str]]:
        saida = []
        for item in itens:
            if not isinstance(item, dict) or not item.get("slug") or not item.get("title"):
                continue
            url = f"{_BASE}/series/novel/{item['slug']}"
            titulos = [item["title"]]
            if com_alternativos:
                titulos += [item.get("original_title"), *(item.get("alternative_titles") or [])]
            saida.extend((t, url) for t in titulos if isinstance(t, str) and t.strip())
        return saida

    def _baixar_catalogo(self) -> list[tuple[str, str]]:
        catalogo: list[tuple[str, str]] = []
        for pagina in range(1, _MAX_PAGINAS_CATALOGO + 1):
            params = urlencode({"type": "novel", "limit": 50, "sort": "alphabetical", "page": pagina})
            raw = _pedir(f"{_API}/series?{params}")
            for espera in _ESPERAS_CATALOGO:
                if _json(raw) is not None:
                    break
                time.sleep(espera)
                raw = _pedir(f"{_API}/series?{params}")
            dados = _json(raw)
            if dados is None:
                # Fica no log: catálogo pela metade parece sucesso em todo o resto.
                motivo = raw.diagnostico or "resposta não é JSON"
                print(f"  noveldex: catálogo incompleto, parou na página {pagina} ({motivo})")
                break
            catalogo.extend(self._obras(dados.get("data") or []))
            if not (dados.get("pagination") or {}).get("has_more"):
                break
        return list(dict.fromkeys(catalogo))

    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        return catalogo_obras.em_cache((self.id, _BASE), self._baixar_catalogo)

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        termo = titulo.strip()[:100]
        if len(termo) < 2:
            return []
        params = urlencode({"q": termo, "type": "novel", "limit": 20})
        dados = _json(_pedir(f"{_API}/search?{params}"))
        return self._obras((dados or {}).get("results") or [], com_alternativos=True)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return catalogo_obras.url_absoluta_ou(url, slug, lambda s: f"{_BASE}/series/novel/{s}")
