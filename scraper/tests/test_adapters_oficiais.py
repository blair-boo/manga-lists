"""Adaptadores das plataformas oficiais e sites com capítulo pago (passo 3,
14/12/2026), contra os recortes REAIS em fixtures/reais/ e listas montadas
com o formato visto no Chrome. Nenhum teste toca a rede."""

import json
from pathlib import Path

import adapters_oficiais
from adapter_base import STATUS_INVALIDA, STATUS_OK, RawContent
from adapters import REGISTRY
from adapters_oficiais import (
    AnubisAdapter,
    Episodio,
    LuacomicAdapter,
    MantaAdapter,
    TapasAdapter,
    TappytoonAdapter,
    WebtoonsAdapter,
    numero_do_titulo,
    ultimo_livre,
)
from update_fontes import calcular_obra

REAIS = Path(__file__).parent / "fixtures" / "reais"


def _ler(nome: str) -> str:
    return (REAIS / nome).read_text(encoding="utf-8")


def _com_next_data(dados: dict) -> str:
    return f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(dados)}</script></html>'


# --- Regras comuns -----------------------------------------------------------


def test_numero_do_titulo():
    assert numero_do_titulo("S3 Episode 81 (The End)") == 81
    assert numero_do_titulo("Episode 79 (Series Finale)") == 79
    assert numero_do_titulo("3. Just Ten Full Months") == 3
    assert numero_do_titulo("Chapter 12.5") == 12.5
    assert numero_do_titulo("Prologue") is None
    assert numero_do_titulo("SE 17. The Happiest") is None


def test_ultimo_livre_para_no_primeiro_pago():
    eps = [Episodio(1, 0, True), Episodio(2, 1, True), Episodio(3, 2, False), Episodio(4, 3, True), Episodio(5, 4, False)]
    # O 4 é livre, mas fica depois de um pago: não dá pra chegar nele lendo em ordem.
    assert ultimo_livre(eps) == (True, 1)


def test_ultimo_livre_sem_pago_e_desconhecido():
    assert ultimo_livre([Episodio(1, 1, True), Episodio(2, 2, True)]) == (False, None)
    assert ultimo_livre([Episodio(9, 9, False), Episodio(10, 10, False)]) == (True, None)


def test_calcular_obra_pega_o_maior_livre_entre_as_fontes():
    # tapas: 120 lançados, livre até 50; comix: 100, sem paywall.
    obra = calcular_obra([(120, True, 50), (100, True, 100)])
    assert obra == {"ultimo_capitulo_lancado": 120, "ultimo_capitulo_via_scraper": True, "ultimo_capitulo_livre": 100}


def test_plataformas_reconhecidas_pelo_host():
    casos = {
        "https://m.tapas.io/series/the-frost-flower-knight/info": "tapas",
        "https://tapas.io/series/villainess-in-love/info": "tapas",
        "https://m.webtoons.com/en/romance/lemon-tree-forest/list?title_no=10055": "webtoons",
        "https://manta.net/en/series/x?seriesId=1": "manta",
        "https://www.tappytoon.com/en/book/scarlet-temptation": "tappytoon",
        "https://luacomic.org/series/whats-happening-in-lindel": "luacomic",
        "https://anubisscans.com/novel/the-crown-i-will-take-from-you/": "anubis",
    }
    for url, esperado in casos.items():
        achados = [a.id for a in REGISTRY.adapters if a.id in casos.values() and a.matches(url)]
        assert achados == [esperado], url


# --- Tapas -------------------------------------------------------------------


def test_tapas_real_ultimo_episodio():
    real = json.loads(_ler("tapas_episodes.json"))["data"]["episodes"]
    texto = json.dumps({"serie": "275598", "titulo": "Read After the Frozen Heart Melts | Tapas Web Comics", "novos": real, "antigos": []})
    pr = TapasAdapter().parse(RawContent("ok", "https://tapas.io/series/after-the-frozen-heart-melts/info", text=texto))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 79  # "Episode 79 (Series Finale)" é o scene 80
    assert pr.titulo_site == "After the Frozen Heart Melts"


def test_tapas_fetch_monta_lista_e_acha_o_livre(monkeypatch):
    """Formato visto em Villainess in Love: 0..3 livres, 4 pago, livres soltos depois."""

    def ep(scene, free):
        return {"scene": scene, "title": f"{scene - 1}. Titulo", "free": free}

    paginas = {
        "NEWEST&page=1": [ep(s, s == 93) for s in range(110, 90, -1)],
        "OLDEST&page=1": [ep(s, s <= 4 or s == 28) for s in range(1, 21)],
    }
    urls = []

    def baixar(url, estrategia):
        urls.append(url)
        if url.endswith("/info"):
            return RawContent("ok", url, text='<meta content="tapastic://series/185306/info"><title>Read X | Tapas</title>')
        chave = url.split("sort=")[1]
        return RawContent("ok", url, text=json.dumps({"data": {"episodes": paginas.get(chave, [])}}))

    monkeypatch.setattr(adapters_oficiais, "_baixar", baixar)
    adapter = TapasAdapter()
    raw = adapter.fetch("https://m.tapas.io/series/villainess-in-love/info", "http")
    pr = adapter.parse(raw)
    assert urls[0] == "https://tapas.io/series/villainess-in-love/info"
    assert pr.ultimo_capitulo == 109
    assert pr.ultimo_capitulo_livre == 3


def test_tapas_sem_id_na_pagina_e_invalida(monkeypatch):
    monkeypatch.setattr(adapters_oficiais, "_baixar", lambda u, e: RawContent("ok", u, text="<html></html>"))
    adapter = TapasAdapter()
    assert adapter.parse(adapter.fetch("https://tapas.io/series/x/info", "http")).status == STATUS_INVALIDA


# --- WEBTOON -----------------------------------------------------------------


def test_webtoons_real_ultimo_episodio():
    url = "https://www.webtoons.com/en/drama/behind-her-highnesss-smile/list?title_no=6752"
    pr = WebtoonsAdapter().parse(RawContent("ok", url, text=_ler("webtoons_list.html")))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 121
    assert pr.ultimo_capitulo_livre is None
    assert pr.link_capitulo.startswith("https://www.webtoons.com/en/drama/behind-her-highnesss-smile/s2-episode-121")
    assert pr.titulo_site == "Behind Her Highness’s Smile"


def test_webtoons_mobile_baixa_pelo_www(monkeypatch):
    urls = []
    monkeypatch.setattr(adapters_oficiais, "_baixar", lambda u, e: urls.append(u) or RawContent("ok", u, text=""))
    WebtoonsAdapter().fetch("https://m.webtoons.com/en/romance/lemon-tree-forest/list?title_no=10055", "http")
    assert urls == ["https://www.webtoons.com/en/romance/lemon-tree-forest/list?title_no=10055"]


# --- Manta -------------------------------------------------------------------


def _manta(episodios: list[dict]) -> str:
    return _com_next_data({"page": "/series/[seriesIdOrTitle]", "props": {"pageProps": {"initialSeries": {"episodes": episodios}}}})


def test_manta_real_ultimo_episodio():
    dados = json.loads(_ler("manta_series_next_data.json"))
    url = "https://manta.net/en/series/garden-of-may?seriesId=1"
    pr = MantaAdapter().parse(RawContent("ok", url, text=_com_next_data(dados)))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 21


def test_manta_titulo_e_livre():
    """Como Betrayal of Dignity: ord 1 = Prologue, 110 = livre, 20/40 = pago ou espera."""

    def ep(ord_, estado, titulo, quando="2025-01-01T00:00:00+00:00"):
        return {"ord": ord_, "openAt": quando, "data": {"title": titulo}, "lockData": {"state": estado}}

    eps = [ep(1, 110, "Prologue")] + [ep(n, 110 if n <= 8 else 20 if n <= 41 else 40, f"S1 Episode {n - 1}") for n in range(2, 83)]
    eps.append(ep(83, 40, "S3 Episode 82", quando="2999-01-01T00:00:00+00:00"))  # agendado: ainda não conta
    pr = MantaAdapter().parse(RawContent("ok", "https://manta.net/en/series/b?seriesId=2067", text=_manta(eps)))
    assert pr.ultimo_capitulo == 81
    assert pr.ultimo_capitulo_livre == 7


def test_manta_sem_series_id_e_404():
    html = _com_next_data({"page": "/404", "props": {"pageProps": {}}})
    pr = MantaAdapter().parse(RawContent("ok", "https://manta.net/en/series/garden-of-may", text=html))
    assert pr.status == STATUS_INVALIDA
    assert "seriesId" in pr.diagnostico


def test_manta_campanha_segue_o_link_da_serie(monkeypatch):
    urls = []

    def baixar(url, estrategia):
        urls.append(url)
        return RawContent("ok", url, text='<a href="/en/series/the-bondservant-full-ver?seriesId=4195">x</a>')

    monkeypatch.setattr(adapters_oficiais, "_baixar", baixar)
    MantaAdapter().fetch("https://manta.net/en/campaign/the-bondservant?id=751", "http")
    assert urls[-1] == "https://manta.net/en/series/the-bondservant-full-ver?seriesId=4195"


# --- Tappytoon ---------------------------------------------------------------


def _tappy(capitulos: list[dict], obra: dict) -> str:
    ents = {"comics": {"1": obra}, "chapters": {str(i): c for i, c in enumerate(capitulos)}}
    return _com_next_data({"props": {"initialState": {"entities": ents}}})


def test_tappytoon_real_um_capitulo():
    dados = json.loads(_ler("tappytoon_book_next_data.json"))
    url = "https://www.tappytoon.com/en/book/the-problematic-prince"
    pr = TappytoonAdapter().parse(RawContent("ok", url, text=_com_next_data(dados)))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 27


def test_tappytoon_lista_truncada_usa_a_contagem():
    """Marriage of Convenience: 141 capítulos, só os 40 primeiros na página, 5 livres."""
    caps = [{"order": o, "title": f"Episode {o + 1}", "isFree": o < 5, "isPublished": True} for o in range(40)]
    html = _tappy(caps, {"totalChaptersCount": 141, "freeChaptersCount": 5, "isCompleted": False, "title": "Marriage of Convenience"})
    pr = TappytoonAdapter().parse(RawContent("ok", "https://www.tappytoon.com/en/book/marriage-of-convenience", text=html))
    assert pr.ultimo_capitulo == 141
    assert pr.ultimo_capitulo_livre == 5
    assert pr.titulo_site == "Marriage of Convenience"
    assert pr.status_publicacao_detectado == "Ongoing"


def test_tappytoon_tudo_livre_comecando_no_zero():
    """The Spark in Your Eyes: 232 capítulos, todos livres, começa no Episode 0."""
    caps = [{"order": o, "title": f"Episode {o}", "isFree": True} for o in range(40)]
    html = _tappy(caps, {"totalChaptersCount": 232, "freeChaptersCount": 232, "isCompleted": True})
    pr = TappytoonAdapter().parse(RawContent("ok", "https://www.tappytoon.com/en/book/the-spark-in-your-eyes", text=html))
    assert pr.ultimo_capitulo == 231
    assert pr.ultimo_capitulo_livre is None
    assert pr.status_publicacao_detectado == "Completed"


# --- Lua Comic ---------------------------------------------------------------


def test_luacomic_real():
    url = "https://luacomic.org/series/the-baddest-villainess-is-back"
    pr = LuacomicAdapter().parse(RawContent("ok", url, text=_ler("luacomic_series.html")))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 35
    assert pr.ultimo_capitulo_livre is None
    assert pr.link_capitulo == "https://luacomic.org/series/the-baddest-villainess-is-back/chapter-35"
    assert pr.titulo_site == "The Baddest Villainess Is Back"


def _lua(precos: dict[int, int]) -> str:
    itens = ",".join(
        f'{{\\"chapter_name\\":\\"Chapter {n}\\",\\"chapter_slug\\":\\"chapter-{n}\\",\\"price\\":{p}}}'
        for n, p in precos.items()
    )
    return f'<script>self.__next_f.push([1,"\\"data\\":[{itens}]"])</script>'


def test_luacomic_capitulo_pago():
    pr = LuacomicAdapter().parse(RawContent("ok", "https://luacomic.org/series/x", text=_lua({87: 100, 86: 0, 85: 0})))
    assert (pr.ultimo_capitulo, pr.ultimo_capitulo_livre) == (87, 86)


def test_luacomic_pagina_toda_paga_deixa_livre_desconhecido():
    pr = LuacomicAdapter().parse(RawContent("ok", "https://luacomic.org/series/x", text=_lua({80: 100, 79: 100})))
    assert pr.ultimo_capitulo == 80
    assert pr.ultimo_capitulo_livre is None
    assert "desconhecido" in pr.diagnostico


# --- Anubis ------------------------------------------------------------------


def test_anubis_real_lancado_e_livre():
    url = "https://anubisscans.com/novel/the-crown-i-will-take-from-you/"
    pr = AnubisAdapter().parse(RawContent("ok", url, text=_ler("anubisscans_novel.html")))
    assert pr.status == STATUS_OK
    assert pr.ultimo_capitulo == 416
    assert pr.ultimo_capitulo_livre == 318
    assert pr.link_capitulo == "https://anubisscans.com/novel/the-crown-i-will-take-from-you/chapter-416/"
    assert pr.titulo_site == "The Crown I Will Take From You"
