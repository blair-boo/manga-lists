"""Adaptador do NovelDex. Formato conferido na API pública em 29/12/2026."""

import json

import pytest

import adapter_base
import adapters_noveldex as nd
import catalogo_obras
from adapter_base import STATUS_INVALIDA, STATUS_OK, STATUS_VAZIA, RawContent
from adapters import REGISTRY

URL = "https://noveldex.io/series/novel/my-possession-became-a-ghost-story"


@pytest.fixture(autouse=True)
def sem_espera(monkeypatch):
    monkeypatch.setattr(nd.time, "sleep", lambda _: None)
    catalogo_obras.limpar_cache()


def capitulo(n, livre=True, abre_em=None, titulo=None):
    return {
        "number": n,
        "title": titulo or f"Chapter {n}",
        "is_free": livre,
        "is_premium": not livre,
        "early_access_until": abre_em,
        "url": f"{URL}/chapter/{n}",
    }


def bruto(capitulos, url=URL):
    return RawContent("ok", url, text=json.dumps({"title": "My Possession", "chapters": capitulos}))


def api(monkeypatch, respostas):
    """Troca o fetcher: responde pela primeira chave contida na URL e anota os pedidos."""
    pedidos = []

    def baixar(url):
        pedidos.append(url)
        for trecho, corpo in respostas:
            if trecho in url:
                return RawContent("ok", url, text=json.dumps(corpo))
        return RawContent("erro", url, diagnostico="HTTP 404")

    monkeypatch.setitem(nd.FETCHERS, "http", baixar)
    return pedidos


def test_registry_reconhece_pelo_host():
    assert REGISTRY.detect(URL).id == "noveldex"


def test_ultimo_lancado_e_ultimo_livre():
    pr = nd.NoveldexAdapter().parse(bruto([capitulo(223), capitulo(224), capitulo(225, False)]))
    assert (pr.status, pr.ultimo_capitulo, pr.ultimo_capitulo_livre) == (STATUS_OK, 225, 224)
    assert pr.link_capitulo == f"{URL}/chapter/225"
    assert pr.tipo_detectado == "novel"


def test_tudo_livre_e_tudo_pago():
    adapter = nd.NoveldexAdapter()
    assert adapter.parse(bruto([capitulo(1), capitulo(2)])).ultimo_capitulo_livre is None
    assert adapter.parse(bruto([capitulo(1, False), capitulo(2, False)])).ultimo_capitulo_livre == 0


def test_sem_capitulos_e_formato_errado():
    adapter = nd.NoveldexAdapter()
    assert adapter.parse(bruto([])).status == STATUS_VAZIA
    assert adapter.parse(RawContent("ok", URL, text="<html></html>")).status == STATUS_INVALIDA


def test_reader_marca_bloqueados():
    caps = nd.NoveldexAdapter().listar_capitulos(
        bruto([capitulo(1, titulo="The Door"), capitulo(2, False, "2027-01-03T12:00:00.000Z")])
    )
    assert [(c.chave, c.titulo, c.bloqueado, c.url, c.disponivel_em) for c in caps] == [
        ("1", "The Door", False, f"{URL}/chapter/1", None),
        ("2", None, True, None, "2027-01-03"),
    ]


def test_fetch_usa_a_api_e_ignora_a_query_da_url(monkeypatch):
    pedidos = api(monkeypatch, [("/api/ai/series/dare-i-hope", {"chapters": [capitulo(1)]})])
    raw = nd.NoveldexAdapter().fetch("https://noveldex.io/series/novel/dare-i-hope?ref=search", "http")
    assert pedidos == ["https://noveldex.io/api/ai/series/dare-i-hope?type=novel"]
    assert raw.status == "ok"


def test_fetch_pagina_quando_a_lista_vem_cortada(monkeypatch):
    api(
        monkeypatch,
        [
            ("page=1", {"chapters": [capitulo(1)], "pagination": {"has_more": True}}),
            ("page=2", {"chapters": [capitulo(2001)], "pagination": {"has_more": False}}),
            ("/api/ai/series/", {"chapters": [capitulo(1)], "chapters_truncated": True}),
        ],
    )
    adapter = nd.NoveldexAdapter()
    assert adapter.parse(adapter.fetch(URL, "http")).ultimo_capitulo == 2001


def test_429_espera_e_tenta_de_novo(monkeypatch):
    respostas = [RawContent("erro", URL, diagnostico="HTTP 429"), RawContent("ok", URL, text="{}")]
    monkeypatch.setitem(nd.FETCHERS, "http", lambda url: respostas.pop(0))
    assert nd._pedir(URL).status == "ok"


def test_catalogo_percorre_as_paginas(monkeypatch):
    pedidos = api(
        monkeypatch,
        [
            ("page=1", {"data": [{"slug": "a", "title": "A"}], "pagination": {"has_more": True}}),
            ("page=2", {"data": [{"slug": "b", "title": "B"}], "pagination": {"has_more": False}}),
        ],
    )
    adapter = nd.NoveldexAdapter()
    assert adapter.listar_catalogo("https://noveldex.io") == [
        ("A", "https://noveldex.io/series/novel/a"),
        ("B", "https://noveldex.io/series/novel/b"),
    ]
    assert all("type=novel" in p for p in pedidos)


def test_busca_inclui_titulos_alternativos(monkeypatch):
    resultado = {"slug": "a", "title": "A", "original_title": "가", "alternative_titles": ["Other A"]}
    api(monkeypatch, [("/search?", {"results": [resultado]})])
    adapter = nd.NoveldexAdapter()
    url = "https://noveldex.io/series/novel/a"
    assert adapter.buscar("https://noveldex.io", "A title") == [("A", url), ("가", url), ("Other A", url)]
    assert adapter.url_da_fonte("https://noveldex.io", url) == url
    assert adapter.buscar("https://noveldex.io", "x") == []


def test_catalogo_repete_a_pagina_que_falhou(monkeypatch):
    ok = json.dumps({"data": [{"slug": "a", "title": "A"}], "pagination": {"has_more": False}})
    respostas = [RawContent("erro", URL, diagnostico="HTTP 500"), RawContent("ok", URL, text=ok)]
    monkeypatch.setitem(nd.FETCHERS, "http", lambda url: respostas.pop(0))
    assert len(nd.NoveldexAdapter().listar_catalogo("https://noveldex.io")) == 1


def test_catalogo_incompleto_vai_pro_log(monkeypatch, capsys):
    api(monkeypatch, [("page=1", {"data": [{"slug": "a", "title": "A"}], "pagination": {"has_more": True}})])
    assert len(nd.NoveldexAdapter().listar_catalogo("https://noveldex.io")) == 1
    assert "parou na página 2 (HTTP 404)" in capsys.readouterr().out


def test_json_com_frase_de_desafio_na_sinopse_nao_e_bloqueio():
    class Resposta:
        status_code = 200
        text = '{"description": "Just a moment, my lady"}'

        def __init__(self, tipo):
            self.headers = {"content-type": tipo}

    assert not adapter_base._parece_cloudflare(Resposta("application/json; charset=utf-8"))
    assert adapter_base._parece_cloudflare(Resposta("text/html"))
