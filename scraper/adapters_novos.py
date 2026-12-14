"""
Adaptadores novos (ver HANDOUT_SCRAPERS_NOVELSHUB_TS_MADARA): novelshub,
readhive, ts_theme, mgread, madara, vymanga, mangafox, sakuraze.

Módulo separado do `adapters.py` só por tamanho — reusa a mesma interface
(`SourceAdapter`, `RawContent`, `ParseResult`, fetchers, `STATUS_*`) definida
lá. `adapters.py` importa e registra as classes daqui.

Todas as famílias foram verificadas contra HTML real (fetch direto, IP deste
ambiente) em 2026-07-17, o que corrigiu algumas premissas do handout — cada
classe documenta a correção quando houve uma.
"""

import json
import os
import re
import sys
import time
from urllib.parse import urljoin, urlparse
from xml.etree import ElementTree

import requests

from adapter_base import (
    ACCESS_HTTP,
    FETCHERS,
    CapituloDetectado,
    RawContent,
    ParseResult,
    SourceAdapter,
    STATUS_BLOQUEADO,
    STATUS_ERRO,
    STATUS_INVALIDA,
    STATUS_OK,
    STATUS_VAZIA,
    chave_capitulo,
    desempatar_chaves,
    fetch_curl_cffi,
    fetch_http,
)
from common import buscar_candidatos_cms, host_de_url, http_get
import catalogo_obras
from tipo_titulo import detectar_tipo, extrair_titulo_pagina

# --- A1a. novelshub (Next.js, multi-tenant SaaS) ----------------------------


class NovelsHubAdapter(SourceAdapter):
    """
    Plataforma multi-tenant (valirscans.org, divascans.org, ...). Reconhecida
    pelo marcador `novelshub-site-theme` no HTML, não por domínio fixo.

    Desvio do handout (mais simples e confirmado ao vivo): em vez de parsear
    o payload RSC `self.__next_f.push(...)` com balanced-bracket e resolver a
    paginação de >100 capítulos, cada série expõe um RSS em
    `{url_da_serie}/feed.xml` — os itens já vêm em ordem decrescente por
    capítulo, então o item[0] é sempre o último lançado (o único dado que
    `atualizar_obras` precisa), sem lidar com paginação. O `type` do JSON não
    fica mais acessível com essa rota; a detecção de tipo cai para o sinal de
    URL (`por_url`, que já cobre 'comic'/'manga'/'manhwa'/'novel' no path).
    """

    id = "novelshub"
    display_name = "NovelsHub (Next.js multi-tenant, via RSS feed.xml)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "novelshub-site-theme marker in the HTML"
    dependencias_externas = ()

    _CHAPTER_NUM_RE = re.compile(r"(\d+(?:\.\d+)?)")

    def matches(self, url: str) -> bool:
        raw = fetch_http(url)
        return raw.status == "ok" and bool(raw.text) and "novelshub-site-theme" in raw.text

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        feed_url = url.rstrip("/") + "/feed.xml"
        return FETCHERS.get(access_strategy, fetch_http)(feed_url)

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        try:
            root = ElementTree.fromstring(raw.text)
        except ElementTree.ParseError as exc:
            return ParseResult(STATUS_INVALIDA, diagnostico=f"feed.xml não é XML válido: {exc}")

        itens = root.findall("./channel/item")
        if not itens:
            return ParseResult(STATUS_VAZIA, diagnostico="feed.xml válido, sem <item> (obra sem capítulo lançado?)")

        melhor: tuple[float, str] | None = None
        for item in itens:
            titulo_item = item.findtext("title") or ""
            m = self._CHAPTER_NUM_RE.search(titulo_item)
            if not m:
                continue
            numero = float(m.group(1))
            link = item.findtext("link") or raw.url
            if melhor is None or numero > melhor[0]:
                melhor = (numero, link)

        if melhor is None:
            return ParseResult(STATUS_INVALIDA, diagnostico="itens do feed sem número de capítulo reconhecível no título")

        numero, link = melhor
        numero_fmt = int(numero) if numero.is_integer() else numero
        return ParseResult(
            STATUS_OK, ultimo_capitulo=numero_fmt, link_capitulo=link, tipo_detectado=detectar_tipo(link)
        )


# --- A1b. readhive (Laravel + Unpoly, single-site) --------------------------


class ReadhiveAdapter(SourceAdapter):
    """
    readhive.org — server-rendered com Unpoly (`up-follow`), WordPress por
    baixo (confirmado: redirect com header `x-redirect-by: WordPress`), mas
    NÃO é Madara nem NovelsHub — motor próprio.

    Correção ao handout: a lista completa de capítulos só vem embutida na
    página **overview** da série (`/series/<id>`, sem número de capítulo no
    final) — uma página de leitura específica (`/series/<id>/<n>`) só traz
    prev/next (2-3 links), não a lista inteira. `fetch()` normaliza qualquer
    URL de capítulo pra overview antes de buscar.
    """

    id = "readhive"
    display_name = "Readhive (Laravel/Unpoly, single-site)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Unpoly up-follow links plus /series/<id> links"
    dependencias_externas = ()

    _SERIES_ID_RE = re.compile(r"/series/(\d+)")

    def _url_overview(self, url: str) -> str:
        m = self._SERIES_ID_RE.search(urlparse(url).path)
        if not m:
            return url
        p = urlparse(url)
        return f"{p.scheme}://{p.netloc}/series/{m.group(1)}"

    def matches(self, url: str) -> bool:
        # `up-follow` sozinho é só a biblioteca Unpoly, que outros sites usam;
        # exige também os links /series/<id> numéricos do motor do readhive,
        # pra não "roubar" a detecção de um domínio que não é dele.
        raw = fetch_http(url)
        return (
            raw.status == "ok"
            and bool(raw.text)
            and "up-follow" in raw.text
            and self._SERIES_ID_RE.search(raw.text) is not None
        )

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        return FETCHERS.get(access_strategy, fetch_http)(self._url_overview(url))

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        m = self._SERIES_ID_RE.search(urlparse(raw.url).path)
        if not m:
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei o id da série na URL")
        series_id = m.group(1)

        numeros = [int(n) for n in re.findall(rf'href="[^"]*?/series/{series_id}/(\d+)"', raw.text)]
        if not numeros:
            return ParseResult(STATUS_VAZIA, diagnostico="página reconhecida, sem links de capítulo")

        maior = max(numeros)
        p = urlparse(raw.url)
        link = f"{p.scheme}://{p.netloc}/series/{series_id}/{maior}"
        return ParseResult(STATUS_OK, ultimo_capitulo=maior, link_capitulo=link, tipo_detectado=detectar_tipo(raw.url, raw.text))

    def listar_capitulos(self, raw: RawContent) -> list[CapituloDetectado] | None:
        """
        Lista pra aba Reader, a partir da página overview — a mesma fonte que o
        bookmarklet da usuária usa (links `/series/<id>/<n>`, ordenados pelo
        número). Confirmado ao vivo: 295 capítulos numa página só.

        Sem paywall: a página não traz nenhum marcador de bloqueio/moeda/lock,
        então todo capítulo entra como livre. Se o site passar a ter, isto aqui
        precisa mudar — hoje seria invenção.

        O número sai da URL, não do texto do link: o rótulo renderizado vem
        sujo (contador de likes e tempo relativo em volta do nome), enquanto a
        URL é limpa e estável.
        """
        if raw.status != "ok" or not raw.text:
            return None

        m = self._SERIES_ID_RE.search(urlparse(raw.url).path)
        if not m:
            return None
        series_id = m.group(1)

        numeros = sorted({int(n) for n in re.findall(rf'href="[^"]*?/series/{series_id}/(\d+)"', raw.text)})
        if not numeros:
            return None

        p = urlparse(raw.url)
        base = f"{p.scheme}://{p.netloc}/series/{series_id}"
        return [
            CapituloDetectado(
                chave=chave_capitulo(float(n), False),
                numero=float(n),
                numero_texto=f"Chapter {n}",
                titulo=f"Chapter {n}",
                side_story=False,
                url=f"{base}/{n}",
                bloqueado=False,
                disponivel_em=None,
                ordem=float(i),
            )
            for i, n in enumerate(numeros, start=1)
        ]


# --- A2. ts_theme (Themesia/ts_reader) — kingofshojo, arenascan -------------


class TsThemeAdapter(SourceAdapter):
    """
    WordPress + componente de leitura Themesia/ts_reader. Fingerprint:
    `id="chapterlist"` + `class="eplister"` (confirmado ao vivo em
    kingofshojo.com e arenascan.com — a página da série embute a lista
    completa em `<li data-num="N">` dentro de `#chapterlist`, sem paginação
    nos casos testados).

    Correção ao handout: mgread.io NÃO tem esses marcadores (tema "init-manga",
    estrutura totalmente diferente) — apesar de citado na mesma família no
    handout, é tratado à parte por `MgreadAdapter`.
    """

    id = "ts_theme"
    display_name = "Themesia / ts_reader (kingofshojo, arenascan)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "eplister and chapterlist classes on the work page"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        raw = fetch_http(url)
        if raw.status != "ok" or not raw.text:
            return False
        return 'class="eplister"' in raw.text and 'id="chapterlist"' in raw.text

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        m = re.search(r'id="chapterlist"[\s\S]*?</ul>', raw.text)
        if not m:
            return ParseResult(STATUS_INVALIDA, diagnostico='reconheceu eplister/chapterlist, mas não achei a lista <ul id="chapterlist">')

        bloco = m.group(0)
        entradas = re.findall(r'data-num="([0-9.]+)"[\s\S]{0,400}?href="([^"]+)"', bloco)
        if not entradas:
            return ParseResult(STATUS_VAZIA, diagnostico='lista #chapterlist reconhecida, sem itens com data-num (obra sem capítulo?)')

        maior_num, maior_link = max(entradas, key=lambda e: float(e[0]))
        numero = float(maior_num)
        numero_fmt = int(numero) if numero.is_integer() else numero
        return ParseResult(
            STATUS_OK, ultimo_capitulo=numero_fmt, link_capitulo=maior_link, tipo_detectado=detectar_tipo(raw.url, raw.text)
        )

    # --- Catálogo e busca (ver catalogo_obras.py) ---------------------------
    # Listagem /manga/?page=N&order=update e busca ?s=, os dois com o bloco
    # .bsx. O identificador é a URL absoluta da obra (a pasta muda por site).

    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        base = catalogo_obras.raiz(url)
        return catalogo_obras.em_cache((self.id, base), lambda: catalogo_obras.catalogo_ts_theme(base))

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        return catalogo_obras.buscar_ts_theme(catalogo_obras.raiz(url), titulo)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return catalogo_obras.url_absoluta_ou(url, slug, lambda s: f"{catalogo_obras.raiz(url)}/manga/{s}/")


# --- A2b. mgread (tema "init-manga", distinto do ts_theme) ------------------


class MgreadAdapter(SourceAdapter):
    """
    mgread.io — WordPress, mas tema `init-manga` (uikit), sem `eplister`/
    `chapterlist`. Descoberto ao investigar o handout (que agrupava mgread
    com ts_theme por engano): a página da série nem sempre embute a lista
    completa (algumas têm "0 Chapters"; outras mostram só uma janela de
    capítulos), mas o próprio `<title>` da página sempre traz o último
    capítulo publicado (ex.: "... [Ch. 26] – Mgread.io", confirmado
    contra o link mais alto realmente presente na página) — sinal mais
    confiável que enumerar links.
    """

    id = "mgread"
    display_name = "Mgread.io (tema init-manga, single-site)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "init-manga WordPress theme"
    dependencias_externas = ()

    _TITLE_CH_RE = re.compile(r"\[Ch\.\s*([0-9.]+)\]", re.IGNORECASE)

    def matches(self, url: str) -> bool:
        raw = fetch_http(url)
        return raw.status == "ok" and bool(raw.text) and "/wp-content/themes/init-manga" in raw.text

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        titulo_pagina = extrair_titulo_pagina(raw.text)
        candidatos: list[float] = []
        m = self._TITLE_CH_RE.search(titulo_pagina)
        if m:
            candidatos.append(float(m.group(1)))

        links = re.findall(r'href="[^"]*?/chapter-([0-9.]+)/?"', raw.text)
        candidatos.extend(float(n) for n in links)

        if not candidatos:
            return ParseResult(STATUS_VAZIA, diagnostico="reconheceu o tema init-manga, mas sem capítulo no título nem links (obra sem lançamento?)")

        maior = max(candidatos)
        maior_fmt = int(maior) if maior.is_integer() else maior
        return ParseResult(
            STATUS_OK, titulo_site=titulo_pagina or None, ultimo_capitulo=maior_fmt, link_capitulo=raw.url,
            tipo_detectado=detectar_tipo(raw.url, raw.text),
        )


# --- A3. madara (tema Madara real) — anubisscans, hazelnade -----------------


_MESES = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _data_iso(texto: str) -> str | None:
    """
    'Unlocked on Aug 15, 2026' -> '2026-08-15'.

    Formato em inglês porque é o que os temas Madara servem (confirmado em
    bellerepository/hazelnade/eternalune). Devolve None se não reconhecer, e
    nesse caso o capítulo fica bloqueado sem data — o painel mostra o bloqueio,
    só não sabe dizer quando cai.
    """
    m = re.search(r"([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})", texto or "")
    if not m:
        return None
    mes = _MESES.get(m.group(1)[:3].lower())
    if not mes:
        return None
    return f"{int(m.group(3)):04d}-{mes:02d}-{int(m.group(2)):02d}"


class MadaraAdapter(SourceAdapter):
    """
    WordPress + tema Madara real. Fingerprint: `listing-chapters_wrap` ou
    `wp-manga-chapter` ou `class="wp-manga"` no HTML da página da série.

    Confirmado ao vivo: a lista de capítulos NÃO vem no HTML inicial (os
    `wp-manga-chapter` que aparecem ali são só nomes de arquivo CSS/plugin,
    não itens reais). O mecanismo real (lido do JS do tema, `manga-single.js`
    + `script.js`) é um **POST** pra `{url_da_serie}ajax/chapters/?t=1`
    (sem corpo) — não é `admin-ajax.php` com `action=manga_get_chapters`
    como uma leitura mais superficial sugeriria; é a segunda variante que o
    handout já cogitava (`GET /<slug>/ajax/chapters/`), mas com **POST**, e
    sem precisar do `post_id`. Testado com sucesso em anubisscans e
    hazelnade (lista completa numa página só, sem paginação nos casos
    testados).
    """

    id = "madara"
    display_name = "Madara (WordPress, via ajax/chapters/)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Madara theme classes (listing-chapters_wrap, wp-manga)"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        raw = fetch_http(url)
        if raw.status != "ok" or not raw.text:
            return False
        return "listing-chapters_wrap" in raw.text or "wp-manga-chapter" in raw.text or 'class="wp-manga"' in raw.text

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        ajax_url = url.rstrip("/") + "/ajax/chapters/?t=1"
        fetcher = FETCHERS.get(access_strategy, fetch_http)
        if fetcher is not fetch_http:
            return fetcher(ajax_url)
        cabecalhos = {"X-Requested-With": "XMLHttpRequest", "User-Agent": "Mozilla/5.0"}
        try:
            resp = requests.post(ajax_url, headers=cabecalhos, timeout=20)
        except requests.RequestException as exc:
            bloqueado = "403" in str(exc) or "cloudflare" in str(exc).lower()
            return RawContent("acesso_bloqueado" if bloqueado else "erro", ajax_url, diagnostico=str(exc))
        if resp.status_code in (403, 503):
            # Alguns Madara barram o cliente Python no Actions e abrem no Chrome
            # (manhwatop, kissmanga.in, ateliersolaris): tenta imitando o Chrome.
            via_cffi = fetch_curl_cffi(ajax_url, metodo="POST", headers={"X-Requested-With": "XMLHttpRequest"})
            if via_cffi is not None:
                return via_cffi
            return RawContent("acesso_bloqueado", ajax_url, diagnostico=f"HTTP {resp.status_code}")
        if not resp.ok:
            return RawContent("erro", ajax_url, diagnostico=f"HTTP {resp.status_code}")
        return RawContent("ok", ajax_url, text=resp.text)

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        entradas = re.findall(r'<a href="([^"]*?/chapter-([0-9.]+)/?)"', raw.text)
        if not entradas:
            return ParseResult(
                STATUS_INVALIDA if "wp-manga-chapter" not in raw.text else STATUS_VAZIA,
                diagnostico="resposta do ajax/chapters/ sem links de capítulo reconhecíveis",
            )

        link, numero_str = max(entradas, key=lambda e: float(e[1]))
        numero = float(numero_str)
        numero_fmt = int(numero) if numero.is_integer() else numero
        # A URL original (não a do ajax) carrega o sinal de tipo (/novel/ vs /manga/).
        url_obra = raw.url.split("/ajax/chapters/")[0] + "/"
        return ParseResult(STATUS_OK, ultimo_capitulo=numero_fmt, link_capitulo=link, tipo_detectado=detectar_tipo(url_obra))

    def listar_capitulos(self, raw: RawContent) -> list[CapituloDetectado] | None:
        """
        Lista completa pra aba Reader, INCLUINDO os bloqueados — que o
        `parse()` acima ignora de propósito (a regex dele só casa href com
        /chapter-N/, e capítulo atrás de paywall vem com href="#").

        Estrutura real de um <li> bloqueado (confirmada ao vivo em
        bellerepository, 2026-08):

            <li class="wp-manga-chapter to_be_free premium coin-10
                       data-chapter-14124 premium-block">
              <span class="coin"><i class="fas fa-coins"></i>10</span>
              <a href="#"> Chapter 143.2 <i class="fas fa-lock"></i> - END </a>
              <span class="chapter-release-date"><i>Mar 11, 2026</i></span>
              <span class='soon_free'>Unlocked on Aug 15, 2026</span>
            </li>

        `soon_free` traz a data de liberação já calculada — é dela que sai o
        `disponivel_em`, sem heurística de "em N dias". `chapter-release-date`
        é a data de PUBLICAÇÃO e não serve pra isso.
        """
        if raw.status != "ok" or not raw.text:
            return None

        itens = re.findall(r'<li class="wp-manga-chapter[^"]*".*?</li>', raw.text, re.S)
        if not itens:
            return None

        capitulos: list[CapituloDetectado] = []
        for ordem, item in enumerate(itens):
            cap = self._parse_item(item)
            if cap is None:
                continue
            capitulos.append(cap)

        if not capitulos:
            return None

        desempatar_chaves(capitulos)

        # O Madara devolve do mais recente pro mais antigo. `ordem` é o eixo de
        # ordenação da UI, então numeramos do começo da obra pro fim.
        total = len(capitulos)
        for i, cap in enumerate(capitulos):
            cap.ordem = float(total - i)
        capitulos.reverse()
        return capitulos

    @staticmethod
    def _parse_item(item: str) -> CapituloDetectado | None:
        classes = re.search(r'<li class="([^"]*)"', item)
        classe = classes.group(1) if classes else ""

        ancora = re.search(r"<a[^>]*href=\"([^\"]*)\"[^>]*>(.*?)</a>", item, re.S)
        if not ancora:
            return None
        href = ancora.group(1).strip()
        # O rótulo pode carregar <i class="fas fa-lock"> e sufixos tipo " - END".
        rotulo = re.sub(r"<[^>]+>", " ", ancora.group(2))
        rotulo = re.sub(r"\s+", " ", rotulo).strip(" -–—\t\n")
        if not rotulo:
            return None

        bloqueado = "premium-block" in classe or href in ("#", "")
        url = None if bloqueado or href in ("#", "") else href

        side_story = bool(re.search(r"\b(side story|extra|special)\b", rotulo, re.I))
        num_match = re.search(r"(\d+(?:\.\d+)?)", rotulo)
        numero = float(num_match.group(1)) if num_match else None

        id_externo = None
        id_match = re.search(r"data-chapter-(\d+)", classe)
        if id_match:
            id_externo = id_match.group(1)

        disponivel_em = None
        soon = re.search(r"soon_free['\"]?>(.*?)</span>", item, re.S)
        if soon:
            texto = re.sub(r"<[^>]+>", " ", soon.group(1))
            disponivel_em = _data_iso(texto)

        chave = chave_capitulo(numero, side_story, rotulo)
        if not chave:
            return None

        return CapituloDetectado(
            chave=chave,
            numero=numero,
            numero_texto=rotulo,
            titulo=rotulo,
            side_story=side_story,
            url=url,
            bloqueado=bloqueado,
            disponivel_em=disponivel_em,
            id_externo=id_externo,
        )

    # --- Catálogo e busca (ver catalogo_obras.py) ---------------------------
    # Busca do tema (?s=<termo>&post_type=wp-manga); com termo vazio e
    # /page/N/ ela lista o acervo inteiro, sem depender da pasta das obras.

    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        base = catalogo_obras.raiz(url)
        return catalogo_obras.em_cache((self.id, base), lambda: catalogo_obras.catalogo_madara(base))

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        return catalogo_obras.buscar_madara(catalogo_obras.raiz(url), titulo)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return catalogo_obras.url_absoluta_ou(url, slug, lambda s: f"{catalogo_obras.raiz(url)}/manga/{s}/")


# --- A4. vymanga (Laravel, single-site) -------------------------------------


class VymangaAdapter(SourceAdapter):
    """
    vymanga.net / vymanga.com — mesmo site (Laravel server-rendered, tema
    próprio, `og:site_name` = "VyManga"), mas **não são intercambiáveis** na
    prática: confirmado em produção (GitHub Actions, 2026-07-17) que
    `.com` responde normalmente (chapters extraídos com sucesso em massa)
    enquanto `.net` bate num bloqueio (challenge Cloudflare / 403) — o
    inverso do que o handout presumia ("vymanga.com redireciona pra .net").
    `fetch()` normaliza qualquer URL `.net` pra `.com` antes de buscar.
    """

    id = "vymanga"
    display_name = "VyManga (Laravel, single-site)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host vymanga.com/.net or og:site_name VyManga"
    dependencias_externas = ()

    def matches(self, url: str) -> bool:
        host = (urlparse(url).hostname or "").lower()
        if host in ("vymanga.net", "vymanga.com", "www.vymanga.net", "www.vymanga.com"):
            return True
        raw = fetch_http(url)
        return raw.status == "ok" and bool(raw.text) and 'og:site_name" content="VyManga"' in raw.text

    def _normalizar_dominio(self, url: str) -> str:
        p = urlparse(url)
        host = (p.hostname or "").lower()
        if host in ("vymanga.net", "www.vymanga.net"):
            return url.replace(p.netloc, "vymanga.com", 1)
        return url

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        return FETCHERS.get(access_strategy, fetch_http)(self._normalizar_dominio(url))

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        m = re.search(r'class="[^"]*\bdiv-chapter\b[^"]*"[\s\S]*?class="[^"]*\blist\b[^"]*"[\s\S]{0,20000}', raw.text)
        if not m:
            return ParseResult(STATUS_INVALIDA, diagnostico='não achei o bloco ".div-chapter .list" no HTML')

        bloco = m.group(0)
        links = re.findall(r'class="[^"]*list-group-item[^"]*"[^>]*href="([^"]+)"', bloco)
        if not links:
            links = re.findall(r'href="([^"]+)"[^>]*class="[^"]*list-group-item', bloco)
        if not links:
            return ParseResult(STATUS_VAZIA, diagnostico='bloco de capítulos reconhecido, sem links "list-group-item"')

        numeros = []
        for link in links:
            m2 = re.search(r"([0-9]+(?:\.[0-9]+)?)(?:/)?$", link.rstrip("/"))
            if m2:
                numeros.append((float(m2.group(1)), link))
        if not numeros:
            return ParseResult(STATUS_INVALIDA, diagnostico="links de capítulo encontrados, mas sem número reconhecível no final da URL")

        numero, link = max(numeros, key=lambda x: x[0])
        numero_fmt = int(numero) if numero.is_integer() else numero
        return ParseResult(STATUS_OK, ultimo_capitulo=numero_fmt, link_capitulo=link, tipo_detectado=detectar_tipo(raw.url, raw.text))


# --- A5. mangafox / fanfox.net (single-site) --------------------------------


class MangaFoxAdapter(SourceAdapter):
    """
    fanfox.net (MangaFox clássico). Padrão de capítulo `/manga/{slug}/c{N}/`.
    Confirmado ao vivo: plain GET funciona sem Cloudflare challenge neste
    ambiente (a incerteza do handout sobre bloqueio não se confirmou aqui;
    pode variar por IP/ASN do runner — sem indicação de bloqueio, mantém
    `access_strategy=http`; se o GitHub Actions runner apanhar um 403/JS
    challenge, o modo diagnóstico mostra `acesso_bloqueado` e aponta pra
    Fase 2 (curl_cffi antes de proxy, como o handout recomenda).
    """

    id = "mangafox"
    display_name = "MangaFox / FanFox (single-site)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host fanfox.net/mangafox.me, or FanFox page with /manga/<slug>/c<N>/ links"
    dependencias_externas = ()

    # Ex.: href="/manga/{slug}/c001/1.html" — número vem logo após "/c", pode
    # ter mais segmentos de página depois (não fecha a URL ali).
    _CHAPTER_RE = re.compile(r'href="([^"]*?/manga/[^"/]+/c([0-9]+(?:\.[0-9]+)?)[^"]*)"')

    def matches(self, url: str) -> bool:
        host = (urlparse(url).hostname or "").lower()
        if host in ("fanfox.net", "www.fanfox.net", "mangafox.me", "www.mangafox.me"):
            return True
        # Fallback por conteúdo (espelho do FanFox): o padrão /manga/<slug>/c<N>/
        # sozinho é comum demais entre agregadores, então exige também a marca
        # do site no HTML.
        raw = fetch_http(url)
        if raw.status != "ok" or not raw.text:
            return False
        marca = "fanfox" in raw.text.lower() or "mangafox" in raw.text.lower()
        return marca and self._CHAPTER_RE.search(raw.text) is not None

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        entradas = self._CHAPTER_RE.findall(raw.text)
        if not entradas:
            return ParseResult(STATUS_VAZIA, diagnostico='reconheceu o site, sem links "/manga/<slug>/c<N>/" (obra sem capítulo?)')

        link, numero_str = max(entradas, key=lambda e: float(e[1]))
        numero = float(numero_str)
        numero_fmt = int(numero) if numero.is_integer() else numero
        return ParseResult(STATUS_OK, ultimo_capitulo=numero_fmt, link_capitulo=link, tipo_detectado="manga")


# --- A-bônus. sakuraze (SPA React puro, API Supabase pública) ---------------


class SakurazeAdapter(SourceAdapter):
    """
    sakuraze.vercel.app — SPA React (Vite) puro: o HTML inicial é só
    `<div id="root"></div>`, zero dados embutidos, plain GET não serve pra
    raspar HTML.

    Resolvido o "A CONFIRMAR" do handout: o bundle JS expõe diretamente uma
    URL de projeto Supabase (`https://hlzjslwrhabsxdskinwd.supabase.co`) e a
    chave `anon` pública (mesmo padrão de app client-side com RLS que este
    projeto usa) — dá pra consultar a API REST (PostgREST) diretamente, sem
    Playwright. Tabelas públicas confirmadas: `novels` (title, slug, type,
    novel_type, ...) e `chapters` (novel_id, chapter_number, ...). Rota do
    frontend pra série é `/<slug>` (raiz, sem prefixo `/novel/`).

    Nota: chave/projeto embutidos no bundle público do site, do mesmo jeito
    que qualquer visitante do navegador já recebe — não é uma credencial
    extraída indevidamente.
    """

    id = "sakuraze"
    display_name = "Sakuraze (SPA React + API Supabase pública)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host sakuraze.vercel.app"
    dependencias_externas = ("Sakuraze's own Supabase database (public key from the site)",)

    _SUPABASE_URL = "https://hlzjslwrhabsxdskinwd.supabase.co"
    _ANON_KEY = (
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
        "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhsempzbHdyaGFic3hkc2tpbndkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjE0ODYyNTEsImV4cCI6MjA3NzA2MjI1MX0."
        "_xpIADB4jDsXIGp92-sFTQW8KAbli-Lr99ggJ8DRyX8"
    )

    def matches(self, url: str) -> bool:
        return (urlparse(url).hostname or "").lower() in ("sakuraze.vercel.app", "www.sakuraze.vercel.app")

    def _slug_da_url(self, url: str) -> str:
        # Pega o ÚLTIMO segmento do path, não o primeiro: URLs reais observadas usam
        # prefixo /novel/<slug> (a rota "/:slug" vista no bundle JS não é a única).
        partes = [p for p in urlparse(url).path.split("/") if p]
        return partes[-1] if partes else ""

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        slug = self._slug_da_url(url)
        if not slug:
            return RawContent("erro", url, diagnostico="URL sem slug de novel reconhecível")
        headers = {"apikey": self._ANON_KEY, "Authorization": f"Bearer {self._ANON_KEY}"}
        try:
            resp_novel = requests.get(
                f"{self._SUPABASE_URL}/rest/v1/novels",
                params={"slug": f"eq.{slug}", "select": "id,title,slug,type,novel_type"},
                headers=headers,
                timeout=15,
            )
            if not resp_novel.ok:
                return RawContent("erro", url, diagnostico=f"REST novels HTTP {resp_novel.status_code}")
            novels = resp_novel.json()
            if not novels:
                return RawContent("ok", url, text=json.dumps({"novel": None, "chapters": []}))
            novel = novels[0]

            resp_chap = requests.get(
                f"{self._SUPABASE_URL}/rest/v1/chapters",
                params={
                    "novel_id": f"eq.{novel['id']}",
                    # SÓ METADADO. A tabela tem uma coluna `content` com o texto
                    # do capítulo, deliberadamente fora do select: a varredura é
                    # de metadados, e o texto só é buscado na hora de baixar um
                    # capítulo específico que a usuária escolheu.
                    "select": "id,chapter_number,title,is_premium,coin_cost,scheduled_free_at,created_at",
                    "order": "chapter_number.desc",
                },
                headers=headers,
                timeout=20,
            )
            if not resp_chap.ok:
                return RawContent("erro", url, diagnostico=f"REST chapters HTTP {resp_chap.status_code}")
            chapters = resp_chap.json()
        except requests.RequestException as exc:
            return RawContent("erro", url, diagnostico=str(exc))

        return RawContent("ok", url, text=json.dumps({"novel": novel, "chapters": chapters}))

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        try:
            dados = json.loads(raw.text)
        except ValueError as exc:
            return ParseResult(STATUS_INVALIDA, diagnostico=f"resposta não é JSON válido: {exc}")

        novel = dados.get("novel")
        if novel is None:
            return ParseResult(STATUS_INVALIDA, diagnostico="slug não encontrado na tabela novels")

        chapters = dados.get("chapters") or []
        if not chapters:
            return ParseResult(STATUS_VAZIA, diagnostico="novel encontrada, sem capítulos publicados ainda")

        numero = chapters[0]["chapter_number"]
        numero_fmt = int(numero) if float(numero).is_integer() else numero
        tipo_campo = (novel.get("novel_type") or novel.get("type") or "").lower()
        tipo_detectado = "novel" if "novel" in tipo_campo or not tipo_campo else detectar_tipo(raw.url)
        return ParseResult(STATUS_OK, titulo_site=novel.get("title"), ultimo_capitulo=numero_fmt, link_capitulo=raw.url, tipo_detectado=tipo_detectado)

    def listar_capitulos(self, raw: RawContent) -> list[CapituloDetectado] | None:
        """
        Lista pra aba Reader, a partir do mesmo payload REST do `fetch()`.

        O paywall daqui é o mais completo dos três sites: `is_premium` diz se
        está preso e `scheduled_free_at` diz QUANDO cai — equivalente ao
        `soon_free` do Madara, e melhor que o nyxscans (que não expõe data).
        """
        if raw.status != "ok" or not raw.text:
            return None
        try:
            dados = json.loads(raw.text)
        except ValueError:
            return None

        itens = dados.get("chapters") or []
        if not itens:
            return None

        base = raw.url.split("?")[0].rstrip("/")
        capitulos: list[CapituloDetectado] = []
        for item in itens:
            numero = item.get("chapter_number")
            numero = float(numero) if isinstance(numero, (int, float)) else None
            rotulo = (item.get("title") or "").strip() or (f"Chapter {numero}" if numero is not None else "")
            side_story = bool(re.search(r"\b(side story|extra|special)\b", rotulo, re.I))

            chave = chave_capitulo(numero, side_story, rotulo)
            if not chave:
                continue

            bloqueado = bool(item.get("is_premium"))
            # scheduled_free_at vem como timestamp ISO; disponivel_em é DATE.
            agendado = item.get("scheduled_free_at")
            disponivel_em = str(agendado)[:10] if agendado else None

            capitulos.append(
                CapituloDetectado(
                    chave=chave,
                    numero=numero,
                    numero_texto=rotulo,
                    titulo=rotulo,
                    side_story=side_story,
                    url=None if bloqueado or numero is None else f"{base}/chapter-{chave}",
                    bloqueado=bloqueado,
                    disponivel_em=disponivel_em,
                    id_externo=str(item["id"]) if item.get("id") is not None else None,
                )
            )

        if not capitulos:
            return None

        desempatar_chaves(capitulos)
        capitulos.sort(key=lambda c: (c.numero if c.numero is not None else 0.0, c.chave))
        for i, cap in enumerate(capitulos, start=1):
            cap.ordem = float(i)
        return capitulos


# --- A6. magustoon (Astro islands, /series/<slug>/chapter-<N>) ---------------


class MagustoonAdapter(SourceAdapter):
    """
    magustoon.org — frontend Astro (bundle em `/_vcomics/`) sobre o MESMO
    backend SaaS do CmsGenericoAdapter (a API `api.{host}/api/posts` responde
    com a mesma forma `{"posts":[...]}`). Por isso o CmsGenericoAdapter casava
    com o domínio (matches() só checa a API) mas o parse dele falhava sempre:
    o parser do CMS genérico procura o array `\\"chapters\\":[` com aspas
    escapadas por barra (payload RSC do Next.js), enquanto o Astro serializa os
    dados da ilha com entidades HTML (`&quot;chapters&quot;`) e embrulha cada
    valor em `[0, valor]` — formato incompatível. Resultado: as fontes
    magustoon ficavam com `ultimo_capitulo_detectado` NULL indefinidamente.

    Em vez de decodificar o payload da ilha, lê o sinal mais simples e estável
    da página da série: os links `/series/<slug>/chapter-<N>` (o mesmo padrão
    que Madara/ts_theme/mgread usam). A lista renderizada é uma janela dos
    capítulos mais recentes com o mais novo no topo, então o maior N é sempre o
    último lançado. Os links são filtrados pelo slug da própria série (extraído
    da URL) pra não capturar capítulos de séries recomendadas na mesma página.

    Registrado ANTES do CmsGenericoAdapter no REGISTRY pra vencer a detecção
    (os dois reconhecem o domínio pela API compartilhada; só este lê o Astro).
    """

    id = "magustoon"
    display_name = "Magus Toon (Astro, /series/<slug>/chapter-<N>)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host magustoon, or /_vcomics/ Astro bundle in the HTML"
    dependencias_externas = ("Site API on the api.<domain> subdomain (search only, when the site has it)",)

    def _slug_da_url(self, url: str) -> str | None:
        partes = [p for p in urlparse(url).path.split("/") if p]
        if "series" in partes:
            idx = partes.index("series")
            if idx + 1 < len(partes):
                return partes[idx + 1]
        return None

    def _url_overview(self, url: str) -> str:
        """Normaliza uma URL de leitura (/series/<slug>/chapter-N) pra overview da
        série (/series/<slug>), que embute a lista de capítulos recentes."""
        slug = self._slug_da_url(url)
        if not slug:
            return url
        p = urlparse(url)
        return f"{p.scheme}://{p.netloc}/series/{slug}"

    def matches(self, url: str) -> bool:
        host = (urlparse(url).hostname or "").lower()
        if "magustoon" in host:
            return True
        # Fallback por conteúdo: o bundle Astro do motor fica em /_vcomics/,
        # pra cobrir um domínio-espelho futuro do mesmo site sem hardcode.
        raw = fetch_http(url)
        return raw.status == "ok" and bool(raw.text) and "/_vcomics/" in raw.text

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        return FETCHERS.get(access_strategy, fetch_http)(self._url_overview(url))

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        slug = self._slug_da_url(raw.url)
        if not slug:
            return ParseResult(STATUS_INVALIDA, diagnostico="URL sem slug de série reconhecível")

        padrao = re.compile(rf'href="(/series/{re.escape(slug)}/chapter-([0-9]+(?:\.[0-9]+)?))"')
        entradas = padrao.findall(raw.text)
        if not entradas:
            return ParseResult(
                STATUS_VAZIA,
                diagnostico="página da série reconhecida, sem links /chapter-<N> do próprio slug (obra sem capítulo?)",
            )

        href, numero_str = max(entradas, key=lambda e: float(e[1]))
        numero = float(numero_str)
        numero_fmt = int(numero) if numero.is_integer() else numero
        p = urlparse(raw.url)
        return ParseResult(
            STATUS_OK,
            ultimo_capitulo=numero_fmt,
            link_capitulo=f"{p.scheme}://{p.netloc}{href}",
            tipo_detectado=detectar_tipo(raw.url, raw.text),
        )

    # --- Catálogo e busca (ver catalogo_obras.py) ---------------------------
    # Catálogo pelo sitemap de séries: /sitemaps/series.xml no magustoon e
    # /series-sitemap.xml no nyxscans (mesmo motor desde dez/2026). Busca pela
    # API api.<host>/api/posts?searchTerm= quando ela responde (nyxscans); a
    # do magustoon foi desligada (404), e aí a busca devolve o catálogo.

    _SITEMAPS = ("/sitemaps/series.xml", "/series-sitemap.xml")

    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        base = catalogo_obras.raiz(url)
        return catalogo_obras.em_cache(
            (self.id, base), lambda: catalogo_obras.catalogo_por_sitemap(base, self._SITEMAPS)
        )

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        host = host_de_url(url)
        achados = buscar_candidatos_cms({"site": f"https://{host}", "api": f"https://api.{host}"}, titulo)
        return achados or self.listar_catalogo(url)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return catalogo_obras.url_absoluta_ou(url, slug, lambda s: f"{catalogo_obras.raiz(url)}/series/{s}")


# --- A7. comix (React Query initial-data) -----------------------------------

_COMIX_INITIAL_DATA_RE = re.compile(
    r'<script[^>]+id=["\']initial-data["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)
_COMIX_HID_RE = re.compile(r"/title/([0-9A-Za-z]+)-")

# Mapa do vocabulário de status do comix (campo "status" do detalhe da obra,
# ex.: {"status":"releasing"}) pro enum StatusPublicacao do app. CONFIRMADO
# em 2026-08-01 lendo o bloco #initial-data real da página /browse (que
# expõe a lista completa de opções de filtro do site, "options.statuses"):
#   [{"id":"releasing","label":"Releasing"},{"id":"finished","label":"Finished"},
#    {"id":"on_hiatus","label":"On hiatus"},{"id":"discontinued","label":"Discontinued"},
#    {"id":"not_yet_released","label":"Not yet released"}]
# "not_yet_released" fica de fora de propósito: não tem correspondente no
# enum do app (Ongoing/Completed/One shot/Hiatus/Canceled), e na prática uma
# obra nesse estado também não deve ter hasChapters=true — parse() já cai em
# STATUS_VAZIA antes de chegar a importar.
_COMIX_STATUS_MAP = {
    "releasing": "Ongoing",
    "finished": "Completed",
    "on_hiatus": "Hiatus",
    "discontinued": "Canceled",
}

# Path do endpoint de listagem, usado por catálogo/busca. CONFIRMADO em
# 2026-07-30, não contra o site ao vivo (Cloudflare continua bloqueando com
# um challenge JS real, "Just a moment...", todo GET direto deste ambiente —
# curl incluso, então não é fingerprint de cliente), mas lendo o bundle real
# do app (`env-tiv3b5-C62t0jdR.js`, arquivo servido por comix.to e capturado
# fora deste ambiente): a constante de rota é `W.manga.list = "/manga"`, e o
# client de busca do próprio app chama exatamente essa rota
# (`N.list({keyword:o,limit:12})`, em `main-tiv3b5-D41wynCQ.js`) — confirma
# ao mesmo tempo o path e que busca/catálogo são a mesma função, como o
# handout já indicava. `fetch_http`/`_parece_cloudflare` tratam o bloqueio
# como STATUS_BLOQUEADO (não derruba o run), então o pior caso enquanto o
# challenge não for contornado (browser real / FlareSolverr) é o catálogo
# ficar vazio.
_COMIX_PATH_LISTA = "/api/v1/manga"

# Nunca visto acima de 31 no bundle real (browse=28, home=31, busca=12); 100
# é a aposta do handout pra reduzir o nº de páginas, não um teto confirmado.
# Sem risco funcional se a API cortar silenciosamente: a paginação só confia
# em meta.hasNext, não na contagem pedida.
_COMIX_LIMITE_PAGINA = 100
_COMIX_MAX_PAGINAS = 400  # trava de segurança contra loop infinito
_COMIX_DELAY = 0.5  # segundos entre páginas do catálogo

# Teto de páginas do catálogo POR CUSTO (não segurança): cada página agora é um
# request renderizado na API de scraping (o endpoint JSON exige render pra
# passar o Cloudflare), então varrer o acervo inteiro queima muito crédito. O
# catálogo vem ordenado por `chapter_updated_at desc`, então as primeiras
# páginas já são as obras mais ativas — as que mais interessam pro match.
# Configurável por COMIX_MAX_PAGINAS_CATALOGO (0 = sem teto, varre tudo até
# _COMIX_MAX_PAGINAS). Default 20 páginas = ~2000 títulos mais recentes.
def _max_paginas_catalogo() -> int:
    try:
        v = int(os.environ.get("COMIX_MAX_PAGINAS_CATALOGO", "20"))
    except ValueError:
        v = 20
    if v <= 0:
        return _COMIX_MAX_PAGINAS
    return min(v, _COMIX_MAX_PAGINAS)


def _catalogo_ativo() -> bool:
    """
    O catálogo/descoberta de obras do comix está DESLIGADO por padrão — o comix
    entra só no estágio de CAPÍTULOS.

    Motivo: a rota de listagem (`/api/v1/manga`) é um endpoint Laravel atrás do
    Cloudflare que só devolve JSON pra request com cara de XHR. Através das APIs
    de scraping com render, o provider faz uma NAVEGAÇÃO de página (sem
    `X-Requested-With`), então a API responde 5xx — confirmado em três runs de
    validação (30–31/07), inclusive com os headers XHR encaminhados. As obras do
    comix passaram a ser cadastradas por outro caminho, então não vale queimar
    crédito de scraping tentando varrer esse catálogo. O estágio de capítulos
    não usa nada disto: lê o `#initial-data` da página da obra e funciona ao
    vivo.

    Pra religar (se um dia a rota abrir, ex.: API key/allow-list do comix),
    basta setar `COMIX_CATALOGO_ATIVO=true` no ambiente do workflow — todo o
    código de catálogo/busca abaixo continua aqui, só dorme.
    """
    valor = os.environ.get("COMIX_CATALOGO_ATIVO")
    return bool(valor) and valor.strip().lower() in ("1", "true", "yes", "on")


_CHAVES_NOME_GRUPO = ("name", "title")
_CHAVES_ANINHADAS_GRUPO = ("scanlation_group", "scanlationGroup", "group", "team")


def _coletar_nomes_grupo(valor, nomes: list[str], profundidade: int = 0) -> None:
    """Junta em `nomes` (sem repetir, na ordem) o `name`/`title` de cada objeto de scan achado em `valor`."""
    if profundidade > 6:
        return
    if isinstance(valor, list):
        for item in valor:
            _coletar_nomes_grupo(item, nomes, profundidade + 1)
        return
    if not isinstance(valor, dict):
        return
    for chave in _CHAVES_ANINHADAS_GRUPO:
        if isinstance(valor.get(chave), dict):
            _coletar_nomes_grupo(valor[chave], nomes, profundidade + 1)
            return
    for chave in _CHAVES_NOME_GRUPO:
        nome = valor.get(chave)
        if isinstance(nome, str) and nome.strip():
            nome = " ".join(nome.split())
            if nome not in nomes:
                nomes.append(nome)
            return
    # Envelope (ex.: {"items": [...]}, {"data": {...}}, {"pages": [...]}): desce nos valores.
    for v in valor.values():
        if isinstance(v, (list, dict)):
            _coletar_nomes_grupo(v, nomes, profundidade + 1)


def _sem_espacos(s: str) -> str:
    return "".join(s.split())


def _order(criterio: dict) -> dict:
    """
    Serialização dos parâmetros de ordenação. CONFIRMADO em 2026-07-30 pela
    combinação de duas evidências (não por request ao vivo, ver
    `_COMIX_PATH_LISTA`):

    1. O bundle real (`env-tiv3b5-C62t0jdR.js`) cria o client Axios sem
       `paramsSerializer` custom (`_.create({baseURL:"/api/v1",
       withCredentials:!0,timeout:15e3,headers:{...}})`), e `main-*.js` passa
       `order` como objeto JS puro (`order:{chapter_updated_at:"desc"}`,
       várias ocorrências) — nunca `JSON.stringify(order)`. Ou seja, o que
       vai pra URL é o que o serializador PADRÃO do Axios produz.
    2. Lendo o fonte do Axios instalado neste ambiente
       (`axios/lib/helpers/toFormData.js`, `renderKey()`): sem `dots:true`
       explícito (que o app não passa), objeto aninhado vira notação de
       colchetes — `renderKey` monta `parent[child]`, não JSON.stringify.
       Esse comportamento é o do Axios pós-reescrita (>=0.27, a lib de
       `AxiosURLSearchParams` usa `toFormData` por baixo); a suposição
       antiga (JSON.stringify) valia só no serializer legado pré-0.27.

    Variante B (colchetes) é portanto a aposta correta, invertendo a
    suposição inicial (Variante A, JSON.stringify) que este código tinha
    antes de ler o bundle real.
    """
    return {f"order[{k}]": v for k, v in criterio.items()}
    # Variante A (JSON.stringify) — comportamento do serializer LEGADO do
    # Axios (pré-0.27), descartada: o bundle real não usa dots/serializer
    # custom, e a lib instalada (>=0.27) não faz JSON.stringify por padrão
    # pra objeto aninhado em `params`. Mantida comentada só como próxima
    # tentativa se a B, por algum motivo (versão de Axios mais antiga no
    # bundle real do site), não ordenar nada.
    # return {"order": json.dumps(criterio, separators=(",", ":"))}


def _extrair_json(texto: str):
    """
    Parseia o corpo da resposta do endpoint de listagem, tolerante ao formato:

    - JSON cru (caso ideal), ou
    - JSON embrulhado em HTML — que é o que o provider de scraping devolve ao
      renderizar (render=true) um endpoint JSON: o navegador embrulha o JSON
      num `<pre>` (e a página tem `<style>`/`<script>` com chaves em volta).
      Render é obrigatório no comix (o Cloudflare exige JS), então esse
      desembrulho não é evitável. Remove script/style, pega o texto e parseia o
      maior bloco `{...}` balanceado.

    Devolve o objeto (dict/list) ou None.
    """
    texto = (texto or "").strip()
    try:
        return json.loads(texto)
    except ValueError:
        pass
    try:
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(texto, "html.parser")
        for tag in soup(["script", "style"]):
            tag.decompose()
        conteudo = soup.get_text()
    except Exception:  # noqa: BLE001 - sem bs4 ou HTML inválido: tenta o texto cru
        conteudo = texto
    inicio = conteudo.find("{")
    fim = conteudo.rfind("}")
    if inicio != -1 and fim > inicio:
        try:
            return json.loads(conteudo[inicio : fim + 1])
        except ValueError:
            pass
    return None


def _desembrulhar_resultado(dados):
    """
    A API do comix responde `{"status":"ok","result":{...}}` — o interceptor
    Axios do app desembrulha pra `.result` (confirmado no bundle). O cliente
    HTTP daqui não desembrulha, então fazemos na mão.
    """
    if isinstance(dados, dict) and dados.get("status") == "ok" and isinstance(dados.get("result"), dict):
        return dados["result"]
    return dados


def _titulos_do_item(it: dict) -> list[str]:
    """
    Todos os títulos casáveis de um item do catálogo: o `title` principal MAIS
    os `altTitles`. A dona pediu explicitamente pra casar também pelos títulos
    alternativos (revertendo a decisão inicial do handout, que usava só
    `title`). Cada título vira um candidato separado no match — assim uma obra
    cujo título principal difere, mas cujo alternativo bate, ainda casa.
    Aceita altTitles como lista de strings ou de objetos {title|name}.
    """
    titulos: list[str] = []

    def add(valor) -> None:
        if isinstance(valor, str):
            s = valor.strip()
            if s and s not in titulos:
                titulos.append(s)

    add(it.get("title"))
    alt = it.get("altTitles")
    if isinstance(alt, list):
        for el in alt:
            if isinstance(el, str):
                add(el)
            elif isinstance(el, dict):
                add(el.get("title") or el.get("name"))
    return titulos


def _pares_titulo_url(itens: list[dict]) -> list[tuple[str, str]]:
    """
    Expande os itens do catálogo em pares (título, url canônica) — um par por
    título casável (principal + alternativos). Vários pares apontando pra mesma
    url são inofensivos: o `update_obras`/`discover_fontes` já escolhe o melhor
    score por slug, então isso só dá mais chances de casar.
    """
    pares: list[tuple[str, str]] = []
    for it in itens:
        url = it.get("url")
        if not url:
            continue
        for titulo in _titulos_do_item(it):
            pares.append((titulo, str(url)))
    return pares


class ComixAdapter(SourceAdapter):
    """
    Comix (comix.to / comix.ws): SPA que embute o cache do React Query no HTML
    inicial, em `<script id="initial-data">`. O registro da obra fica na chave
    `["manga","detail","<hid>"]` e já traz `latestChapter` / `latestChapterUrl`,
    então o estágio de capítulos NÃO chama API: lê o HTML e pronto.

    O `<meta name="cfg">` da página é o sitekey do Turnstile (captcha dos
    formulários de conta), não um token de acesso. Leitura é anônima.

    Catálogo e busca usam o mesmo endpoint de listagem da API (`/api/v1/manga`),
    variando só os parâmetros — confirmado lendo o bundle real do app (ver
    comentário em `_COMIX_PATH_LISTA`): a busca client-side chama
    `N.list({keyword,limit:12})`, a mesma função usada pelo catálogo. Path e
    serialização de `order` (notação de colchetes) também confirmados assim,
    não por request ao vivo — o site segue atrás de um challenge JS do
    Cloudflare pra qualquer acesso direto deste ambiente. O estágio de
    capítulos (`parse()`) não depende de nenhum dos dois.

    Ressalvas registradas (HANDOUT_SCRAPER_COMIX seção 8, sem prova negativa):

    1. Escopo do `latestChapter`. Não há parâmetro de idioma em nenhum filtro
       do site, o que sugere catálogo monolíngue, mas isso não é prova. Se o
       número reportado divergir do que é legível na prática, investigar
       aqui primeiro.
    2. Capítulos bloqueados. Nenhum campo de lock/moeda/paywall aparece nos
       itens de capítulo renderizados pelo app. Mesma observação: divergência
       sistemática de contagem aponta pra cá.

    Ambas se resolvem comparando o `latestChapter` do HTML com uma chamada de
    capítulos ordenada por `{"number": "desc"}` numa obra qualquer, depois que
    o endpoint da seção 5 estiver confirmado.
    """

    id = "comix"
    display_name = "Comix (initial-data / React Query)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "manga/detail data in the page's initial-data"
    # As APIs pagas de scraping saíram em 14/12/2026 (o comix responde direto).
    dependencias_externas = ()

    # --- leitura do blob ---------------------------------------------------

    def _initial_data(self, texto: str) -> dict | None:
        m = _COMIX_INITIAL_DATA_RE.search(texto or "")
        if not m:
            return None
        try:
            dados = json.loads(m.group(1))
        except ValueError:
            return None
        return dados if isinstance(dados, dict) else None

    def _hid_da_url(self, url: str) -> str | None:
        m = _COMIX_HID_RE.search(url or "")
        return m.group(1) if m else None

    def _detalhe(self, dados: dict, url: str) -> dict | None:
        """
        Registro da obra. Tenta a chave exata montada a partir do hid da URL e,
        se não bater (hid ausente ou chave com espaçamento diferente), cai numa
        varredura estrutural por qualquer chave `["manga","detail",...]`.
        """
        queries = dados.get("queries")
        if not isinstance(queries, dict):
            return None

        hid = self._hid_da_url(url)
        if hid:
            chave = json.dumps(["manga", "detail", hid], separators=(",", ":"))
            alvo = queries.get(chave)
            if isinstance(alvo, dict):
                return alvo

        for k, v in queries.items():
            if isinstance(v, dict) and _sem_espacos(k).startswith('["manga","detail"'):
                return v
        return None

    def _tipo(self, detalhe: dict, raw: RawContent) -> str | None:
        # Site é só de quadrinhos: manga/manhwa/manhua/other caem todos na
        # família 'manga' do projeto (familia_de_tipo); não há novels no catálogo.
        tipo = str(detalhe.get("type") or "").lower()
        if tipo in ("manga", "manhwa", "manhua", "other"):
            return "manga"
        if tipo == "novel":
            return "novel"
        # Tipo desconhecido (campo novo no site): cai na heurística compartilhada.
        return detectar_tipo(raw.url, raw.text or "")

    def _absoluta(self, url_pagina: str, caminho: str | None) -> str | None:
        if not caminho:
            return None
        return urljoin(url_pagina, caminho)

    def _status_publicacao(self, detalhe: dict) -> str | None:
        """StatusPublicacao do app a partir do campo "status" do comix, ou None
        quando ausente/sem correspondente (ver _COMIX_STATUS_MAP)."""
        status = str(detalhe.get("status") or "").lower()
        return _COMIX_STATUS_MAP.get(status)

    # --- interface do adaptador -------------------------------------------

    def catalogo_ativo(self) -> bool:
        return _catalogo_ativo()

    def matches(self, url: str) -> bool:
        # Reconhecimento pelo conteúdo, não pelo hostname: cobre comix.to,
        # comix.ws e qualquer outro espelho sem tocar no código.
        raw = fetch_http(url)
        if raw.status != "ok" or not raw.text:
            return False
        dados = self._initial_data(raw.text)
        if not dados:
            return False
        queries = dados.get("queries")
        return isinstance(queries, dict) and any(
            _sem_espacos(k).startswith('["manga","detail"') for k in queries
        )

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        dados = self._initial_data(raw.text)
        if dados is None:
            return ParseResult(STATUS_INVALIDA, diagnostico="não achei o bloco #initial-data")

        detalhe = self._detalhe(dados, raw.url)
        if detalhe is None:
            return ParseResult(
                STATUS_INVALIDA, diagnostico='initial-data sem chave ["manga","detail",...]'
            )

        titulo_site = detalhe.get("title") or None
        tipo_detectado = self._tipo(detalhe, raw)
        status_publicacao = self._status_publicacao(detalhe)

        if not detalhe.get("hasChapters"):
            return ParseResult(
                STATUS_VAZIA,
                titulo_site=titulo_site,
                tipo_detectado=tipo_detectado,
                status_publicacao_detectado=status_publicacao,
                diagnostico="obra reconhecida, ainda sem capítulos (hasChapters=false)",
            )

        numero = detalhe.get("latestChapter")
        if not isinstance(numero, (int, float)) or numero <= 0:
            return ParseResult(
                STATUS_VAZIA,
                titulo_site=titulo_site,
                tipo_detectado=tipo_detectado,
                status_publicacao_detectado=status_publicacao,
                diagnostico=f"latestChapter ausente ou inválido: {numero!r}",
            )
        numero = int(numero) if float(numero).is_integer() else float(numero)

        return ParseResult(
            STATUS_OK,
            titulo_site=titulo_site,
            tipo_detectado=tipo_detectado,
            status_publicacao_detectado=status_publicacao,
            ultimo_capitulo=numero,
            link_capitulo=self._absoluta(raw.url, detalhe.get("latestChapterUrl")),
        )

    # --- scans que publicam a obra -----------------------------------------

    def grupos_scan(self, raw: RawContent) -> list[str] | None:
        """
        Nomes das scans que publicam a obra, como o comix mostra na página
        (ex.: ['Lehzin', 'The Blank', 'Temple Scan']). Vem da chave
        `["manga","groups","<hid>"]` do `#initial-data` (HANDOUT_SCRAPER_COMIX,
        seção 9). O comix só dá o nome, sem link pro site da scan.

        O formato interno dessa chave não foi visto com dados (a fixture tem
        `{}`), então a leitura é estrutural: qualquer objeto com `name`/`title`
        texto dentro dela conta como scan, esteja numa lista, em `items`/`data`
        ou aninhado em `scanlation_group`/`group`. Lista vazia = obra sem scans
        listadas; None = página sem `#initial-data` (bloqueio, layout novo).
        """
        if raw.status != "ok" or not raw.text:
            return None
        dados = self._initial_data(raw.text)
        if dados is None:
            return None
        queries = dados.get("queries")
        if not isinstance(queries, dict):
            return None

        hid = self._hid_da_url(raw.url)
        blocos = []
        if hid:
            alvo = queries.get(json.dumps(["manga", "groups", hid], separators=(",", ":")))
            if alvo is not None:
                blocos.append(alvo)
        if not blocos:
            blocos = [v for k, v in queries.items() if _sem_espacos(k).startswith('["manga","groups"')]

        nomes: list[str] = []
        for bloco in blocos:
            _coletar_nomes_grupo(bloco, nomes)
        return nomes

    # --- catálogo / busca ---------------------------------------------------

    def _base(self, url: str) -> str:
        return f"https://{host_de_url(url)}"

    def _endpoint_lista(self, url: str) -> str:
        return f"{self._base(url)}{_COMIX_PATH_LISTA}"

    def _consultar(self, url: str, params: dict) -> tuple[list[dict], dict]:
        """
        Uma página do endpoint de listagem: (items, meta). Erros viram ([], {})
        — não é exceção (listar_catalogo/buscar vazios não devem derrubar a run
        — ver update_obras.py), mas imprime o motivo, senão "0 títulos no
        catálogo" fica indistinguível de "site bloqueou o acesso" (ex.:
        challenge do Cloudflare, ver _COMIX_PATH_LISTA).
        """
        try:
            resp = http_get(self._endpoint_lista(url), params=params)
            resp.raise_for_status()
        except requests.RequestException as exc:
            print(f"  comix: falha ao consultar {self._endpoint_lista(url)}: {exc}", file=sys.stderr)
            return [], {}
        dados = _desembrulhar_resultado(_extrair_json(resp.text))
        if not isinstance(dados, dict):
            print(
                f"  comix: resposta não parseou como JSON de {self._endpoint_lista(url)}: {resp.text[:200]!r}",
                file=sys.stderr,
            )
            return [], {}
        itens = dados.get("items")
        meta = dados.get("meta")
        return (itens if isinstance(itens, list) else []), (meta if isinstance(meta, dict) else {})

    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        """(título, url relativa) de todo o catálogo, paginando por meta.hasNext.
        Emite um par por título casável (principal + alternativos) de cada
        item — ver _pares_titulo_url / _titulos_do_item.

        Desligado por padrão (comix é chapters-only): ver `_catalogo_ativo`."""
        if not _catalogo_ativo():
            return []
        resultado: list[tuple[str, str]] = []
        max_paginas = _max_paginas_catalogo()
        pagina = 1
        while pagina <= max_paginas:
            itens, meta = self._consultar(
                url,
                {
                    "page": pagina,
                    "limit": _COMIX_LIMITE_PAGINA,
                    **_order({"chapter_updated_at": "desc"}),
                },
            )
            if not itens:
                break
            resultado.extend(_pares_titulo_url(itens))
            if not meta.get("hasNext"):
                break
            pagina += 1
            time.sleep(_COMIX_DELAY)
        return resultado

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        # {"keyword": ..., "limit": 12}, sem `order`: é exatamente a chamada
        # que o diálogo de busca do próprio app faz (N.list({keyword,limit:12})
        # em main-tiv3b5-D41wynCQ.js) — sem parâmetro de ordenação, o servidor
        # decide (presumivelmente já por relevância pra busca por keyword).
        # Casa por título principal E alternativos (ver _pares_titulo_url).
        # Desligado por padrão (comix é chapters-only): ver `_catalogo_ativo`.
        if not _catalogo_ativo():
            return []
        itens, _ = self._consultar(url, {"keyword": titulo, "limit": 12})
        return _pares_titulo_url(itens)

    def url_da_fonte(self, url: str, slug: str) -> str:
        # `slug` aqui é a URL canônica relativa que a API já devolve pronta.
        return urljoin(self._base(url) + "/", slug.lstrip("/"))


# --- Temple Scan (templecomic.com, antes templetoons.com) ---------------------

# Em dez/2026 o templetoons.com passou a redirecionar (301) pra HOME do
# templecomic.com, com as mesmas URLs de obra (/comic/<slug>). O host antigo
# continua aceito e é reescrito pro novo antes do GET (ver _temple_url).
_TEMPLE_HOST = "templecomic.com"
_TEMPLE_HOSTS = ("templecomic.com", "templetoons.com")
# Grupos: slug, trecho final da URL (com o id numérico à frente nas obras antigas,
# ex. "15574-chapter-12"), número do capítulo.
_TEMPLE_CAP_RE = re.compile(r'href="/comic/([^"/]+)/((?:\d+-)?chapter-(\d+(?:-\d+)?))"')
_TEMPLE_SITEMAP_RE = re.compile(r"<loc>https://(?:www\.)?temple[a-z]+\.com/comic/([^/<]+)</loc>")
_TEMPLE_STATUS = {"ongoing": "Ongoing", "completed": "Completed", "hiatus": "Hiatus", "dropped": "Canceled"}


def _temple_url(url: str) -> str:
    """Troca o host antigo (templetoons.com) pelo atual, mantendo caminho e query."""
    p = urlparse(url)
    if host_de_url(url) in _TEMPLE_HOSTS and host_de_url(url) != _TEMPLE_HOST:
        return p._replace(netloc=_TEMPLE_HOST).geturl()
    return url


def _temple_numero(texto: str) -> float:
    """'44' -> 44.0; '8-5' -> 8.5 (o site troca o ponto decimal por hífen na URL)."""
    return float(texto.replace("-", "."))


def _fetch_curl_cffi(url: str) -> RawContent:
    """
    GET impersonando o TLS do Chrome (curl_cffi). O templetoons redireciona pra
    /challenge (Turnstile) qualquer cliente cujo fingerprint TLS não seja de
    browser — requests, cloudscraper e curl levam 307 —, mas com a impersonação
    a página vem direto, sem resolver captcha. Sem curl_cffi instalado, cai no
    fetch_http (que vai devolver acesso_bloqueado, como qualquer outro).
    """
    try:
        from curl_cffi import requests as cffi
    except ImportError:
        return fetch_http(url)
    try:
        resp = cffi.get(url, impersonate="chrome131", timeout=30, allow_redirects=False)
    except Exception as exc:  # noqa: BLE001 - qualquer falha de rede vira RawContent
        return RawContent("erro", url, diagnostico=str(exc))
    if resp.status_code in (301, 302, 307, 308) and "/challenge" in (resp.headers.get("location") or ""):
        return RawContent("acesso_bloqueado", url, diagnostico="redirecionado pro challenge Turnstile")
    if resp.status_code in (403, 503):
        return RawContent("acesso_bloqueado", url, diagnostico=f"HTTP {resp.status_code}")
    if resp.status_code >= 400:
        return RawContent("erro", url, diagnostico=f"HTTP {resp.status_code}")
    return RawContent("ok", url, text=resp.text)


class TempletoonsAdapter(SourceAdapter):
    """
    Temple Scan. Site único (por isso `matches` olha o host, sem request: o
    fingerprint por conteúdo exigiria passar pelo Turnstile só pra detectar).

    Verificado ao vivo em 2026-10-05 com curl_cffi: a página da obra
    (/comic/<slug>) traz TODOS os capítulos como links
    /comic/<slug>/chapter-<n> (44 de 44 numa obra de teste, sem buracos);
    decimais viram hífen (chapter-8-5 = 8.5). O sitemap.xml lista o acervo
    inteiro (285 obras) e serve de catálogo. Sem paywall nem moeda no HTML,
    então todo capítulo entra como livre.
    """

    id = "templetoons"
    display_name = "Temple Scan (templecomic.com, Next.js)"
    access_strategy_padrao = ACCESS_HTTP
    reconhecimento = "Host templecomic.com (or the old templetoons.com)"
    dependencias_externas = ('curl_cffi library (imitates Chrome to pass Turnstile)',)

    def matches(self, url: str) -> bool:
        return host_de_url(url) in _TEMPLE_HOSTS

    def fetch(self, url: str, access_strategy: str) -> RawContent:
        # O acesso é sempre via curl_cffi; a estratégia do domínio fica 'http'
        # pra os estágios de catálogo/descoberta (que só rodam com 'http') o usarem.
        return _fetch_curl_cffi(_temple_url(url))

    def parse(self, raw: RawContent) -> ParseResult:
        if raw.status == "acesso_bloqueado":
            return ParseResult(STATUS_BLOQUEADO, diagnostico=raw.diagnostico)
        if raw.status != "ok" or not raw.text:
            return ParseResult(STATUS_ERRO, diagnostico=raw.diagnostico or "sem conteúdo")

        slug = urlparse(raw.url).path.strip("/").split("/")[1:2]
        achados = [(s_, t, n) for s_, t, n in _TEMPLE_CAP_RE.findall(raw.text) if not slug or s_ == slug[0]]
        if not achados:
            if "/comic/" not in raw.text:
                return ParseResult(STATUS_INVALIDA, diagnostico="não parece uma página de obra do Temple Scan")
            return ParseResult(STATUS_VAZIA, diagnostico="página reconhecida, sem links de capítulo")

        s_maior, t_maior, n_maior = max(achados, key=lambda x: _temple_numero(x[2]))
        p = urlparse(raw.url)
        link = f"{p.scheme}://{p.netloc}/comic/{s_maior}/{t_maior}"
        status_pub = None
        for chave, valor in _TEMPLE_STATUS.items():
            if re.search(rf">\s*{chave}\s*<", raw.text, re.I):
                status_pub = valor
                break
        return ParseResult(
            STATUS_OK,
            titulo_site=re.sub(r"\s*-\s*Temple Scan\s*$", "", extrair_titulo_pagina(raw.text)) or None,
            ultimo_capitulo=_temple_numero(n_maior),
            link_capitulo=link,
            tipo_detectado=detectar_tipo(raw.url, raw.text),
            status_publicacao_detectado=status_pub,
        )

    def listar_capitulos(self, raw: RawContent) -> list[CapituloDetectado] | None:
        if raw.status != "ok" or not raw.text:
            return None
        slug = urlparse(raw.url).path.strip("/").split("/")[1:2]
        por_numero = {n: t for s_, t, n in _TEMPLE_CAP_RE.findall(raw.text) if not slug or s_ == slug[0]}
        numeros = sorted(por_numero, key=_temple_numero)
        if not numeros or not slug:
            return None
        p = urlparse(raw.url)
        base = f"{p.scheme}://{p.netloc}/comic/{slug[0]}"
        capitulos = []
        for i, texto in enumerate(numeros, start=1):
            numero = _temple_numero(texto)
            rotulo = f"Chapter {int(numero) if numero.is_integer() else numero}"
            capitulos.append(
                CapituloDetectado(
                    chave=chave_capitulo(numero, False),
                    numero=numero,
                    numero_texto=rotulo,
                    titulo=rotulo,
                    side_story=False,
                    url=f"{base}/{por_numero[texto]}",
                    bloqueado=False,
                    ordem=float(i),
                )
            )
        return capitulos

    # Catálogo pelo sitemap (as páginas de listagem são paginadas por JS e
    # trazem só 15 obras por vez).
    def listar_catalogo(self, url: str) -> list[tuple[str, str]]:
        raw = _fetch_curl_cffi(f"https://{_TEMPLE_HOST}/sitemap.xml")
        if raw.status != "ok" or not raw.text:
            return []
        return [(slug.replace("-", " ").title(), slug) for slug in dict.fromkeys(_TEMPLE_SITEMAP_RE.findall(raw.text))]

    def buscar(self, url: str, titulo: str) -> list[tuple[str, str]]:
        return self.listar_catalogo(url)

    def url_da_fonte(self, url: str, slug: str) -> str:
        return f"https://{_TEMPLE_HOST}/comic/{slug}"
