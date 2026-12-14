"""Modo comix do estágio de fontes: leitura das scans da página do comix e
dedução do domínio de cada scan. Sem rede nem Supabase."""

import json

import pytest

from adapter_base import RawContent
from adapters_novos import ComixAdapter
from fontes_comix import deduzir_dominio, ja_tem_fonte_no_dominio, nucleo_nome, rotulo_dominio

URL = "https://comix.to/title/5r1vm-i-became-the-sultans-spoils-of-war"


def _html_com_grupos(valor_groups, hid: str = "5r1vm") -> str:
    queries = {
        json.dumps(["manga", "detail", hid], separators=(",", ":")): {"hid": hid, "title": "X"},
        json.dumps(["manga", "groups", hid], separators=(",", ":")): valor_groups,
    }
    blob = json.dumps({"page": "manga", "queries": queries, "manga": {"hid": hid}}, separators=(",", ":"))
    return f'<html><body><script type="application/json" id="initial-data">{blob}</script></body></html>'


ESPERADO = ["Lehzin", "The Blank", "Temple Scan", "Athrea Scan"]


@pytest.mark.parametrize(
    "valor",
    [
        # lista direta
        [{"id": 1, "name": "Lehzin"}, {"id": 2, "name": "The Blank"}, {"id": 3, "name": "Temple Scan"},
         {"id": 4, "name": "Athrea Scan"}],
        # envelope de API paginada
        {"items": [{"name": n, "slug": n.lower()} for n in ESPERADO], "meta": {"total": 4}},
        # React Query com páginas e grupo aninhado no item
        {"pages": [{"data": [{"scanlation_group": {"title": n}} for n in ESPERADO]}], "pageParams": [1]},
        # repetido e com espaço sobrando
        [{"name": "Lehzin"}, {"name": " The  Blank "}, {"name": "Lehzin"}, {"name": "Temple Scan"},
         {"name": "Athrea Scan"}],
    ],
)
def test_grupos_scan_formatos(valor):
    raw = RawContent("ok", URL, text=_html_com_grupos(valor))
    assert ComixAdapter().grupos_scan(raw) == ESPERADO


def test_grupos_scan_vazio_e_sem_initial_data():
    adapter = ComixAdapter()
    assert adapter.grupos_scan(RawContent("ok", URL, text=_html_com_grupos({}))) == []
    assert adapter.grupos_scan(RawContent("ok", URL, text="<html>challenge</html>")) is None
    assert adapter.grupos_scan(RawContent("acesso_bloqueado", URL, text=None)) is None


def test_grupos_scan_hid_diferente_cai_na_varredura():
    raw = RawContent("ok", "https://comix.to/title/outro-x", text=_html_com_grupos([{"name": "Nyx Scans"}]))
    assert ComixAdapter().grupos_scan(raw) == ["Nyx Scans"]


def test_nucleo_nome_e_rotulo():
    assert nucleo_nome("Nyx Scans") == "nyx"
    assert nucleo_nome("nyxscans") == "nyx"
    assert nucleo_nome("The Blank") == "theblank"
    assert nucleo_nome("Temple Scan") == "temple"
    assert nucleo_nome("Scans") == "scans"  # não sobra núcleo vazio
    assert rotulo_dominio("templetoons.com") == "templetoons"
    assert rotulo_dominio("m.tapas.io") == "tapas"
    assert rotulo_dominio("site.co.uk") == "site"


def test_deduzir_dominio():
    dominios = {"nyxscans.com", "valirscans.org", "templetoons.com", "kingofshojo.com", "lezhinus.com"}
    assert deduzir_dominio("Nyx Scans", dominios) == "nyxscans.com"
    assert deduzir_dominio("Valir Scans", dominios) == "valirscans.org"
    assert deduzir_dominio("Temple Scan", dominios) == "templetoons.com"
    assert deduzir_dominio("Athrea Scan", dominios) is None
    # Ambíguo: não chuta.
    assert deduzir_dominio("Temple Scan", dominios | {"templecomic.com"}) is None
    # Núcleo curto demais.
    assert deduzir_dominio("TL", {"tl.com"}) is None


def test_ja_tem_fonte_no_dominio():
    fontes = [
        {"site": "nyxscans", "url": "https://nyxscans.com/series/x"},
        {"site": "comix.to", "url": "https://comix.to/title/abc-x"},
    ]
    assert ja_tem_fonte_no_dominio(fontes, "nyxscans.com", "nyxscans")
    assert not ja_tem_fonte_no_dominio(fontes, "templetoons.com", "templetoons.com")
    # Por host da URL, mesmo com outro nome de site (ou subdomínio).
    assert ja_tem_fonte_no_dominio([{"site": None, "url": "https://www.templetoons.com/comic/x"}],
                                   "templetoons.com", "templetoons.com")
