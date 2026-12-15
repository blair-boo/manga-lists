"""
Modo comix do estágio "fontes" (discover_fontes.py com FONTES_ORIGEM=comix).

A página de cada obra no comix lista as scans que publicam a obra, só pelo
nome (ex.: "Lehzin", "The Blank", "Temple Scan"), sem link pro site delas. Este
modo usa essa lista pra achar o link DIRETO da obra em cada scan, pra
biblioteca não depender do comix:

1. Lê a página comix de cada obra que tem fonte comix cadastrada e extrai os
   nomes das scans (`ComixAdapter.grupos_scan`).
2. Cada nome vira uma linha em `grupos_scan` (nome -> domínio). Nome novo
   ganha domínio deduzido quando bate com um site aprovado (ex.: "Nyx Scans"
   -> nyxscans.com); o resto fica sem domínio até a usuária preencher em
   Settings > Sources.
3. Para cada scan com domínio, se a obra ainda não tem fonte nesse domínio,
   busca a obra só nesse site (adaptador ou `?s=`, e busca web `site:` como
   reserva) e cadastra a fonte, aprovada ou pendente pelo score do título
   (mesmos limiares do Find new sources). O último capítulo dessas fontes sai
   do estágio de capítulos, como qualquer outra fonte.
"""

import re
import sys
import time
from datetime import datetime, timezone

from adapters import REGISTRY, resolver_access_strategy
from common import buscar_todas, carregar_config_match, carregar_dominios_bloqueados
from discover_fontes import (
    DELAY_ENTRE_REQUESTS,
    MODO_WEB_SOMENTE,
    TAMANHO_LOTE_INSERT,
    buscar_fallback_web,
    buscar_no_site,
    dominio_de_url,
    dominio_em,
)
from match_titulo import decidir_status
from tipo_titulo import familia_de_tipo

ID_ADAPTADOR_COMIX = "comix"

# Palavras que não identificam a scan (o "Scans" de "Nyx Scans", o "toons" de
# templetoons). Tiradas do fim do nome e do domínio antes de comparar.
_SUFIXOS_GENERICOS = (
    "scanlations", "scanlation", "scans", "scan", "translations", "translation", "tl",
    "comics", "comic", "toons", "toon", "manga", "manhwa", "novels", "novel", "team", "group",
)
_TLDS_SEGUNDO_NIVEL = {"co", "com", "net", "org"}


def nucleo_nome(texto: str) -> str:
    """'Nyx Scans' -> 'nyx'; 'nyxscans' -> 'nyx'; 'The Blank' -> 'theblank'. Vazio se só sobrar sufixo."""
    base = re.sub(r"[^a-z0-9]", "", (texto or "").lower())
    mudou = True
    while mudou and base:
        mudou = False
        for sufixo in _SUFIXOS_GENERICOS:
            if base.endswith(sufixo) and len(base) > len(sufixo):
                base = base[: -len(sufixo)]
                mudou = True
                break
    return base


def rotulo_dominio(dominio: str) -> str:
    """'templetoons.com' -> 'templetoons'; 'm.tapas.io' -> 'tapas'; 'site.co.uk' -> 'site'."""
    partes = [p for p in (dominio or "").lower().split(".") if p]
    if len(partes) >= 3 and partes[-2] in _TLDS_SEGUNDO_NIVEL and len(partes[-1]) == 2:
        partes = partes[:-1]
    return partes[-2] if len(partes) >= 2 else (partes[0] if partes else "")


def deduzir_dominio(nome_scan: str, dominios: set[str]) -> str | None:
    """
    Domínio aprovado cujo nome bate com o da scan, ou None. Só aceita quando
    exatamente um domínio bate, pra não ligar a scan ao site errado.
    """
    alvo = nucleo_nome(nome_scan)
    if len(alvo) < 3:
        return None
    candidatos = sorted(d for d in dominios if nucleo_nome(rotulo_dominio(d)) == alvo)
    return candidatos[0] if len(candidatos) == 1 else None


def ja_tem_fonte_no_dominio(fontes_obra: list[dict], dominio: str, nome_site: str) -> bool:
    """Qualquer fonte da obra (aprovada, pendente ou rejeitada) no site ou no domínio da scan."""
    for f in fontes_obra:
        if f.get("site") and f["site"] in (nome_site, dominio):
            return True
        host = dominio_de_url(f.get("url") or "")
        if host and dominio_em(host, {dominio}):
            return True
    return False


def _carregar_grupos(supabase) -> dict[str, dict]:
    linhas = buscar_todas(
        lambda: supabase.table("grupos_scan").select("id, nome, dominio, ignorar").order("nome")
    )
    return {g["nome"]: g for g in linhas}


def executar_via_comix(supabase, tipos: set[str] | None = None) -> dict:
    """
    Roda o modo comix. Retorna contadores pro resumo da run:
    {'fontes_novas', 'obras_lidas', 'falhas_comix', 'scans_novas', 'scans_sem_dominio'}.
    """
    config = carregar_config_match(supabase)
    limiares = config.get(
        "buscar_novas_fontes", {"limiar_auto_aprovacao": 0.95, "limiar_minimo_pendencia": 0.85}
    )
    bloqueados = carregar_dominios_bloqueados(supabase)

    obras = buscar_todas(
        lambda: supabase.table("obras").select("id, titulo, titulos_alternativos, tipo").order("id")
    )
    if tipos:
        obras = [o for o in obras if familia_de_tipo(o.get("tipo")) in tipos]
    fontes = buscar_todas(
        lambda: supabase.table("fontes").select("obra_id, site, url, status_aprovacao").order("id")
    )
    sites = buscar_todas(
        lambda: supabase.table("sites_suportados")
        .select("nome, url_base, ativo, adaptador, access_strategy")
        .order("nome")
    )

    sites_ativos_por_dominio: dict[str, dict] = {}
    for s_ in sites:
        d = dominio_de_url(s_.get("url_base") or "")
        if d and s_.get("ativo"):
            # Há nomes duplicados pro mesmo domínio ('eternalune' e 'eternalune.com'):
            # fica o que tem estratégia de acesso definida.
            atual = sites_ativos_por_dominio.get(d)
            if atual is None or (not atual.get("access_strategy") and s_.get("access_strategy")):
                sites_ativos_por_dominio[d] = s_
    sites_comix = {s_["nome"]: s_ for s_ in sites if s_.get("adaptador") == ID_ADAPTADOR_COMIX}

    adapter = REGISTRY.por_id(ID_ADAPTADOR_COMIX)
    if adapter is None:
        raise RuntimeError("adaptador comix não registrado")

    fontes_por_obra: dict[str, list[dict]] = {}
    for f in fontes:
        fontes_por_obra.setdefault(f["obra_id"], []).append(f)

    grupos = _carregar_grupos(supabase)
    contagem: dict[str, int] = {}
    novas_fontes: list[dict] = []
    total = {"fontes_novas": 0, "obras_lidas": 0, "falhas_comix": 0, "scans_novas": 0}
    agora = datetime.now(timezone.utc).isoformat()

    def descarregar(forcar: bool = False) -> None:
        if novas_fontes and (forcar or len(novas_fontes) >= TAMANHO_LOTE_INSERT):
            supabase.table("fontes").insert(novas_fontes).execute()
            total["fontes_novas"] += len(novas_fontes)
            novas_fontes.clear()

    def grupo_de(nome: str) -> dict:
        grupo = grupos.get(nome)
        if grupo is None:
            dominio = deduzir_dominio(nome, set(sites_ativos_por_dominio))
            registro = {
                "nome": nome,
                "dominio": dominio,
                "dominio_automatico": dominio is not None,
                "visto_em": agora,
            }
            resp = supabase.table("grupos_scan").upsert(registro, on_conflict="nome").execute()
            grupo = (resp.data or [registro])[0]
            grupos[nome] = grupo
            total["scans_novas"] += 1
            print(f"  scan nova: {nome} -> {dominio or '(sem domínio)'}")
        return grupo

    # try/finally: o timeout ou o Stop do GitHub Actions viram SystemExit (ver
    # discover_fontes._ao_receber_sigterm); sem isto, as fontes do último lote
    # (até 24) e as contagens de obras por scan se perderiam.
    try:
        for obra in obras:
            fontes_obra = fontes_por_obra.get(obra["id"], [])
            fonte_comix = next(
                (f for f in fontes_obra if f.get("site") in sites_comix and f.get("status_aprovacao") != "rejeitado"),
                None,
            )
            if fonte_comix is None:
                continue

            site_comix = sites_comix[fonte_comix["site"]]
            url_comix = fonte_comix["url"]
            if url_comix.startswith("/"):
                url_comix = (site_comix.get("url_base") or "").rstrip("/") + url_comix
            time.sleep(DELAY_ENTRE_REQUESTS)
            estrategia = resolver_access_strategy(site_comix.get("access_strategy"), adapter)
            nomes = adapter.grupos_scan(adapter.fetch(url_comix, estrategia))
            if nomes is None:
                total["falhas_comix"] += 1
                print(f"  {obra['titulo']}: não consegui ler a página do comix ({url_comix})", file=sys.stderr)
                continue
            total["obras_lidas"] += 1
            print(f"{obra['titulo']}: {', '.join(nomes) if nomes else '(nenhuma scan listada)'}")

            for nome in nomes:
                contagem[nome] = contagem.get(nome, 0) + 1
                grupo = grupo_de(nome)
                dominio = (grupo.get("dominio") or "").strip().lower()
                if grupo.get("ignorar") or not dominio or dominio_em(dominio, bloqueados):
                    continue
                site = sites_ativos_por_dominio.get(dominio)
                nome_site = site["nome"] if site else dominio
                if ja_tem_fonte_no_dominio(fontes_obra, dominio, nome_site):
                    continue

                time.sleep(DELAY_ENTRE_REQUESTS)
                resultado = buscar_no_site(site or {"url_base": f"https://{dominio}"}, obra)
                status = decidir_status(resultado[1], limiares) if resultado else None
                if status is None and not (site and site.get("adaptador")):
                    # Site sem adaptador: o `?s=` genérico pode não existir lá, então tenta a
                    # busca web só nesse domínio. Com adaptador a busca do site é confiável e
                    # a busca web só gastaria tempo (a run tem teto de 330 min).
                    time.sleep(DELAY_ENTRE_REQUESTS)
                    resultado = buscar_fallback_web(obra, bloqueados, MODO_WEB_SOMENTE, {dominio})
                    status = decidir_status(resultado[1], limiares) if resultado else None
                if status is None:
                    print(f"  {nome} ({dominio}): não achei a obra")
                    continue

                url, score, tipo_detectado = resultado
                nova = {
                    "obra_id": obra["id"],
                    "site": nome_site,
                    "url": url,
                    "ultimo_capitulo_detectado": None,
                    "confiavel": True,
                    "status_aprovacao": status,
                    "descoberta_automaticamente": True,
                    "ultima_verificacao": None,
                    "tipo_detectado": tipo_detectado,
                }
                novas_fontes.append(nova)
                fontes_obra.append(nova)
                print(f"  {nome} ({dominio}): {score:.2f} {status} -> {url}")
            descarregar()

    finally:
        descarregar(forcar=True)

        for nome, quantidade in contagem.items():
            supabase.table("grupos_scan").update({"obras": quantidade, "visto_em": agora}).eq("nome", nome).execute()

    total["scans_sem_dominio"] = sum(
        1 for nome in contagem if not grupos[nome].get("dominio") and not grupos[nome].get("ignorar")
    )
    print(
        f"\n{total['obras_lidas']} obra(s) lida(s) no comix, {total['falhas_comix']} falha(s); "
        f"{len(contagem)} scan(s), {total['scans_novas']} nova(s), {total['scans_sem_dominio']} sem domínio; "
        f"{total['fontes_novas']} fonte(s) nova(s)."
    )
    return total
