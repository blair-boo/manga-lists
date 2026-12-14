"""
Estágio "capítulos" do scraper: para cada fonte aprovada, busca o capítulo mais
recente disponível e recalcula `obras.ultimo_capitulo_lancado`.

Roteia cada fonte pelo adaptador designado ao seu domínio (sites_suportados),
resolvendo a estratégia de acesso (domínio > padrão do adaptador). Domínios sem
adaptador caem na heurística genérica de HTML.

Uso: python scraper/update_fontes.py
Requer SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente (ou scraper/.env local).
"""

import sys
import traceback
from datetime import datetime, timezone

import saude
import vigia_bloqueio
from adapter_base import fetch_http
from adapters import REGISTRY, STATUS_OK, carregar_designacoes, resolver_access_strategy
from common import (
    SITES_NEXTJS_CMS,
    buscar_todas,
    registrar_alerta_bloqueio,
    extrair_maior_capitulo,
    finalizar_run,
    get_supabase,
    host_de_url,
    iniciar_run,
    resolver_url,
)
from tipo_titulo import detectar_tipo


def obter_capitulo(
    url: str, designacoes: dict
) -> tuple[float | None, str | None, str | None, str | None, float | None]:
    """
    (último capítulo, tipo detectado 'manga'/'novel'/None, status de
    publicação já traduzido pro enum do app ou None, diagnóstico quando não
    achou capítulo) de uma fonte (URL já absoluta). Se o domínio tem
    adaptador designado, usa-o com a estratégia de acesso resolvida; senão cai
    na heurística genérica de HTML, via `fetch_http` (mesmo cliente
    Cloudflare-aware + fallback curl dos adaptadores) — a detecção de tipo
    (Bloco B1) roda nos dois casos, por URL/HTML, não depende do adaptador; já
    o status de publicação só vem de adaptadores que o relatam (hoje só o
    comix — a heurística genérica não tem de onde tirar isso).
    Retornos que não são capítulo (vazio/bloqueado/erro de acesso) não são
    exceção — apenas devolvem None (não contam como falha do batch; um
    domínio sem adaptador bloqueado não deve derrubar a run inteira pra
    "erro"), mas o diagnóstico vai pro log, pra "não achei capítulo" não ficar
    indistinguível de "site bloqueou o acesso" (ex.: challenge do Cloudflare).
    Note que status_publicacao pode vir preenchido mesmo quando o capítulo é
    None (ex.: obra reconhecida mas ainda sem capítulos publicados).

    O 5º valor é o último capítulo livre, só dos adaptadores que veem
    paywall (adapters_oficiais.py); None = todo capítulo lançado é livre.
    """
    desig = designacoes.get(host_de_url(url)) or {}
    adaptador_id = desig.get("adaptador")
    if adaptador_id:
        adapter = REGISTRY.por_id(adaptador_id)
        if adapter is not None:
            estrategia = resolver_access_strategy(desig.get("access_strategy"), adapter)
            resultado = adapter.parse(adapter.fetch(url, estrategia))
            capitulo = resultado.ultimo_capitulo if resultado.status == STATUS_OK else None
            diagnostico = None if resultado.status == STATUS_OK else f"{resultado.status}: {resultado.diagnostico}"
            livre = resultado.ultimo_capitulo_livre if capitulo is not None else None
            return capitulo, resultado.tipo_detectado, resultado.status_publicacao_detectado, diagnostico, livre

    raw = fetch_http(url)
    if raw.status != "ok" or not raw.text:
        return None, None, None, f"{raw.status}: {raw.diagnostico}", None
    return extrair_maior_capitulo(raw.text), detectar_tipo(url, raw.text), None, None, None


def _payload_tipo(fonte: dict, tipo_detectado: str | None) -> dict:
    """
    Campos de tipo a atualizar na fonte. Nunca sobrescreve uma decisão manual
    (fonte['tipo_manual']=True) — garantia crítica do Bloco B4: o scraper não
    pode "reroubar" uma fonte realocada manualmente pela usuária.
    """
    if fonte.get("tipo_manual") or tipo_detectado is None:
        return {}
    return {"tipo_detectado": tipo_detectado}


def _capitulo_guardado(fonte: dict) -> tuple[float, bool, float]:
    """(lançado, veio do scraper, livre) do que a fonte já tinha, pra quando a run não achou capítulo."""
    livre = fonte.get("ultimo_capitulo_livre_detectado")
    lancado = fonte["ultimo_capitulo_detectado"]
    return lancado, fonte["atualizado_por_scraper"], livre if livre is not None else lancado


def calcular_obra(capitulos: list[tuple[float, bool, float]]) -> dict:
    """
    Campos de `obras` a partir das fontes: o maior lançado, se ele veio do
    scraper, e o maior livre (de qualquer fonte: se outra fonte tem o
    capítulo de graça, ele é livre pra usuária). O livre nunca passa do lançado.
    """
    maior = max(c for c, _, _ in capitulos)
    via_scraper = any(c == maior and origem for c, origem, _ in capitulos)
    livre = min(max(lv for _, _, lv in capitulos), maior)
    return {"ultimo_capitulo_lancado": maior, "ultimo_capitulo_via_scraper": via_scraper, "ultimo_capitulo_livre": livre}


def processar_grupo(
    supabase,
    fontes: list[dict],
    designacoes: dict,
    base_por_site: dict,
    capitulos_por_obra: dict[str, list[tuple[float, bool, float]]],
    status_por_obra: dict[str, str],
) -> tuple[int, int, int]:
    """
    Verifica as fontes de um grupo (um domínio, ou o residual sem site) e
    acumula os capítulos encontrados em capitulos_por_obra — o recálculo de
    `ultimo_capitulo_lancado` roda uma vez só no final, sobre todos os grupos.
    Status de publicação relatado por algum adaptador (hoje só comix) acumula
    em status_por_obra do mesmo jeito, pro update em obras.status_publicacao
    no final — não depende de ter achado capítulo. Retorna
    (atualizadas, falhas, sem_capitulo).

    `sem_capitulo` conta só as fontes que responderam mas não entregaram
    número (o "aviso: não achei"), não as que estouraram exceção: é a métrica
    que `avaliar_taxa_sem_capitulo` usa pra detectar site que parou de
    funcionar em silêncio, e foi assim que o limiar dela foi calibrado.
    """
    falhas = 0
    atualizadas = 0
    sem_capitulo = 0

    for fonte in fontes:
        try:
            url = resolver_url(fonte["url"], base_por_site.get(fonte.get("site")))
            capitulo, tipo_detectado, status_publicacao, diagnostico, livre = obter_capitulo(url, designacoes)
            if status_publicacao:
                status_por_obra[fonte["obra_id"]] = status_publicacao
            agora = datetime.now(timezone.utc).isoformat()

            if capitulo is not None:
                supabase.table("fontes").update(
                    {
                        "ultimo_capitulo_detectado": capitulo,
                        # Sempre gravado (igual ao lançado quando não há
                        # paywall), pra um paywall que caiu não deixar valor velho.
                        "ultimo_capitulo_livre_detectado": livre if livre is not None else capitulo,
                        "atualizado_por_scraper": True,
                        "ultima_verificacao": agora,
                        **_payload_tipo(fonte, tipo_detectado),
                    }
                ).eq("id", fonte["id"]).execute()
                capitulos_por_obra.setdefault(fonte["obra_id"], []).append(
                    (capitulo, True, livre if livre is not None else capitulo)
                )
                atualizadas += 1
                extra = f" (livre até {livre})" if livre is not None else ""
                print(f"  ok: {url} -> cap. {capitulo}{extra}")
            else:
                supabase.table("fontes").update(
                    {"ultima_verificacao": agora, **_payload_tipo(fonte, tipo_detectado)}
                ).eq("id", fonte["id"]).execute()
                sem_capitulo += 1
                print(f"  aviso: não achei número de capítulo em {url} ({diagnostico})")
                if fonte["ultimo_capitulo_detectado"] is not None:
                    capitulos_por_obra.setdefault(fonte["obra_id"], []).append(_capitulo_guardado(fonte))

        except Exception as exc:  # noqa: BLE001 - uma fonte com erro não deve derrubar o resto do batch
            falhas += 1
            print(f"  falha ao verificar {fonte['url']}: {exc}", file=sys.stderr)
            # Registra a tentativa mesmo com erro, pra usuária ver no app quando foi a última vez
            # que o scraper tentou (e não conseguiu) verificar essa fonte.
            supabase.table("fontes").update(
                {"ultima_verificacao": datetime.now(timezone.utc).isoformat()}
            ).eq("id", fonte["id"]).execute()
            if fonte["ultimo_capitulo_detectado"] is not None:
                capitulos_por_obra.setdefault(fonte["obra_id"], []).append(_capitulo_guardado(fonte))

    return atualizadas, falhas, sem_capitulo


def _carregar_sem_scraper(supabase) -> set[str]:
    """Nomes dos domínios marcados sem scraper por decisão (migration 0029). Vazio se a coluna não existe."""
    try:
        linhas = buscar_todas(
            lambda: supabase.table("sites_suportados").select("nome").eq("sem_scraper", True).order("nome")
        )
    except Exception:  # noqa: BLE001
        return set()
    return {str(s["nome"]).lower() for s in linhas or []}


def executar(supabase) -> None:
    """
    Verifica as fontes aprovadas agrupadas por domínio, com uma run de
    scraper_runs por domínio (mesmo padrão de update_obras.py) — é o que dá o
    status real por site na tabela "Approved domains". Fontes sem `site`
    preenchido (link avulso fora de domínio suportado) formam um grupo residual
    com site_dominio nulo, preservando o comportamento antigo só pra elas.
    """
    # Paginado: são mais de 1000 fontes aprovadas, e um .select() cru pararia
    # em 1000 sem avisar, deixando o resto sem nunca ser verificado (ver
    # buscar_todas). Ordem estável por id pra as páginas se complementarem.
    fontes = buscar_todas(
        lambda: supabase.table("fontes").select("*").eq("status_aprovacao", "aprovado").order("id")
    )
    print(f"{len(fontes)} fontes aprovadas para verificar.")

    designacoes = carregar_designacoes(supabase)

    # Base por site, para resolver fontes salvas com URL relativa (ex.: '/series/x').
    sites = buscar_todas(lambda: supabase.table("sites_suportados").select("nome, url_base").order("nome"))
    base_por_site = {s["nome"]: s.get("url_base") for s in sites}
    for nome, cfg in SITES_NEXTJS_CMS.items():
        base_por_site.setdefault(nome, cfg["site"])
    sem_scraper = _carregar_sem_scraper(supabase)
    # Domínio fora do ar (migration 0030): não é visitado nem ganha run/saúde.
    fora_do_ar = saude.carregar_fora_do_ar(supabase)

    grupos: dict[str | None, list[dict]] = {}
    for fonte in fontes:
        if (fonte.get("site") or "").lower() in fora_do_ar:
            continue
        grupos.setdefault(fonte.get("site") or None, []).append(fonte)
    if fora_do_ar:
        print(f"Pulando {len(fora_do_ar)} domínio(s) fora do ar: {', '.join(sorted(fora_do_ar))}")

    # lista de (capitulo, veio_do_scraper, livre) por obra, pra saber depois se o maior
    # valor de cada obra foi atualizado pelo scraper ou é um valor manual antigo.
    # Acumula de TODOS os grupos; o recálculo roda uma vez só, no final.
    capitulos_por_obra: dict[str, list[tuple[float, bool]]] = {}
    # obra_id -> StatusPublicacao já traduzido, de qualquer fonte que o relate
    # (hoje só comix). Independente de capitulos_por_obra: uma obra pode ter
    # status sem ter capítulo achado nessa run (ou vice-versa).
    status_por_obra: dict[str, str] = {}
    total_falhas = 0

    for dominio, grupo in sorted(grupos.items(), key=lambda kv: (kv[0] is None, kv[0] or "")):
        rotulo = dominio or "(sem site)"
        print(f"\n{rotulo}: {len(grupo)} fonte(s).")
        run_id = iniciar_run(supabase, "capitulos", site_dominio=dominio)
        try:
            _, falhas, sem_capitulo = processar_grupo(
                supabase, grupo, designacoes, base_por_site, capitulos_por_obra, status_por_obra
            )
            total_falhas += falhas
            # Domínio vigiado (comix) que parou de entregar capítulo em massa entra no
            # alerta mesmo sem ter havido bloqueio explícito (ver
            # avaliar_taxa_sem_capitulo). Nos demais domínios é no-op.
            resumo = {"verificadas": len(grupo), "falhas": falhas, "sem_capitulo": sem_capitulo}
            status = "concluido" if falhas == 0 else "erro"
            mensagem = None if falhas == 0 else f"{falhas} fonte(s) falharam ao verificar"
            if dominio:
                vigia_bloqueio.avaliar_taxa_sem_capitulo(dominio, len(grupo), sem_capitulo)
                # Saúde do domínio: "concluido" sozinho não diz se veio
                # capítulo. Domínio com adaptador que parou de entregar vira
                # 'alerta', com o adaptador no texto pra saber qual quebrou.
                tem_adaptador = bool((designacoes.get(dominio.lower()) or {}).get("adaptador"))
                estado = saude.gravar_saude(
                    supabase, dominio, len(grupo), sem_capitulo, tem_adaptador, dominio.lower() in sem_scraper
                )
                resumo["saude"] = estado
                if falhas == 0 and saude.eh_alerta(estado):
                    status = "alerta"
                    adaptador = designacoes[dominio.lower()]["adaptador"]
                    mensagem = f"adapter '{adaptador}': {saude.detalhe_saude(len(grupo), sem_capitulo)}"
            finalizar_run(supabase, run_id, status, mensagem, resumo=resumo)
        except Exception as exc:  # noqa: BLE001 - um domínio com erro não derruba os seguintes
            total_falhas += 1
            finalizar_run(supabase, run_id, "erro", f"{exc}\n{traceback.format_exc()}"[:2000])
            print(f"  {rotulo}: erro — {exc}", file=sys.stderr)

    print(f"\nRecalculando ultimo_capitulo_lancado de {len(capitulos_por_obra)} obras…")
    for obra_id, capitulos in capitulos_por_obra.items():
        supabase.table("obras").update(calcular_obra(capitulos)).eq("id", obra_id).execute()

    if status_por_obra:
        print(f"Atualizando status_publicacao de {len(status_por_obra)} obra(s)…")
        for obra_id, status_publicacao in status_por_obra.items():
            # .eq("status_publicacao_manual", False) faz o update ser no-op quando a
            # usuária definiu o status manualmente — a decisão dela sempre vence,
            # mesma garantia de fontes.tipo_manual (Bloco B4).
            supabase.table("obras").update({"status_publicacao": status_publicacao}).eq("id", obra_id).eq(
                "status_publicacao_manual", False
            ).execute()

    registrar_alerta_bloqueio(supabase, "capitulos")

    print(f"Concluído. {total_falhas} falha(s) de {len(fontes)} fontes.")


def main():
    supabase = get_supabase()
    executar(supabase)


if __name__ == "__main__":
    main()
