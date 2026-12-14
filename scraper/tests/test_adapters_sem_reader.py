"""Parse dos adaptadores que só buscam o último capítulo (novelshub,
ts_theme, mgread, vymanga, mangafox), com fixtures sintéticos mínimos em
scraper/tests/fixtures/. Nenhum teste toca rede."""

from pathlib import Path

import pytest

from adapter_base import RawContent, STATUS_BLOQUEADO, STATUS_INVALIDA, STATUS_OK, STATUS_VAZIA
from adapters_novos import MangaFoxAdapter, MgreadAdapter, NovelsHubAdapter, TsThemeAdapter, VymangaAdapter

FIXTURES = Path(__file__).parent / "fixtures"


def fixture(nome: str) -> str:
    return (FIXTURES / nome).read_text(encoding="utf-8")


def test_novelshub_pega_o_maior_capitulo_do_feed():
    raw = RawContent("ok", "https://valirscans.org/series/obra-de-teste/feed.xml", text=fixture("novelshub_feed.xml"))
    resultado = NovelsHubAdapter().parse(raw)
    assert resultado.status == STATUS_OK
    assert resultado.ultimo_capitulo == 120.5
    assert resultado.link_capitulo.endswith("/chapter-120-5")


def test_novelshub_feed_invalido_nao_levanta():
    raw = RawContent("ok", "https://valirscans.org/series/x/feed.xml", text="<html>não é xml")
    assert NovelsHubAdapter().parse(raw).status == STATUS_INVALIDA


def test_ts_theme_le_so_a_lista_da_obra():
    raw = RawContent("ok", "https://kingofshojo.com/manga/obra-de-teste/", text=fixture("ts_theme_series.html"))
    resultado = TsThemeAdapter().parse(raw)
    assert resultado.status == STATUS_OK
    # 300 é de uma obra recomendada, fora do #chapterlist.
    assert resultado.ultimo_capitulo == 57
    assert resultado.link_capitulo.endswith("obra-de-teste-chapter-57/")


def test_ts_theme_sem_lista():
    raw = RawContent("ok", "https://kingofshojo.com/manga/x/", text="<html><body>tema mudou</body></html>")
    assert TsThemeAdapter().parse(raw).status == STATUS_INVALIDA


def test_mgread_usa_o_titulo_e_os_links():
    raw = RawContent("ok", "https://mgread.io/manga/obra-de-teste/", text=fixture("mgread_series.html"))
    resultado = MgreadAdapter().parse(raw)
    assert resultado.status == STATUS_OK
    assert resultado.ultimo_capitulo == 26


def test_mgread_sem_capitulo():
    raw = RawContent("ok", "https://mgread.io/manga/x/", text="<html><head><title>Obra</title></head></html>")
    assert MgreadAdapter().parse(raw).status == STATUS_VAZIA


def test_vymanga_pega_o_maior_numero_da_url():
    raw = RawContent("ok", "https://vymanga.com/obra-de-teste", text=fixture("vymanga_series.html"))
    resultado = VymangaAdapter().parse(raw)
    assert resultado.status == STATUS_OK
    assert resultado.ultimo_capitulo == 88


def test_vymanga_sem_bloco_de_capitulos():
    raw = RawContent("ok", "https://vymanga.com/x", text="<html></html>")
    assert VymangaAdapter().parse(raw).status == STATUS_INVALIDA


def test_mangafox_pega_o_maior_capitulo():
    raw = RawContent("ok", "https://fanfox.net/manga/obra_de_teste/", text=fixture("mangafox_series.html"))
    resultado = MangaFoxAdapter().parse(raw)
    assert resultado.status == STATUS_OK
    assert resultado.ultimo_capitulo == 12


@pytest.mark.parametrize("adapter", [NovelsHubAdapter(), TsThemeAdapter(), MgreadAdapter(), VymangaAdapter(), MangaFoxAdapter()])
def test_acesso_bloqueado_vira_status_bloqueado(adapter):
    raw = RawContent("acesso_bloqueado", "https://x.com", diagnostico="HTTP 403")
    assert adapter.parse(raw).status == STATUS_BLOQUEADO
