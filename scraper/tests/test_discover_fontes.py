import requests

import discover_fontes
from discover_fontes import (
    dominio_em,
    montar_busca_web,
    parse_modo_web,
    parse_tipos,
)


def test_parse_tipos():
    assert parse_tipos("manga") == {"manga"}
    assert parse_tipos("novel") == {"novel"}
    assert parse_tipos("manga,novel") is None
    assert parse_tipos("") is None
    assert parse_tipos(None) is None
    assert parse_tipos("lixo") is None


def test_parse_modo_web():
    assert parse_modo_web("somente") == "somente"
    assert parse_modo_web(" Excluir ") == "excluir"
    assert parse_modo_web("") is None
    assert parse_modo_web("outro") is None


def test_dominio_em_aceita_subdominio():
    assert dominio_em("a.com", {"a.com"})
    assert dominio_em("m.a.com", {"a.com"})
    assert not dominio_em("xa.com", {"a.com"})


def test_busca_geral_usa_novel_para_novels():
    assert montar_busca_web({"titulo": "X", "tipo": "Novel"}, None, set())["query"] == "X novel read online"
    busca = montar_busca_web({"titulo": "X", "tipo": "Manhwa"}, None, {"a.com"})
    assert busca["query"] == "X manga read online"
    assert "include_domains" not in busca and "exclude_domains" not in busca


def test_modos_viram_filtro_de_dominio():
    obra = {"titulo": "X", "tipo": "Manga"}
    assert montar_busca_web(obra, "somente", {"b.com", "a.com"})["include_domains"] == ["a.com", "b.com"]
    assert montar_busca_web(obra, "excluir", {"a.com"})["exclude_domains"] == ["a.com"]


def test_escolhe_o_melhor_resultado_ignorando_bloqueados(monkeypatch):
    resultados = [
        ("https://bloqueado.com/manga/x", "Solo Leveling"),
        ("https://mangasite.com/manga/solo-leveling", "Solo Leveling"),
    ]
    monkeypatch.setattr(discover_fontes, "pesquisar_web", lambda busca: resultados)
    achado = discover_fontes.buscar_fallback_web(
        {"titulo": "Solo Leveling", "tipo": "Manga"}, {"bloqueado.com"}, disjuntor=discover_fontes.DisjuntorWeb()
    )
    assert achado[0] == "https://mangasite.com/manga/solo-leveling"


def _rodar_buscas(monkeypatch, erro):
    chamadas = []

    def falha(busca):
        chamadas.append(busca)
        raise erro

    monkeypatch.setattr(discover_fontes, "pesquisar_web", falha)
    disjuntor = discover_fontes.DisjuntorWeb()
    for _ in range(20):
        discover_fontes.buscar_fallback_web({"titulo": "X", "tipo": "Manga"}, set(), disjuntor=disjuntor)
    assert disjuntor.aberto
    return len(chamadas)


def test_busca_web_desiste_depois_de_falhas_seguidas(monkeypatch):
    erro = requests.ConnectTimeout("sem resposta")
    assert _rodar_buscas(monkeypatch, erro) == discover_fontes.LIMITE_FALHAS_WEB


def test_busca_web_para_na_primeira_resposta_sem_cota(monkeypatch):
    resposta = requests.Response()
    resposta.status_code = 429
    assert _rodar_buscas(monkeypatch, requests.HTTPError(response=resposta)) == 1


def test_sucesso_zera_as_falhas_da_busca_web():
    disjuntor = discover_fontes.DisjuntorWeb()
    for _ in range(discover_fontes.LIMITE_FALHAS_WEB - 1):
        disjuntor.registrar(False)
    disjuntor.registrar(True)
    disjuntor.registrar(False)
    assert not disjuntor.aberto
