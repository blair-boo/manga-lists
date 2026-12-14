"""Testes do vigia de bloqueio do comix (vigia_bloqueio.py) e da cadeia de
fallbacks do fetch_http (curl, depois curl_cffi). Nenhum teste toca a rede."""

import pytest

import adapter_base
import vigia_bloqueio
from adapter_base import RawContent


@pytest.fixture(autouse=True)
def _limpa_estado():
    vigia_bloqueio.resetar_estado()


# --- bloqueio explícito ------------------------------------------------------


def test_bloqueio_so_conta_pra_host_vigiado():
    vigia_bloqueio.registrar_bloqueio("https://outro.site/x", "HTTP 403")
    assert vigia_bloqueio.bloqueios() == {}

    vigia_bloqueio.registrar_bloqueio("https://comix.to/title/x", "HTTP 403 (possível Cloudflare)")
    assert vigia_bloqueio.bloqueios() == {"comix.to": "HTTP 403 (possível Cloudflare)"}


def test_bloqueio_vale_pros_espelhos_e_ignora_www():
    vigia_bloqueio.registrar_bloqueio("https://www.comix.ws/title/x", "403")
    assert "comix.ws" in vigia_bloqueio.bloqueios()


def test_bloqueio_guarda_o_primeiro_diagnostico_por_host():
    vigia_bloqueio.registrar_bloqueio("https://comix.to/a", "primeiro")
    vigia_bloqueio.registrar_bloqueio("https://comix.to/b", "segundo")
    assert vigia_bloqueio.bloqueios() == {"comix.to": "primeiro"}


def test_bloqueios_vazio_quando_nada_bloqueou():
    assert vigia_bloqueio.bloqueios() == {}


# --- limiar de "parou de achar capítulo" -------------------------------------


def test_taxa_sem_capitulo_acima_do_limiar_registra():
    """O caso silencioso: o site responde 200 mas parou de entregar capítulo."""
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 273, 273) is True
    assert "273 de 273" in vigia_bloqueio.bloqueios()["comix.to"]
    assert "100%" in vigia_bloqueio.bloqueios()["comix.to"]


def test_taxa_sem_capitulo_na_linha_de_base_nao_registra():
    """comix saudável fica em ~4,7% sem capítulo; isso não pode acender o alerta."""
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 430, 20) is False
    assert vigia_bloqueio.bloqueios() == {}


def test_taxa_sem_capitulo_pega_quebra_parcial():
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 200, 120) is True


def test_taxa_sem_capitulo_ignora_dominio_nao_vigiado():
    """webtoons, manta etc. ficam em 100% sem capítulo desde sempre: seria ruído."""
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("webtoons.com", 28, 28) is False
    assert vigia_bloqueio.bloqueios() == {}


def test_taxa_sem_capitulo_exige_amostra_minima():
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 2, 2) is False
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 9, 9) is False
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 10, 10) is True


def test_taxa_sem_capitulo_dominio_limpo_nao_registra():
    assert vigia_bloqueio.avaliar_taxa_sem_capitulo("comix.to", 430, 0) is False


# --- cadeia de fallbacks do fetch_http ----------------------------------------


class _Resp:
    def __init__(self, status_code, text=""):
        self.status_code = status_code
        self.text = text

    @property
    def ok(self):
        return 200 <= self.status_code < 300


def test_fetch_http_cai_no_curl_cffi_quando_requests_e_curl_levam_403(monkeypatch):
    """O caso do manhwatop/kissmanga.in/ateliersolaris: abre no Chrome, 403 no Actions."""
    url = "https://manhwatop.com/manga/x/"
    monkeypatch.setattr(adapter_base, "http_get", lambda u: _Resp(403, "forbidden"))
    monkeypatch.setattr(
        adapter_base, "_fetch_via_curl", lambda u: RawContent("acesso_bloqueado", u, diagnostico="curl 403")
    )
    monkeypatch.setattr(adapter_base, "fetch_curl_cffi", lambda u: RawContent("ok", u, text="<html>ok</html>"))
    raw = adapter_base.fetch_http(url)
    assert raw.status == "ok"
    assert raw.text == "<html>ok</html>"


def test_fetch_http_curl_ok_nem_tenta_curl_cffi(monkeypatch):
    url = "https://valirscans.org/x"
    chamou = []
    monkeypatch.setattr(adapter_base, "http_get", lambda u: _Resp(403))
    monkeypatch.setattr(adapter_base, "_fetch_via_curl", lambda u: RawContent("ok", u, text="via curl"))
    monkeypatch.setattr(adapter_base, "fetch_curl_cffi", lambda u: chamou.append(u))
    assert adapter_base.fetch_http(url).text == "via curl"
    assert chamou == []


def test_fetch_http_tudo_bloqueado_registra_bloqueio_do_comix(monkeypatch):
    url = "https://comix.to/title/abc"
    monkeypatch.setattr(adapter_base, "http_get", lambda u: _Resp(403))
    monkeypatch.setattr(adapter_base, "_fetch_via_curl", lambda u: None)
    monkeypatch.setattr(
        adapter_base, "fetch_curl_cffi", lambda u: RawContent("acesso_bloqueado", u, diagnostico="curl_cffi 403")
    )
    raw = adapter_base.fetch_http(url)
    assert raw.status == "acesso_bloqueado"
    assert raw.diagnostico == "curl_cffi 403"
    assert vigia_bloqueio.bloqueios() == {"comix.to": "curl_cffi 403"}


def test_fetch_http_sem_curl_nem_curl_cffi_fica_bloqueado(monkeypatch):
    monkeypatch.setattr(adapter_base, "http_get", lambda u: _Resp(503, "just a moment"))
    monkeypatch.setattr(adapter_base, "_fetch_via_curl", lambda u: None)
    monkeypatch.setattr(adapter_base, "fetch_curl_cffi", lambda u: None)
    raw = adapter_base.fetch_http("https://x.site/")
    assert raw.status == "acesso_bloqueado"
    assert "503" in raw.diagnostico
