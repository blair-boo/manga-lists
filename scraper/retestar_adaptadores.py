"""
Reteste semanal dos adaptadores: confere se cada adaptador designado ainda
funciona no seu domínio.

O estágio "designar" testa um adaptador uma vez só, quando o domínio entra.
Se o site trocar de tema depois, o adaptador continua gravado e o problema só
aparecia como capítulo parado. Aqui, para cada domínio aprovado com
adaptador, pega UMA fonte aprovada daquele host (de preferência uma que já
trouxe capítulo antes, ou seja, sabidamente boa), roda fetch + parse e grava
o resultado em `sites_suportados.reteste`. A run (tipo 'reteste') termina
'alerta' quando algum adaptador falha, com a lista "domínio (adaptador)" na
mensagem.

Sem fonte cadastrada no domínio, testa só se o adaptador ainda reconhece a
página inicial (`matches`).

Uso: python scraper/retestar_adaptadores.py
"""

import traceback
from datetime import datetime, timezone

from adapters import REGISTRY, STATUS_OK, STATUS_VAZIA, resolver_access_strategy
from common import buscar_todas, finalizar_run, get_supabase, host_de_url, iniciar_run, resolver_url


def escolher_fonte(fontes: list[dict], host: str) -> dict | None:
    """Uma fonte aprovada do host, preferindo as que já trouxeram capítulo."""
    do_host = [f for f in fontes if host_de_url(f.get("url") or "") == host]
    if not do_host:
        return None
    com_capitulo = [f for f in do_host if f.get("ultimo_capitulo_detectado") is not None]
    return (com_capitulo or do_host)[0]


def testar_site(site: dict, fonte: dict | None) -> dict:
    """Resultado serializável (jsonb) do teste de um domínio."""
    agora = datetime.now(timezone.utc).isoformat()
    adapter = REGISTRY.por_id(site["adaptador"])
    base = {"em": agora, "adaptador": site["adaptador"]}
    if adapter is None:
        return {**base, "ok": False, "status": "adaptador_inexistente", "diagnostico": "adapter id not in REGISTRY"}

    if fonte is None:
        url = site.get("url_base") or f"https://{site['nome']}"
        try:
            reconheceu = adapter.matches(url)
        except Exception as exc:  # noqa: BLE001
            return {**base, "ok": False, "status": "erro", "url": url, "diagnostico": str(exc)[:300]}
        return {
            **base,
            "ok": reconheceu,
            "status": "reconheceu" if reconheceu else "nao_reconheceu",
            "url": url,
            "diagnostico": None if reconheceu else "adapter no longer recognizes the home page",
        }

    url = resolver_url(fonte["url"], site.get("url_base"))
    estrategia = resolver_access_strategy(site.get("access_strategy"), adapter)
    try:
        resultado = adapter.parse(adapter.fetch(url, estrategia))
    except Exception as exc:  # noqa: BLE001
        return {**base, "ok": False, "status": "erro", "url": url, "diagnostico": str(exc)[:300]}
    # Estrutura válida sem capítulo pode ser normal (obra nova); não é quebra.
    ok = resultado.status in (STATUS_OK, STATUS_VAZIA)
    return {
        **base,
        "ok": ok,
        "status": resultado.status,
        "url": url,
        "capitulo": resultado.ultimo_capitulo,
        "diagnostico": None if resultado.status == STATUS_OK else (resultado.diagnostico or "")[:300],
    }


def executar(supabase) -> tuple[int, list[str]]:
    """Retorna (testados, falhas como 'dominio (adaptador)')."""
    sites = buscar_todas(
        lambda: supabase.table("sites_suportados")
        .select("id, nome, url_base, adaptador, access_strategy")
        .eq("ativo", True)
        .not_.is_("adaptador", "null")
        .order("nome")
    )
    fontes = buscar_todas(
        lambda: supabase.table("fontes")
        .select("url, ultimo_capitulo_detectado")
        .eq("status_aprovacao", "aprovado")
        .order("id")
    )
    print(f"{len(sites)} domínio(s) com adaptador para retestar.")

    falhas: list[str] = []
    for site in sites:
        host = host_de_url(site.get("url_base") or f"https://{site['nome']}")
        resultado = testar_site(site, escolher_fonte(fontes, host))
        supabase.table("sites_suportados").update({"reteste": resultado}).eq("id", site["id"]).execute()
        marca = "ok" if resultado["ok"] else "FALHOU"
        print(f"  {site['nome']} ({site['adaptador']}): {marca} {resultado.get('status')} {resultado.get('diagnostico') or ''}")
        if not resultado["ok"]:
            falhas.append(f"{site['nome']} ({site['adaptador']})")
    return len(sites), falhas


def main():
    supabase = get_supabase()
    run_id = iniciar_run(supabase, "reteste")
    try:
        testados, falhas = executar(supabase)
        if falhas:
            finalizar_run(
                supabase,
                run_id,
                "alerta",
                f"{len(falhas)} of {testados} adapters failed: " + ", ".join(falhas),
                resumo={"testados": testados, "falhas": len(falhas)},
            )
        else:
            finalizar_run(
                supabase, run_id, "concluido", f"{testados} adapters OK", resumo={"testados": testados, "falhas": 0}
            )
    except Exception as exc:
        finalizar_run(supabase, run_id, "erro", f"{exc}\n{traceback.format_exc()}"[:2000])
        raise


if __name__ == "__main__":
    main()
