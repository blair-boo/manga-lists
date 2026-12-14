"""Saúde por domínio, reteste semanal, ficha dos adaptadores e herança de
adaptador entre espelhos. Nada aqui toca rede nem Supabase."""

import json

import pytest

import designar_adaptadores
import exportar_adaptadores
import retestar_adaptadores
import saude
from adapter_base import ParseResult, RawContent, STATUS_INVALIDA, STATUS_OK
from adapters import REGISTRY


# --- saúde --------------------------------------------------------------------


@pytest.mark.parametrize(
    "avaliadas,sem_capitulo,tem_adaptador,sem_scraper,esperado",
    [
        (10, 0, True, False, saude.OK),
        (10, 4, True, False, saude.OK),
        (10, 5, True, False, saude.DEGRADADO),
        (10, 9, True, False, saude.DEGRADADO),
        (10, 10, True, False, saude.PARADO),
        (1, 1, True, False, saude.PARADO),
        (0, 0, True, False, saude.OK),
        (69, 69, False, False, saude.SEM_ADAPTADOR),
        (69, 69, False, True, saude.SEM_SCRAPER),
        (69, 69, True, True, saude.SEM_SCRAPER),
    ],
)
def test_avaliar_saude(avaliadas, sem_capitulo, tem_adaptador, sem_scraper, esperado):
    assert saude.avaliar_saude(avaliadas, sem_capitulo, tem_adaptador, sem_scraper) == esperado


def test_so_degradado_e_parado_sao_alerta():
    assert saude.eh_alerta(saude.DEGRADADO)
    assert saude.eh_alerta(saude.PARADO)
    assert not saude.eh_alerta(saude.OK)
    assert not saude.eh_alerta(saude.SEM_ADAPTADOR)
    assert not saude.eh_alerta(saude.SEM_SCRAPER)


class _TabelaFalsa:
    def __init__(self, registro, falhar=False):
        self.registro = registro
        self.falhar = falhar

    def update(self, dados):
        self.registro["update"] = dados
        return self

    def eq(self, coluna, valor):
        self.registro["eq"] = (coluna, valor)
        return self

    def execute(self):
        if self.falhar:
            raise RuntimeError("column saude does not exist")
        return self


class _SupabaseFalso:
    def __init__(self, falhar=False):
        self.registro = {}
        self.falhar = falhar

    def table(self, nome):
        self.registro["tabela"] = nome
        return _TabelaFalsa(self.registro, self.falhar)


def test_gravar_saude_marca_ultimo_sucesso_so_com_capitulo():
    sb = _SupabaseFalso()
    assert saude.gravar_saude(sb, "nyxscans", 10, 3, True, False) == saude.OK
    assert sb.registro["eq"] == ("nome", "nyxscans")
    assert "ultimo_sucesso_em" in sb.registro["update"]

    sb = _SupabaseFalso()
    assert saude.gravar_saude(sb, "kingofshojo.com", 5, 5, True, False) == saude.PARADO
    assert "ultimo_sucesso_em" not in sb.registro["update"]


def test_gravar_saude_sem_migration_nao_derruba_a_run():
    assert saude.gravar_saude(_SupabaseFalso(falhar=True), "x.com", 2, 0, True, False) == saude.OK


# --- reteste ------------------------------------------------------------------


def test_escolher_fonte_prefere_a_que_ja_trouxe_capitulo():
    fontes = [
        {"url": "https://outro.com/a", "ultimo_capitulo_detectado": 5},
        {"url": "https://www.site.com/x", "ultimo_capitulo_detectado": None},
        {"url": "https://site.com/y", "ultimo_capitulo_detectado": 12},
    ]
    assert retestar_adaptadores.escolher_fonte(fontes, "site.com")["url"] == "https://site.com/y"
    assert retestar_adaptadores.escolher_fonte(fontes, "nada.com") is None


def test_reteste_falha_com_estrutura_invalida(monkeypatch):
    adapter = REGISTRY.por_id("madara")
    monkeypatch.setattr(adapter, "fetch", lambda url, estrategia: RawContent("ok", url, text="<html></html>"))
    monkeypatch.setattr(adapter, "parse", lambda raw: ParseResult(STATUS_INVALIDA, diagnostico="tema mudou"))
    site = {"nome": "x.com", "url_base": "https://x.com", "adaptador": "madara", "access_strategy": "http"}
    resultado = retestar_adaptadores.testar_site(site, {"url": "https://x.com/manga/a/"})
    assert resultado["ok"] is False
    assert resultado["adaptador"] == "madara"
    assert resultado["diagnostico"] == "tema mudou"


def test_reteste_ok(monkeypatch):
    adapter = REGISTRY.por_id("madara")
    monkeypatch.setattr(adapter, "fetch", lambda url, estrategia: RawContent("ok", url, text="<html></html>"))
    monkeypatch.setattr(adapter, "parse", lambda raw: ParseResult(STATUS_OK, ultimo_capitulo=42))
    site = {"nome": "x.com", "url_base": "https://x.com", "adaptador": "madara", "access_strategy": None}
    resultado = retestar_adaptadores.testar_site(site, {"url": "/manga/a/"})
    assert resultado["ok"] is True
    assert resultado["capitulo"] == 42
    assert resultado["url"] == "https://x.com/manga/a/"


def test_reteste_sem_fonte_e_pulado_sem_virar_falha():
    site = {"nome": "comix.ws", "url_base": "https://comix.ws", "adaptador": "comix"}
    resultado = retestar_adaptadores.testar_site(site, None)
    assert resultado["ok"] is None
    assert resultado["status"] == "sem_fonte"


def test_reteste_adaptador_que_sumiu_do_codigo():
    site = {"nome": "x.com", "url_base": "https://x.com", "adaptador": "nao-existe"}
    assert retestar_adaptadores.testar_site(site, None)["ok"] is False


# --- ficha dos adaptadores ------------------------------------------------------


def test_json_dos_adaptadores_esta_atualizado():
    """Se falhar: rode `python scraper/exportar_adaptadores.py` e commite o JSON."""
    gerado = exportar_adaptadores.gerar_json()
    assert exportar_adaptadores.DESTINO.read_text(encoding="utf-8") == gerado


def test_toda_ficha_tem_nome_e_reconhecimento():
    for ficha in json.loads(exportar_adaptadores.gerar_json()):
        assert ficha["nome"], ficha["id"]
        assert ficha["reconhecimento"], ficha["id"]


def test_capacidades_seguem_os_metodos():
    fichas = {f["id"]: f for f in json.loads(exportar_adaptadores.gerar_json())}
    assert fichas["madara"]["lista_reader"] is True
    assert fichas["ts_theme"]["lista_reader"] is False
    assert fichas["templetoons"]["catalogo"] is True
    assert fichas["cms-generico"]["busca"] is True
    # Comix tem catálogo no código, mas desligado em produção.
    assert fichas["comix"]["catalogo"] is False


# --- espelhos e detecção ---------------------------------------------------------


class _SupabaseGravador:
    def __init__(self):
        self.updates = []

    def table(self, nome):
        sb = self

        class T:
            def update(self, dados):
                self.dados = dados
                return self

            def eq(self, coluna, valor):
                sb.updates.append((valor, self.dados))
                return self

            def execute(self):
                return self

        return T()


def test_espelho_herda_adaptador_do_grupo():
    todos = [
        {"id": "1", "nome": "comix.to", "grupo": "comix.to", "adaptador": "comix", "access_strategy": "http", "ativo": True},
        {"id": "2", "nome": "comix.li", "grupo": "comix.to", "adaptador": None, "ativo": False},
        {"id": "3", "nome": "solto.com", "grupo": None, "adaptador": None, "ativo": True},
    ]
    sem = [s for s in todos if not s["adaptador"]]
    sb = _SupabaseGravador()
    assert designar_adaptadores.herdar_do_grupo(sb, sem, todos) == 1
    id_, dados = sb.updates[0]
    assert id_ == "2"
    assert dados["adaptador"] == "comix"
    assert dados["ativo"] is True
    assert todos[2]["adaptador"] is None


def test_urls_de_teste_usam_a_pagina_de_uma_obra_primeiro():
    site = {"nome": "kingofshojo.com", "url_base": "https://kingofshojo.com"}
    fontes = [{"url": "https://outro.com/a"}, {"url": "https://www.kingofshojo.com/manga/obra/"}]
    assert designar_adaptadores.urls_de_teste(site, fontes) == [
        "https://www.kingofshojo.com/manga/obra/",
        "https://kingofshojo.com",
    ]
    assert designar_adaptadores.urls_de_teste(site, []) == ["https://kingofshojo.com"]


# --- reconhecimento mais estrito (readhive, mangafox) ---------------------------


def _servir(monkeypatch, html):
    import adapters_novos

    monkeypatch.setattr(adapters_novos, "fetch_http", lambda url: RawContent("ok", url, text=html))


def test_readhive_nao_reconhece_qualquer_site_com_unpoly(monkeypatch):
    adapter = REGISTRY.por_id("readhive")
    _servir(monkeypatch, '<a up-follow href="/blog/post">x</a>')
    assert adapter.matches("https://outro-site.com") is False
    _servir(monkeypatch, '<a up-follow href="/series/123">x</a>')
    assert adapter.matches("https://readhive.org") is True


def test_mangafox_exige_a_marca_do_site_no_conteudo(monkeypatch):
    adapter = REGISTRY.por_id("mangafox")
    _servir(monkeypatch, '<a href="/manga/obra/c010/1.html">10</a>')
    assert adapter.matches("https://agregador.com/manga/obra/") is False
    _servir(monkeypatch, '<title>FanFox</title><a href="/manga/obra/c010/1.html">10</a>')
    assert adapter.matches("https://espelho-fanfox.com/manga/obra/") is True
    assert adapter.matches("https://fanfox.net/manga/obra/") is True


# --- domínios fora do ar (migration 0030) --------------------------------------


class _ConsultaFalsa:
    def __init__(self, linhas, falhar=False):
        self.linhas = linhas
        self.falhar = falhar
        self.not_ = self

    def table(self, _nome):
        return self

    def select(self, *_a):
        return self

    def is_(self, *_a):
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, *_a):
        return self

    def execute(self):
        if self.falhar:
            raise RuntimeError("column sites_suportados.fora_do_ar_em does not exist")

        class R:
            data = self.linhas

        return R()


def test_carregar_fora_do_ar_devolve_nomes_minusculos():
    assert saude.carregar_fora_do_ar(_ConsultaFalsa([{"nome": "S2Read.com"}])) == {"s2read.com"}


def test_carregar_fora_do_ar_sem_migration_nao_pula_nada():
    assert saude.carregar_fora_do_ar(_ConsultaFalsa([], falhar=True)) == set()
