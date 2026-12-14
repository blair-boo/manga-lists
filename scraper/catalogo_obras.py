"""
Catálogo e busca de obras para os adaptadores que antes só liam capítulos
(magustoon, ezmanga, ts_theme, madara). Ver o diagnóstico de 14/12/2026
(passo 1 do plano de scrapers): cada família tem uma listagem ou busca
pública, e este módulo concentra a leitura delas pra não espalhar
paginação, cache e parsing de sitemap por quatro classes.

Contrato (o mesmo do CmsGenericoAdapter e do TempletoonsAdapter, usado por
update_obras.py e discover_fontes.py): `listar_catalogo(url)` e
`buscar(url, titulo)` devolvem `[(titulo, identificador), ...]`, e
`url_da_fonte(url, identificador)` monta a URL da obra. Nos temas
WordPress a pasta da obra muda por site (/manga/, /series/, /comics/),
então o identificador é a própria URL absoluta da obra; nos sitemaps de
/series/<slug> é o slug.

Nada aqui levanta exceção por causa do site: erro de rede, bloqueio ou
HTML fora do formato viram lista vazia (o estágio registra "0 títulos" e
segue para o próximo domínio).

Funções recebem `baixar` (url -> RawContent) para os testes não tocarem rede;
em produção é `fetch_http`, o mesmo acesso dos capítulos.
"""

import html
import os
import re
import time
from collections.abc import Callable
from urllib.parse import quote, urljoin, urlparse

from bs4 import BeautifulSoup

from adapter_base import RawContent, fetch_http
from common import host_de_url

Baixar = Callable[[str], RawContent]
Catalogo = list[tuple[str, str]]

# Teto de páginas por varredura de listagem (ts_theme, madara). É trava de
# custo e de segurança contra paginação que nunca acaba, não o tamanho real
# do acervo: 32 obras por página no ts_theme, então 60 páginas ~ 1900 obras.
# Configurável por CATALOGO_MAX_PAGINAS (0 = usa o teto máximo).
_MAX_PAGINAS_PADRAO = 60
_MAX_PAGINAS_TETO = 400
_DELAY_ENTRE_PAGINAS = 1.0  # segundos, para não martelar sites pequenos
_MAX_SITEMAPS_FILHOS = 20


def max_paginas() -> int:
    try:
        v = int(os.environ.get("CATALOGO_MAX_PAGINAS", str(_MAX_PAGINAS_PADRAO)))
    except ValueError:
        v = _MAX_PAGINAS_PADRAO
    if v <= 0:
        return _MAX_PAGINAS_TETO
    return min(v, _MAX_PAGINAS_TETO)


# --- Cache por execução ------------------------------------------------------
#
# discover_fontes.py chama `buscar()` uma vez por obra da biblioteca. Nos
# sites sem busca própria (sitemap), `buscar()` devolve o catálogo inteiro,
# e sem cache isso baixaria o mesmo sitemap milhares de vezes numa run.

_CACHE: dict[tuple[str, str], Catalogo] = {}


def em_cache(chave: tuple[str, str], gerar: Callable[[], Catalogo]) -> Catalogo:
    if chave not in _CACHE:
        catalogo = gerar()
        if not catalogo:
            # Não guarda resultado vazio: pode ter sido falha passageira.
            return catalogo
        _CACHE[chave] = catalogo
    return _CACHE[chave]


def limpar_cache() -> None:
    _CACHE.clear()


# --- Utilidades --------------------------------------------------------------


def titulo_de_slug(slug: str) -> str:
    """'the-duke-s-daughter' -> 'The Duke S Daughter'. Só para casar título quando o sitemap não traz nome."""
    return re.sub(r"\s+", " ", slug.replace("-", " ").replace("_", " ")).strip().title()


def raiz(url: str) -> str:
    """'https://www.site.com/qualquer/coisa' -> 'https://www.site.com' (mantém o www do url_base)."""
    p = urlparse(url if "://" in url else f"https://{url}")
    return f"{p.scheme or 'https'}://{p.netloc}"


def url_absoluta_ou(url_base: str, identificador: str, montar: Callable[[str], str]) -> str:
    """Identificador que já é URL absoluta passa direto; senão `montar(slug)`."""
    if identificador.startswith(("http://", "https://")):
        return identificador
    return montar(identificador)


def _mesmo_host(url: str, url_base: str) -> bool:
    return host_de_url(url) == host_de_url(url_base)


def _sem_duplicatas(itens: Catalogo) -> Catalogo:
    vistos: set[str] = set()
    saida: Catalogo = []
    for titulo, ident in itens:
        if ident in vistos:
            continue
        vistos.add(ident)
        saida.append((titulo, ident))
    return saida


# --- Sitemap (magustoon, nyxscans, ezmanga) ---------------------------------
#
# Conferido no Chrome em 14/12/2026: magustoon.org/sitemaps/series.xml (956
# obras), nyxscans.com/series-sitemap.xml (862; o /sitemaps/series.xml dá
# 404 lá) e ezmanga.org/sitemaps/series.xml (862). Todos <urlset> com
# <loc>https://<host>/series/<slug></loc>.

_LOC_RE = re.compile(r"<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*</loc>", re.IGNORECASE)


def slugs_do_sitemap(xml: str, url_base: str, pasta: str = "series") -> list[str]:
    """
    Slugs das obras num sitemap de URLs `/<pasta>/<slug>` do próprio host.
    URLs de capítulo (`/<pasta>/<slug>/chapter-N`) e de outros hosts ficam de fora.
    """
    slugs: list[str] = []
    for loc in _LOC_RE.findall(xml or ""):
        # nyxscans escapa o apóstrofo (&apos;) no sitemap; magustoon não.
        loc = html.unescape(loc)
        if not _mesmo_host(loc, url_base):
            continue
        partes = [p for p in urlparse(loc).path.split("/") if p]
        if len(partes) == 2 and partes[0] == pasta:
            slugs.append(partes[1])
    return list(dict.fromkeys(slugs))


def catalogo_por_sitemap(
    url_base: str, caminhos: tuple[str, ...], pasta: str = "series", baixar: Baixar = fetch_http
) -> Catalogo:
    """
    Tenta cada caminho de sitemap até um devolver obras. Se o arquivo for um
    índice (<sitemapindex>), segue os sitemaps filhos que parecem de séries.
    """
    base = raiz(url_base)
    for caminho in caminhos:
        raw = baixar(base + caminho)
        if raw.status != "ok" or not raw.text:
            continue
        xml = raw.text
        if "<sitemapindex" in xml.lower():
            filhos = [html.unescape(u) for u in _LOC_RE.findall(xml) if _mesmo_host(u, base) and pasta in u.lower()]
            slugs: list[str] = []
            for filho in filhos[:_MAX_SITEMAPS_FILHOS]:
                raw_filho = baixar(filho)
                if raw_filho.status == "ok" and raw_filho.text:
                    slugs.extend(slugs_do_sitemap(raw_filho.text, base, pasta))
            slugs = list(dict.fromkeys(slugs))
        else:
            slugs = slugs_do_sitemap(xml, base, pasta)
        if slugs:
            return [(titulo_de_slug(s), s) for s in slugs]
    return []


# --- ts_theme (Themesia) -----------------------------------------------------
#
# Confirmado no recorte real do nyraxmanga (fixtures/reais/
# ts_theme_catalogo_nyraxmanga.html): a listagem /manga/?page=N&order=update
# traz 32 obras por página em `.bs > .bsx > a[href][title]`, com a próxima
# página em `.hpage a.r`. A busca `?s=<termo>` devolve o mesmo bloco `.bsx`.
# Conferido no Chrome em 14/12/2026: kingofshojo (40 por página) e arenascan
# (20 por página) usam a mesma listagem, mas a próxima página vem em
# `.pagination a.next`; a página depois da última vem sem `.bsx`.

_TS_PASTAS = ("manga", "series", "comics")


def obras_ts_theme(html: str, url_base: str) -> Catalogo:
    soup = BeautifulSoup(html or "", "lxml")
    itens: Catalogo = []
    for a in soup.select(".bsx > a[href]"):
        href = urljoin(url_base, a["href"])
        if not _mesmo_host(href, url_base):
            continue
        tt = a.select_one(".tt")
        titulo = (a.get("title") or (tt.get_text(" ", strip=True) if tt else "") or "").strip()
        if titulo:
            itens.append((titulo, href))
    return _sem_duplicatas(itens)


def _ts_tem_proxima(html: str) -> bool:
    soup = BeautifulSoup(html or "", "lxml")
    return soup.select_one(".hpage a.r[href], .pagination a.next[href]") is not None


def catalogo_ts_theme(url_base: str, baixar: Baixar = fetch_http, delay: float = _DELAY_ENTRE_PAGINAS) -> Catalogo:
    base = raiz(url_base)
    limite = max_paginas()
    for pasta in _TS_PASTAS:
        catalogo: Catalogo = []
        vistos: set[str] = set()
        for pagina in range(1, limite + 1):
            raw = baixar(f"{base}/{pasta}/?page={pagina}&order=update")
            if raw.status != "ok" or not raw.text:
                break
            obras = obras_ts_theme(raw.text, base)
            novas = [(t, u) for t, u in obras if u not in vistos]
            if not novas:
                break
            for t, u in novas:
                vistos.add(u)
                catalogo.append((t, u))
            if not _ts_tem_proxima(raw.text):
                break
            if delay:
                time.sleep(delay)
        if catalogo:
            return catalogo
        # Pasta sem listagem (404 ou HTML sem .bsx): tenta a próxima.
    return []


def buscar_ts_theme(url_base: str, titulo: str, baixar: Baixar = fetch_http) -> Catalogo:
    base = raiz(url_base)
    raw = baixar(f"{base}/?s={quote(titulo)}")
    if raw.status != "ok" or not raw.text:
        return []
    return obras_ts_theme(raw.text, base)


# --- Madara (WordPress + tema Madara) ----------------------------------------
#
# A busca do tema (`?s=<termo>&post_type=wp-manga`) lista cada obra em
# `.c-tabs-item__content` com o link do título em `.post-title a`. Com termo
# vazio ela vira a listagem do acervo inteiro, paginada em /page/N/, sem
# depender da pasta das obras (/manga/, /series/, /novel/), que muda por site.
# `m_orderby=latest` põe primeiro as obras atualizadas há pouco, que são as
# que sobram quando o teto de páginas corta um acervo grande.
#
# Conferido no Chrome em 14/12/2026: sleepytranslations (145 obras, 16 por
# página, pasta /series/) e manhwatop (11.322 obras, 12 por página, pasta
# /manga/). Página depois da última responde 200 sem nenhum bloco.


def obras_madara(html: str, url_base: str) -> Catalogo:
    soup = BeautifulSoup(html or "", "lxml")
    blocos = soup.select(".c-tabs-item__content") or soup.select(".page-item-detail")
    itens: Catalogo = []
    for bloco in blocos:
        a = bloco.select_one(".post-title a[href]") or bloco.select_one("h3 a[href], h4 a[href]")
        if a is None:
            continue
        href = urljoin(url_base, a["href"])
        titulo = a.get_text(" ", strip=True)
        if titulo and _mesmo_host(href, url_base):
            itens.append((titulo, href))
    return _sem_duplicatas(itens)


def catalogo_madara(url_base: str, baixar: Baixar = fetch_http, delay: float = _DELAY_ENTRE_PAGINAS) -> Catalogo:
    base = raiz(url_base)
    catalogo: Catalogo = []
    vistos: set[str] = set()
    for pagina in range(1, max_paginas() + 1):
        prefixo = "" if pagina == 1 else f"/page/{pagina}"
        raw = baixar(f"{base}{prefixo}/?s=&post_type=wp-manga&m_orderby=latest")
        if raw.status != "ok" or not raw.text:
            break  # 404 depois da última página, ou bloqueio
        novas = [(t, u) for t, u in obras_madara(raw.text, base) if u not in vistos]
        if not novas:
            break
        for t, u in novas:
            vistos.add(u)
            catalogo.append((t, u))
        if delay:
            time.sleep(delay)
    return catalogo


def buscar_madara(url_base: str, titulo: str, baixar: Baixar = fetch_http) -> Catalogo:
    base = raiz(url_base)
    raw = baixar(f"{base}/?s={quote(titulo)}&post_type=wp-manga")
    if raw.status != "ok" or not raw.text:
        return []
    return obras_madara(raw.text, base)
