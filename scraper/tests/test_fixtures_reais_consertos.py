"""Consertos do passo 2A (14/12/2026) contra os recortes REAIS em
fixtures/reais/: nyxscans no adaptador magustoon e Temple Scan no domínio
templecomic.com. Nenhum teste toca a rede."""

from pathlib import Path

import adapters_novos
from adapter_base import STATUS_OK, RawContent
from adapters_novos import MagustoonAdapter, TempletoonsAdapter

REAIS = Path(__file__).parent / "fixtures" / "reais"


def _ler(nome: str) -> str:
    return (REAIS / nome).read_text(encoding="utf-8")


def test_nyxscans_real_le_pelo_magustoon():
    url = "https://nyxscans.com/series/marquis-of-marron"
    pr = MagustoonAdapter().parse(RawContent("ok", url, text=_ler("nyxscans_series.html")))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 58
    assert pr.link_capitulo == "https://nyxscans.com/series/marquis-of-marron/chapter-58"


def test_nyxscans_reconhecido_pelo_bundle_astro(monkeypatch):
    """Sem 'magustoon' no host, o reconhecimento vem do /_vcomics/ no HTML."""
    html = _ler("nyxscans_series.html")
    monkeypatch.setattr(adapters_novos, "fetch_http", lambda u: RawContent("ok", u, text=html))
    assert MagustoonAdapter().matches("https://nyxscans.com/series/marquis-of-marron") is True


def test_templecomic_real_le_o_ultimo_capitulo():
    url = "https://templecomic.com/comic/i-hold-the-heart-of-a-tyrant"
    pr = TempletoonsAdapter().parse(RawContent("ok", url, text=_ler("templecomic_obra.html")))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 23
    assert pr.link_capitulo == "https://templecomic.com/comic/i-hold-the-heart-of-a-tyrant/68853-chapter-23"
    assert pr.titulo_site == "I Hold The Heart Of A Tyrant"


def test_temple_aceita_os_dois_hosts():
    a = TempletoonsAdapter()
    assert a.matches("https://templecomic.com/comic/x")
    assert a.matches("https://templetoons.com/comic/x")
    assert not a.matches("https://outro.com/comic/x")


def test_temple_reescreve_o_host_antigo_antes_do_get(monkeypatch):
    pedidas = []
    monkeypatch.setattr(adapters_novos, "_fetch_curl_cffi", lambda u: pedidas.append(u) or RawContent("ok", u, text=""))
    TempletoonsAdapter().fetch("https://templetoons.com/comic/swans-grave", "http")
    assert pedidas == ["https://templecomic.com/comic/swans-grave"]


def test_temple_catalogo_le_o_sitemap_novo(monkeypatch):
    sitemap = (
        "<urlset><url><loc>https://templecomic.com/comic/solstice</loc></url>"
        "<url><loc>https://templecomic.com/comic/sanhos-coffin</loc></url></urlset>"
    )
    monkeypatch.setattr(adapters_novos, "_fetch_curl_cffi", lambda u: RawContent("ok", u, text=sitemap))
    a = TempletoonsAdapter()
    assert a.listar_catalogo("https://templecomic.com") == [("Solstice", "solstice"), ("Sanhos Coffin", "sanhos-coffin")]
    assert a.url_da_fonte("", "solstice") == "https://templecomic.com/comic/solstice"


def test_madara_post_bloqueado_tenta_curl_cffi(monkeypatch):
    """manhwatop/kissmanga.in/ateliersolaris: o POST ajax/chapters leva 403 no Actions."""

    class _Resp:
        status_code = 403
        ok = False
        text = ""

    monkeypatch.setattr(adapters_novos.requests, "post", lambda *a, **k: _Resp())
    chamadas = []

    def _cffi(url, metodo="GET", headers=None):
        chamadas.append((url, metodo))
        return RawContent("ok", url, text='<li class="wp-manga-chapter"><a href="https://manhwatop.com/manga/x/chapter-5/">Chapter 5</a></li>')

    monkeypatch.setattr(adapters_novos, "fetch_curl_cffi", _cffi)
    raw = adapters_novos.MadaraAdapter().fetch("https://manhwatop.com/manga/x/", "http")
    assert raw.status == "ok"
    assert chamadas == [("https://manhwatop.com/manga/x/ajax/chapters/?t=1", "POST")]
