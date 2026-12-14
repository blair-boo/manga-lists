"""
Adaptadores das plataformas oficiais e de sites com capítulo pago (passo 3 do
plano de scrapers, 14/12/2026): tapas, webtoons, manta, tappytoon, luacomic e
anubis.

Todos leem só o que o site entrega sem login (HTML do servidor, __NEXT_DATA__
ou JSON público). Formatos conferidos no Chrome do Mac em 14/12/2026; os
recortes reais ficam em scraper/tests/fixtures/reais/.

Além do último capítulo lançado, estes adaptadores relatam o último capítulo
LIVRE (`ParseResult.ultimo_capitulo_livre`), porque nesses sites os capítulos
novos costumam ser pagos. A regra está em `ultimo_livre`.

Todos reconhecem o site pelo host (sem request): são sites únicos, e o
designar não precisa baixar nada pra saber quem é quem.
"""

import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import urlparse

import catalogo_obras
from adapter_base import (
    ACCESS_HTTP,
    FETCHERS,
    ParseResult,
    RawContent,
    SourceAdapter,
    STATUS_BLOQUEADO,
    STATUS_ERRO,
    STATUS_INVALIDA,
    STATUS_OK,
    STATUS_VAZIA,
    fetch_http,
)
from common import host_de_url
from tipo_titulo import detectar_tipo, extrair_titulo_pagina

# --- Peças comuns ------------------------------------------------------------


@dataclass
class Episodio:
    """Um episódio como os adaptadores daqui enxergam: posição, número mostrado e se é livre."""

    ordem: float  # posição no site (scene, ord, order...): sempre crescente
    numero: float | None  # número do título ("Episode 41"), quando tem
    livre: bool


# "Episode 41", "S2 Episode 41", "Ep. 3", "Chapter 12.5", ou "12. Título" no começo.
_NUMERO_TITULO_RE = re.compile(r"\b(?:episode|ep\.?|chapter|ch\.?)\s*(\d+(?:\.\d+)?)", re.IGNORECASE)
_NUMERO_INICIAL_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*[.:)\-]")


def numero_do_titulo(titulo: str | None) -> float | None:
    """Número que o site mostra no título do episódio, ou None (Prologue, Special, SE 17...)."""
    if not titulo:
        return None
    m = _NUMERO_TITULO_RE.search(titulo) or _NUMERO_INICIAL_RE.search(titulo)
    return _fmt(float(m.group(1))) if m else None


def _fmt(n: float) -> float:
    return int(n) if float(n).is_integer() else float(n)


def _numero(ep: Episodio, usar_titulo: bool) -> float:
    return ep.numero if usar_titulo and ep.numero is not None else _fmt(ep.ordem)


def _usar_titulo(episodios: list[Episodio]) -> bool:
    """Usa o número do título quando a lista tem algum; senão, a posição."""
    return any(e.numero is not None for e in episodios)


def ultimo_lancado(episodios: list[Episodio]) -> float | None:
    """
    Maior número entre os episódios. O número é o do título quando a lista
    tem títulos numerados (é o que a usuária vê: na Manta "S3 Episode 81" é o
    ord 82, porque o Prologue ocupa o 1); senão, a posição no site.
    """
    if not episodios:
        return None
    usar = _usar_titulo(episodios)
    numeros = [e.numero for e in episodios if e.numero is not None] if usar else [e.ordem for e in episodios]
    return _fmt(max(numeros))


def ultimo_livre(episodios: list[Episodio]) -> tuple[bool, float | None]:
    """
    (tem capítulo pago?, último livre) de uma lista de episódios.

    "Último livre" é até onde dá pra ler sem pagar, de forma contínua: o
    episódio livre mais avançado ANTES do primeiro pago. Um livre solto
    depois do paywall (no Tapas, um episódio especial de graça no meio dos
    pagos) não conta, porque não dá pra chegar nele lendo em ordem.

    Sem episódio pago: (False, None), ou seja, tudo o que foi lançado é livre.
    Com pago mas sem nenhum livre antes dele na lista: (True, None), livre
    desconhecido (a lista que o site mostra não chega até lá).
    """
    pagos = [e.ordem for e in episodios if not e.livre]
    if not pagos:
        return False, None
    primeiro_pago = min(pagos)
    livres = [e for e in episodios if e.livre and e.ordem < primeiro_pago]
    if not livres:
        return True, None
    usar = _usar_titulo(episodios)
    candidatos = [e for e in livres if not usar or e.numero is not None] or livres
    melhor = max(candidatos, key=lambda e: e.ordem)
    return True, _numero(melhor, usar)


def _resultado(
    raw: RawContent,
    episodios: list[Episodio],
    link: str | None = None,
    titulo: str | None = None,
    status_pub: str | None = None,
) -> ParseResult:
    """ParseResult OK (ou vazio) a partir da lista de episódios."""
    lancado = ultimo_lancado(episodios)
    if lancado is None:
        return ParseResult(STATUS_VAZIA, diagnostico="página reconhecida, sem episódios", titulo_site=titulo)
    _, livre = ultimo_livre(episodios)
    if livre is not None and livre >= lancado:
        livre = None
    return ParseResult(
        STATUS_OK,
        titulo_site=titulo or None,
        ultimo_capitulo=lancado,
        link_capitulo=link or raw.url,
        tipo_detectado=detectar_tipo(raw.url, raw.text or ""),
        status_publicacao_detectado=status_pub,
        ultimo_capitulo_livre=livre,
    )


def _falha_de_acesso(raw: RawContent) -> ParseResult | None:
    if raw.status == "acesso_bloqueado":
        return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
    if raw.status != "ok" or not raw.text:
        return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")
    return None


_NEXT_DATA_RE = re.compile(r'<script[^>]+id=["\']__NEXT_DATA__["\'][^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)


def next_data(html: str) -> dict | None:
    m = _NEXT_DATA_RE.search(html or "")
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except ValueError:
        return None


def _baixar(url: str, access_strategy: str) -> RawContent:
    return FETCHERS.get(access_strategy, fetch_http)(url)


# --- Tapas (tapas.io / m.tapas.io) --------------------------------------------
#
# A página /series/<slug>/info traz o id da série na meta
# `tapastic://series/<id>/info`. Os episódios vêm do JSON público
# /series/<id>/episodes?page=N&sort=NEWEST|OLDEST&max_limit=20 (sem login;
# max_limit acima de 20 dá erro 500). Cada episódio tem `scene` (posição),
# `title` e `free` (false = pago; os livres podem aparecer soltos no meio).

_TAPAS_ID_RE = re.compile(r"tapastic://series/(\d+)")
_TAPAS_MAX_PAGINAS_ANTIGOS = 10


class TapasAdapter(SourceAdapter):
    id = "tapas"
    display_name = "Tapas (public episodes JSON)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host tapas.io or m.tapas.io"
    dependencias_externas = ()

    HOSTS = ("tapas.io", "m.tapas.io")

    def matches(self, url: str) -> bool:
        return host_de_url(url) in self.HOSTS

    @staticmethod
    def url_info(url: str) -> str:
        partes = [p for p in urlparse(url).path.split("/") if p]
        slug = partes[1] if len(partes) >= 2 and partes[0] == "series" else ""
        return f"https://tapas.io/series/{slug}/info"

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        """
        Monta um JSON próprio com o que o parse precisa: título, id, a 1ª
        página dos mais novos e as primeiras páginas dos mais antigos (só até
        achar o primeiro pago, que é o que define o último livre).
        """
        info = _baixar(self.url_info(url), access_strategy)
        if info.status != "ok" or not info.text:
            return info
        m = _TAPAS_ID_RE.search(info.text)
        if not m:
            return RawContent("ok", url, text=json.dumps({"erro": "id da série não encontrado na página"}))
        serie = m.group(1)
        base = f"https://tapas.io/series/{serie}/episodes?max_limit=20"

        def pagina(ordem: str, n: int) -> list[dict] | None:
            raw = _baixar(f"{base}&sort={ordem}&page={n}", access_strategy)
            if raw.status != "ok" or not raw.text:
                return None
            try:
                return ((json.loads(raw.text) or {}).get("data") or {}).get("episodes") or []
            except ValueError:
                return None

        novos = pagina("NEWEST", 1)
        if novos is None:
            return RawContent("erro", url, diagnostico="JSON de episódios do Tapas não respondeu")
        antigos: list[dict] = []
        if any(not e.get("free") for e in novos):
            for n in range(1, _TAPAS_MAX_PAGINAS_ANTIGOS + 1):
                lote = pagina("OLDEST", n)
                if not lote:
                    break
                antigos.extend(lote)
                if any(not e.get("free") for e in lote) or len(lote) < 20:
                    break
        texto = json.dumps(
            {"serie": serie, "titulo": extrair_titulo_pagina(info.text), "novos": novos, "antigos": antigos}
        )
        return RawContent("ok", url, text=texto)

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        try:
            dados = json.loads(raw.text)
        except ValueError:
            return ParseResult(STATUS_INVALIDA, diagnostico="resposta do Tapas não é JSON")
        if dados.get("erro"):
            return ParseResult(STATUS_INVALIDA, diagnostico=dados["erro"])
        por_scene: dict[float, Episodio] = {}
        for e in (dados.get("novos") or []) + (dados.get("antigos") or []):
            if not isinstance(e, dict) or not isinstance(e.get("scene"), (int, float)):
                continue
            por_scene[e["scene"]] = Episodio(e["scene"], numero_do_titulo(e.get("title")), bool(e.get("free")))
        if not por_scene and "novos" not in dados:
            return ParseResult(STATUS_INVALIDA, diagnostico="JSON sem lista de episódios")
        titulo = re.sub(r"^\s*Read\s+|\s*\|\s*Tapas.*$", "", dados.get("titulo") or "")
        return _resultado(raw, list(por_scene.values()), titulo=titulo)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return f"https://tapas.io/series/{slug}/info"


# --- WEBTOON (www.webtoons.com / m.webtoons.com) ------------------------------
#
# A página /list?title_no=N vem renderizada no servidor: <ul id="_listUl"> com
# <li data-episode-no="N">, o mais novo primeiro. Só aparecem os episódios
# livres (os de Fast Pass ficam no app), então não há último livre separado.
# O m.webtoons.com tem a mesma URL no www.

_WEBTOONS_LI_RE = re.compile(
    r'<li[^>]*data-episode-no="(\d+)"[^>]*>.*?<a[^>]*href="([^"]+)".*?<span class="subj"><span>([^<]*)</span>',
    re.IGNORECASE | re.DOTALL,
)


class WebtoonsAdapter(SourceAdapter):
    id = "webtoons"
    display_name = "WEBTOON (server-rendered episode list)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host webtoons.com or m.webtoons.com"
    dependencias_externas = ()

    HOSTS = ("webtoons.com", "m.webtoons.com")

    def matches(self, url: str) -> bool:
        return host_de_url(url) in self.HOSTS

    @staticmethod
    def url_desktop(url: str) -> str:
        p = urlparse(url)
        return p._replace(scheme="https", netloc="www.webtoons.com").geturl()

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        raw = _baixar(self.url_desktop(url), access_strategy)
        return RawContent(raw.status, url, text=raw.text, diagnostico=raw.diagnostico)

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        itens = _WEBTOONS_LI_RE.findall(raw.text)
        if not itens:
            if "_listUl" in raw.text:
                return ParseResult(STATUS_VAZIA, diagnostico="lista de episódios vazia")
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei ul#_listUl (não é a página /list da obra?)")
        episodios = [Episodio(float(no), numero_do_titulo(titulo), True) for no, _, titulo in itens]
        no_mais_novo, href, _ = max(itens, key=lambda x: int(x[0]))
        link = href if href.startswith("http") else f"https://www.webtoons.com{href}"
        titulo = re.sub(r"\s*\|\s*WEBTOON\s*$", "", extrair_titulo_pagina(raw.text))
        return _resultado(raw, episodios, link=link, titulo=titulo)


# --- Manta (manta.net) --------------------------------------------------------
#
# Next.js (pages router). A página /en/series/<slug>?seriesId=N traz TODOS os
# episódios em props.pageProps.initialSeries.episodes: `ord` (posição),
# `data.title` ("S2 Episode 41"), `openAt` e `lockData.state`. Sem o
# seriesId a página dá 404. Estados vistos em 14/12/2026: 110 = livre (os
# primeiros episódios), 20 = "Free Pass a cada 24 h" (espera), 30 e 40 =
# só comprando. Só o 110 conta como livre: o resto exige moeda ou espera.
# Links de campanha (/en/campaign/<nome>?id=N) apontam pra série num
# <a href="/en/series/<slug>?seriesId=N">: o fetch segue o primeiro.

_MANTA_LIVRE = 110
_MANTA_SERIE_HREF_RE = re.compile(r'href="(/[a-z]{2}/series/[^"?]+\?seriesId=\d+)"')


class MantaAdapter(SourceAdapter):
    id = "manta"
    display_name = "Manta (__NEXT_DATA__ episodes)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host manta.net"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        return host_de_url(url) == "manta.net"

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        raw = _baixar(url, access_strategy)
        if raw.status == "ok" and raw.text and "seriesId=" not in url:
            m = _MANTA_SERIE_HREF_RE.search(raw.text)
            if m:
                return _baixar(f"https://manta.net{m.group(1)}", access_strategy)
        return raw

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        dados = next_data(raw.text)
        serie = ((dados or {}).get("props") or {}).get("pageProps", {}).get("initialSeries") if dados else None
        if not isinstance(serie, dict) or not isinstance(serie.get("episodes"), list):
            if dados and dados.get("page") == "/404":
                return ParseResult(STATUS_INVALIDA, diagnostico="página 404: a URL precisa do ?seriesId=N")
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei initialSeries.episodes no __NEXT_DATA__")
        agora = datetime.now(timezone.utc)
        episodios = []
        for e in serie["episodes"]:
            if not isinstance(e, dict) or not isinstance(e.get("ord"), (int, float)):
                continue
            if _no_futuro(e.get("openAt"), agora):
                continue
            estado = (e.get("lockData") or {}).get("state")
            titulo = (e.get("data") or {}).get("title")
            episodios.append(Episodio(e["ord"], numero_do_titulo(titulo), estado == _MANTA_LIVRE))
        titulo = ((serie.get("data") or {}).get("title") or {}).get("en") if isinstance(serie.get("data"), dict) else None
        return _resultado(raw, episodios, titulo=titulo)


def _no_futuro(quando: str | None, agora: datetime) -> bool:
    if not quando:
        return False
    try:
        return datetime.fromisoformat(quando.replace("Z", "+00:00")) > agora
    except ValueError:
        return False


# --- Tappytoon (tappytoon.com) ------------------------------------------------
#
# Next.js + Redux. O __NEXT_DATA__ de /en/book/<slug> traz a obra em
# props.initialState.entities.comics (totalChaptersCount, freeChaptersCount,
# isCompleted, isHiatus) e só os 40 PRIMEIROS capítulos em entities.chapters
# (order 0.., title "Episode N", isFree). O resto vem de uma API que exige
# token, então o último lançado sai da contagem: número do título do último
# capítulo carregado + (total - 1 - order dele). Ex. real: Marriage of
# Convenience, 141 capítulos, 40 carregados, "Episode 40" no order 39.

_TAPPY_STATUS = {"isCompleted": "Completed", "isHiatus": "Hiatus"}


class TappytoonAdapter(SourceAdapter):
    id = "tappytoon"
    display_name = "Tappytoon (__NEXT_DATA__ chapters)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host tappytoon.com"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        return host_de_url(url) == "tappytoon.com"

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        dados = next_data(raw.text)
        entidades = (((dados or {}).get("props") or {}).get("initialState") or {}).get("entities") or {}
        capitulos = [c for c in (entidades.get("chapters") or {}).values() if isinstance(c, dict)]
        capitulos = [c for c in capitulos if isinstance(c.get("order"), (int, float)) and c.get("isPublished", True)]
        if not dados or "chapters" not in entidades:
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei entities.chapters no __NEXT_DATA__")
        if not capitulos:
            return ParseResult(STATUS_VAZIA, diagnostico="obra sem capítulos publicados")

        obra = next((c for c in (entidades.get("comics") or {}).values() if isinstance(c, dict)), {})
        episodios = [Episodio(c["order"], numero_do_titulo(c.get("title")), bool(c.get("isFree"))) for c in capitulos]
        total = obra.get("totalChaptersCount")
        maior_order = max(e.ordem for e in episodios)

        # Deslocamento entre order e o número do título (Episode 1 no order 0
        # dá +1; obra que começa no Episode 0 dá 0).
        numerados = [e for e in episodios if e.numero is not None]
        ref = max(numerados, key=lambda e: e.ordem) if numerados else None
        desloc = ref.numero - ref.ordem if ref else 1

        if isinstance(total, int) and total - 1 > maior_order:
            # Lista truncada: completa com episódios "virtuais" até o total.
            gratis = obra.get("freeChaptersCount")
            for order in range(int(maior_order) + 1, total):
                livre = isinstance(gratis, int) and order < gratis and all(e.livre for e in episodios)
                episodios.append(Episodio(order, _fmt(order + desloc), livre))

        status_pub = next((v for k, v in _TAPPY_STATUS.items() if obra.get(k)), None)
        if status_pub is None and obra:
            status_pub = "Ongoing"
        titulo = re.sub(r"\s*-\s*Official Comic.*$|\s*\|\s*Tappytoon.*$", "", extrair_titulo_pagina(raw.text))
        return _resultado(raw, episodios, titulo=obra.get("title") or titulo, status_pub=status_pub)


# --- Lua Comic (luacomic.org) -------------------------------------------------
#
# Next.js (App Router) com dados no formato HeanCMS dentro do payload RSC
# (aspas escapadas): cada capítulo tem chapter_name, chapter_slug e price
# (0 = livre). A página da obra traz a 1ª página da lista (12 capítulos, o
# mais novo primeiro); as outras vêm por JS. Se as 12 forem pagas, o último
# livre fica desconhecido. Catálogo em /sitemaps/series.xml (índice).

_LUA_CAP_RE = re.compile(
    r'"chapter_name":"([^"]*)"[^{}]*?"chapter_slug":"([^"]*)"[^{}]*?"price":(\d+)', re.IGNORECASE
)


class LuacomicAdapter(SourceAdapter):
    id = "luacomic"
    display_name = "Lua Comic (HeanCMS data in Next.js)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host luacomic.org"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        return host_de_url(url) == "luacomic.org"

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        texto = raw.text.replace('\\"', '"')
        slug_obra = ([p for p in urlparse(raw.url).path.split("/") if p] + ["", ""])[1]
        vistos: dict[str, tuple[str, int]] = {}
        for nome, slug, preco in _LUA_CAP_RE.findall(texto):
            vistos.setdefault(slug, (nome, int(preco)))
        if not vistos:
            if "chapter_name" in texto or f"/series/{slug_obra}" in texto:
                return ParseResult(STATUS_VAZIA, diagnostico="obra reconhecida, sem capítulos na página")
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei chapter_name/price no payload")
        episodios = []
        for slug, (nome, preco) in vistos.items():
            numero = numero_do_titulo(nome) or numero_do_titulo(slug.replace("-", " "))
            if numero is not None:
                episodios.append(Episodio(numero, numero, preco == 0))
        if not episodios:
            return ParseResult(STATUS_VAZIA, diagnostico="capítulos sem número no nome")
        mais_novo = max(vistos.items(), key=lambda kv: numero_do_titulo(kv[1][0]) or -1)[0]
        link = f"https://luacomic.org/series/{slug_obra}/{mais_novo}" if slug_obra else None
        titulo = re.sub(r"\s*-\s*Lua Comic\s*$", "", extrair_titulo_pagina(raw.text))
        pr = _resultado(raw, episodios, link=link, titulo=titulo)
        if pr.status == STATUS_OK and pr.ultimo_capitulo_livre is None and all(not e.livre for e in episodios):
            pr.diagnostico = "último livre desconhecido: a 1ª página só tem capítulos pagos"
        return pr

    _SITEMAPS = ("/sitemaps/series.xml", "/sitemap.xml")

    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        base = "https://luacomic.org"
        return catalogo_obras.em_cache(
            (self.id, base), lambda: catalogo_obras.catalogo_por_sitemap(base, self._SITEMAPS)
        )

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        return self.listar_catalogo(url)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return catalogo_obras.url_absoluta_ou(url, slug, lambda s: f"https://luacomic.org/series/{s}")


# --- Anubis Scans (anubisscans.com) -------------------------------------------
#
# Saiu do WordPress/Madara (dez/2026) para um tema próprio. A página da obra
# lista os capítulos em <a class="chapter-row"> (os 100 mais novos); os pagos
# (moedas) têm a classe "chapter-locked". Ex. real: 416 lançados, 319 a 416
# travados, 318 livre.

_ANUBIS_ROW_RE = re.compile(r'<a\s+class="chapter-row([^"]*)"\s+href="([^"]+)"', re.IGNORECASE)
_ANUBIS_NUM_RE = re.compile(r"/chapter-(\d+(?:[.-]\d+)?)/?$")


class AnubisAdapter(SourceAdapter):
    id = "anubis"
    display_name = "Anubis Scans (own theme, locked chapters)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host anubisscans.com"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        return host_de_url(url) == "anubisscans.com"

    def parse(self, raw: RawContent) -> ParseResult:
        falha = _falha_de_acesso(raw)
        if falha:
            return falha
        linhas = []
        for classes, href in _ANUBIS_ROW_RE.findall(raw.text):
            m = _ANUBIS_NUM_RE.search(href)
            if m:
                numero = _fmt(float(m.group(1).replace("-", ".")))
                linhas.append((numero, href, "chapter-locked" not in classes))
        if not linhas:
            if "chapter-row" in raw.text or "/theme/assets/" in raw.text:
                return ParseResult(STATUS_VAZIA, diagnostico="obra reconhecida, sem capítulos")
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei a.chapter-row (tema mudou ou URL antiga)")
        episodios = [Episodio(n, n, livre) for n, _, livre in linhas]
        _, href, _ = max(linhas, key=lambda x: x[0])
        link = href if href.startswith("http") else f"https://anubisscans.com{href}"
        titulo = re.sub(r"\s*[–-]\s*Read Online.*$", "", extrair_titulo_pagina(raw.text))
        return _resultado(raw, episodios, link=link, titulo=titulo)

