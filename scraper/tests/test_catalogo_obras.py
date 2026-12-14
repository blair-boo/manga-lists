"""Catálogo e busca de obras nos adaptadores que antes só liam capítulos
(catalogo_obras.py). Nenhum teste toca rede: `baixar` é trocado por um
dicionário url -> conteúdo."""

from pathlib import Path

import pytest

import catalogo_obras
from adapter_base import RawContent
from adapters import EzmangaAdapter, REGISTRY
from adapters_novos import MadaraAdapter, MagustoonAdapter, TsThemeAdapter

FIXTURES = Path(__file__).parent / "fixtures"


def fixture(nome: str) -> str:
    return (FIXTURES / nome).read_text(encoding="utf-8")


def falso(paginas: dict[str, str]):
    """Fetcher de mentira: url conhecida -> ok; o resto -> 404."""
    pedidas: list[str] = []

    def baixar(url: str) -> RawContent:
        pedidas.append(url)
        if url in paginas:
            return RawContent("ok", url, text=paginas[url])
        return RawContent("erro", url, diagnostico="HTTP 404")

    baixar.pedidas = pedidas
    return baixar


@pytest.fixture(autouse=True)
def _cache_limpo():
    catalogo_obras.limpar_cache()
    yield
    catalogo_obras.limpar_cache()


# --- ts_theme ----------------------------------------------------------------


def test_ts_theme_le_listagem_real_do_nyraxmanga():
    obras = catalogo_obras.obras_ts_theme(fixture("reais/ts_theme_catalogo_nyraxmanga.html"), "https://nyraxmanga.com")
    assert obras == [
        ("Classmate", "https://nyraxmanga.com/manga/classmate/"),
        ("Miyeon", "https://nyraxmanga.com/manga/miyeon/"),
    ]


def test_ts_theme_pagina_ate_acabar_a_proxima():
    real = fixture("reais/ts_theme_catalogo_nyraxmanga.html")
    ultima = (
        '<div class="listupd"><div class="bs"><div class="bsx">'
        '<a href="https://nyraxmanga.com/manga/outra/" title="Outra"><div class="tt">Outra</div></a>'
        '</div></div></div><div class="hpage"><a class="l" href="/manga/?page=1&amp;order=update"></a></div>'
    )
    baixar = falso(
        {
            "https://nyraxmanga.com/manga/?page=1&order=update": real,
            "https://nyraxmanga.com/manga/?page=2&order=update": ultima,
        }
    )
    obras = catalogo_obras.catalogo_ts_theme("https://nyraxmanga.com", baixar=baixar, delay=0)
    assert [t for t, _ in obras] == ["Classmate", "Miyeon", "Outra"]
    assert len(baixar.pedidas) == 2  # parou sem link .hpage a.r


def test_ts_theme_tenta_outra_pasta_quando_manga_nao_tem_listagem():
    html = fixture("reais/ts_theme_catalogo_nyraxmanga.html").replace("/manga/", "/series/")
    html = html.replace("nyraxmanga.com", "site.com").replace('class="r"', 'class="x"')
    baixar = falso({"https://site.com/series/?page=1&order=update": html})
    obras = catalogo_obras.catalogo_ts_theme("https://site.com/", baixar=baixar, delay=0)
    assert obras[0] == ("Classmate", "https://site.com/series/classmate/")
    assert baixar.pedidas[0] == "https://site.com/manga/?page=1&order=update"


def test_ts_theme_ignora_links_de_outro_host():
    html = '<div class="bsx"><a href="https://outro.com/manga/x/" title="X"></a></div>'
    assert catalogo_obras.obras_ts_theme(html, "https://site.com") == []


def test_ts_theme_busca_usa_s():
    real = fixture("reais/ts_theme_catalogo_nyraxmanga.html")
    baixar = falso({"https://nyraxmanga.com/?s=class%20mate": real})
    achados = catalogo_obras.buscar_ts_theme("https://nyraxmanga.com", "class mate", baixar=baixar)
    assert achados[0] == ("Classmate", "https://nyraxmanga.com/manga/classmate/")


# --- madara ------------------------------------------------------------------

# Sintético, mas no formato conferido no Chrome em 14/12/2026 (sleepytranslations, manhwatop):
# .c-tabs-item__content > .tab-summary > .post-title > h3 > a.
_MADARA_BUSCA = """
<div class="c-tabs-item">
  <div class="row c-tabs-item__content">
    <div class="tab-thumb"><a href="https://site.com/manga/the-duke/" title="The Duke"><img src="x.jpg"></a></div>
    <div class="tab-summary"><div class="post-title"><h3 class="h4"><a href="https://site.com/manga/the-duke/">The Duke</a></h3></div></div>
  </div>
  <div class="row c-tabs-item__content">
    <div class="tab-summary"><div class="post-title"><h3 class="h4"><a href="https://site.com/novel/a-lady/">A Lady</a></h3></div></div>
  </div>
</div>
"""


def test_madara_le_resultados_da_busca():
    obras = catalogo_obras.obras_madara(_MADARA_BUSCA, "https://site.com")
    assert obras == [("The Duke", "https://site.com/manga/the-duke/"), ("A Lady", "https://site.com/novel/a-lady/")]


def test_madara_catalogo_pagina_pela_busca_vazia_e_para_no_404():
    segunda = _MADARA_BUSCA.replace("the-duke", "outra").replace("The Duke", "Outra").replace("a-lady", "mais").replace(
        "A Lady", "Mais"
    )
    baixar = falso(
        {
            "https://site.com/?s=&post_type=wp-manga&m_orderby=latest": _MADARA_BUSCA,
            "https://site.com/page/2/?s=&post_type=wp-manga&m_orderby=latest": segunda,
        }
    )
    obras = catalogo_obras.catalogo_madara("https://site.com", baixar=baixar, delay=0)
    assert [t for t, _ in obras] == ["The Duke", "A Lady", "Outra", "Mais"]
    assert baixar.pedidas[-1] == "https://site.com/page/3/?s=&post_type=wp-manga&m_orderby=latest"


def test_madara_catalogo_para_quando_a_pagina_repete():
    baixar = falso(
        {
            "https://site.com/?s=&post_type=wp-manga&m_orderby=latest": _MADARA_BUSCA,
            "https://site.com/page/2/?s=&post_type=wp-manga&m_orderby=latest": _MADARA_BUSCA,
        }
    )
    obras = catalogo_obras.catalogo_madara("https://site.com", baixar=baixar, delay=0)
    assert len(obras) == 2
    assert len(baixar.pedidas) == 2


def test_madara_busca_com_termo():
    baixar = falso({"https://site.com/?s=the%20duke&post_type=wp-manga": _MADARA_BUSCA})
    assert catalogo_obras.buscar_madara("https://site.com", "the duke", baixar=baixar)[0][0] == "The Duke"


# --- sitemap (magustoon, nyxscans, ezmanga) ---------------------------------

_SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://magustoon.org/series/the-villainess-lives-again</loc></url>
  <url><loc>https://magustoon.org/series/the-villainess-lives-again/chapter-12</loc></url>
  <url><loc>https://magustoon.org/series/solo-max</loc></url>
  <url><loc>https://magustoon.org/series/solo-max</loc></url>
  <url><loc>https://outro.com/series/nao-entra</loc></url>
  <url><loc>https://magustoon.org/about</loc></url>
</urlset>"""


def test_sitemap_pega_so_obras_do_proprio_host():
    assert catalogo_obras.slugs_do_sitemap(_SITEMAP, "https://magustoon.org") == ["the-villainess-lives-again", "solo-max"]


def test_sitemap_tenta_o_proximo_caminho():
    baixar = falso({"https://nyxscans.com/series-sitemap.xml": _SITEMAP.replace("magustoon.org", "nyxscans.com")})
    obras = catalogo_obras.catalogo_por_sitemap(
        "https://nyxscans.com", ("/sitemaps/series.xml", "/series-sitemap.xml"), baixar=baixar
    )
    assert obras == [("The Villainess Lives Again", "the-villainess-lives-again"), ("Solo Max", "solo-max")]


def test_sitemap_indice_segue_os_filhos():
    indice = """<sitemapindex><sitemap><loc>https://site.com/sitemaps/series-1.xml</loc></sitemap>
    <sitemap><loc>https://site.com/sitemaps/chapters-2026-12.xml</loc></sitemap></sitemapindex>"""
    baixar = falso(
        {
            "https://site.com/sitemaps/series.xml": indice,
            "https://site.com/sitemaps/series-1.xml": _SITEMAP.replace("magustoon.org", "site.com"),
        }
    )
    obras = catalogo_obras.catalogo_por_sitemap("https://site.com", ("/sitemaps/series.xml",), baixar=baixar)
    assert [s for _, s in obras] == ["the-villainess-lives-again", "solo-max"]
    assert "https://site.com/sitemaps/chapters-2026-12.xml" not in baixar.pedidas


def test_sitemap_desfaz_apos_do_nyxscans():
    xml = "<urlset><url><loc>https://nyxscans.com/series/how-to-be-a-dark-hero&apos;s-daughter</loc></url></urlset>"
    assert catalogo_obras.slugs_do_sitemap(xml, "https://nyxscans.com") == ["how-to-be-a-dark-hero's-daughter"]


def test_ts_theme_segue_pagination_next_do_kingofshojo():
    pagina = (
        '<div class="bsx"><a href="https://site.com/manga/a/" title="A"></a></div>'
        '<div class="pagination"><a class="next page-numbers" href="/manga/?page=2&amp;order=update">Next</a></div>'
    )
    baixar = falso({"https://site.com/manga/?page=1&order=update": pagina})
    obras = catalogo_obras.catalogo_ts_theme("https://site.com", baixar=baixar, delay=0)
    assert obras == [("A", "https://site.com/manga/a/")]
    assert baixar.pedidas[-1] == "https://site.com/manga/?page=2&order=update"


def test_sitemap_com_cdata():
    xml = "<urlset><url><loc><![CDATA[https://site.com/series/abc]]></loc></url></urlset>"
    assert catalogo_obras.slugs_do_sitemap(xml, "https://site.com") == ["abc"]


# --- cache e integração com os adaptadores ----------------------------------


def test_cache_nao_guarda_catalogo_vazio():
    chamadas = []

    def gerar():
        chamadas.append(1)
        return [] if len(chamadas) == 1 else [("A", "a")]

    assert catalogo_obras.em_cache(("x", "y"), gerar) == []
    assert catalogo_obras.em_cache(("x", "y"), gerar) == [("A", "a")]
    assert catalogo_obras.em_cache(("x", "y"), gerar) == [("A", "a")]
    assert len(chamadas) == 2


def test_url_da_fonte_aceita_url_absoluta_ou_slug():
    assert MadaraAdapter().url_da_fonte("https://site.com", "https://site.com/novel/x/") == "https://site.com/novel/x/"
    assert TsThemeAdapter().url_da_fonte("https://www.site.com", "https://www.site.com/manga/x/") == (
        "https://www.site.com/manga/x/"
    )
    assert MagustoonAdapter().url_da_fonte("https://magustoon.org", "solo-max") == "https://magustoon.org/series/solo-max"
    assert EzmangaAdapter().url_da_fonte("https://ezmanga.org/", "abc") == "https://ezmanga.org/series/abc"


def test_raiz_mantem_www_e_esquema():
    assert catalogo_obras.raiz("https://www.site.com/manga/x/") == "https://www.site.com"
    assert catalogo_obras.raiz("site.com") == "https://site.com"


@pytest.mark.parametrize("adaptador_id", ["magustoon", "ezmanga", "ts_theme", "madara"])
def test_adaptadores_declaram_catalogo_e_busca(adaptador_id):
    capacidades = REGISTRY.por_id(adaptador_id).capacidades()
    assert capacidades["catalogo"] is True
    assert capacidades["busca"] is True


def test_busca_do_magustoon_cai_no_catalogo_sem_api(monkeypatch):
    import adapters_novos

    monkeypatch.setattr(adapters_novos, "buscar_candidatos_cms", lambda cfg, titulo: [])
    monkeypatch.setattr(
        catalogo_obras,
        "catalogo_por_sitemap",
        lambda base, caminhos, **kw: [("Solo Max", "solo-max")],
    )
    assert MagustoonAdapter().buscar("https://magustoon.org", "solo max") == [("Solo Max", "solo-max")]


def test_busca_do_nyxscans_usa_a_api(monkeypatch):
    import adapters_novos

    pedidos = []

    def api(cfg, titulo):
        pedidos.append(cfg["api"])
        return [("Duke", "duke")]

    monkeypatch.setattr(adapters_novos, "buscar_candidatos_cms", api)
    assert MagustoonAdapter().buscar("https://nyxscans.com", "duke") == [("Duke", "duke")]
    assert pedidos == ["https://api.nyxscans.com"]
