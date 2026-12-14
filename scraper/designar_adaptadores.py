"""
Estágio "designar" do scraper: auto-detecção e auto-designação de adaptadores
para QUALQUER domínio de `sites_suportados` que ainda não tem adaptador
(`ativo=true` ou `false`, ver HANDOUT_ARQUITETURA_SCRAPERS e o handout
consolidado, Bloco C — aprovação de domínio).

Regra de promoção: quando `REGISTRY.detect(url)` reconhece o domínio com um
adaptador de verdade (já provado em outro site da mesma família — ex.: madara,
ts_theme, novelshub), isso é um sinal mais forte do que "a usuária colou um
link", e o domínio é promovido a aprovado (`ativo=true`) automaticamente,
mesmo que estivesse pendente. Isso NÃO reintroduz a regra revogada de "fonte
manual = domínio auto-aprovado" (handout consolidado C1): lá a aprovação
vinha de graça, sem verificação nenhuma; aqui só promove depois de confirmar
que um parser de verdade reconhece e extrai daquele domínio especificamente.

Quando nenhum adaptador reconhece, o domínio não muda de estado (continua
pendente ou aprovado-sem-adaptador, o que já era) — só grava o relatório de
diagnóstico, pra fila "Domains without adapter" mostrar de onde partir.

Para cada domínio com `adaptador IS NULL`:
  - se é espelho (mesmo `grupo`) de um domínio que já tem adaptador, herda
    o mesmo adaptador sem novo teste;
  - senão roda REGISTRY.detect() na página de uma obra já cadastrada no
    domínio (quando há) e depois na página inicial; se algum adaptador reconhece o site, grava o
    vínculo domínio->adaptador (adaptador + access_strategy do padrão que
    funcionou), limpa o diagnóstico, e marca `ativo=true`.
  - se nenhum adaptador reconhece, roda REGISTRY.diagnose(url) e grava o
    relatório em `diagnostico` (jsonb) para a fila "Domains without adapter"
    mostrar o ponto de partida. O domínio segue com adaptador NULL e o
    `ativo` como já estava.

Disparado manualmente pelo botão "Detect adapters" na aba Updates (via Edge
Function) e automaticamente quando um domínio novo (pendente ou aprovado) fica
sem adaptador — cadastro manual de fonte, ou aprovação explícita sem detecção.

Uso: python scraper/designar_adaptadores.py
"""

import traceback
from datetime import datetime, timezone

import saude
from adapters import REGISTRY, resolver_access_strategy
from common import buscar_todas, finalizar_run, get_supabase, host_de_url, iniciar_run


def _relatorio_diagnostico(url: str) -> dict:
    """Relatório serializável (jsonb) do modo diagnóstico para um domínio sem adaptador."""
    entradas = [
        {
            "adapter_id": e.adapter_id,
            "matched": e.matched,
            "parse_status": e.parse_status,
            "mensagem": e.mensagem,
        }
        for e in REGISTRY.diagnose(url)
    ]
    return {"gerado_em": datetime.now(timezone.utc).isoformat(), "entradas": entradas}


def urls_de_teste(site: dict, fontes: list[dict]) -> list[str]:
    """
    URLs onde testar os adaptadores: a página de uma obra já cadastrada no
    domínio primeiro (alguns sinais, como o `eplister` do ts_theme, só
    aparecem na página da obra, não na inicial), depois a página inicial.
    """
    url_base = site.get("url_base") or f"https://{site['nome']}"
    host = host_de_url(url_base)
    urls = []
    for f in fontes:
        url = f.get("url") or ""
        if host_de_url(url) == host:
            urls.append(url)
            break
    urls.append(url_base)
    return urls


def _detectar(urls: list[str]):
    for url in urls:
        adapter = REGISTRY.detect(url)
        if adapter is not None:
            return adapter, url
    return None, None


def _designar(supabase, site: dict, adaptador_id: str, estrategia: str, origem: str) -> None:
    update = {"adaptador": adaptador_id, "access_strategy": estrategia, "diagnostico": None}
    # Um adaptador de verdade reconheceu o domínio (ou um espelho dele): promove
    # a aprovado, mesmo que estivesse pendente (sinal mais forte que aprovação cega).
    if not site.get("ativo"):
        update["ativo"] = True
    supabase.table("sites_suportados").update(update).eq("id", site["id"]).execute()
    promovido = " [promovido a aprovado]" if not site.get("ativo") else ""
    print(f"  {site['nome']}: designado -> {adaptador_id} ({estrategia}, {origem}){promovido}")


def processar_site(supabase, site: dict, fontes: list[dict] | None = None) -> str:
    """Detecta e designa (ou diagnostica) um domínio. Retorna um rótulo do desfecho."""
    urls = urls_de_teste(site, fontes or [])
    adapter, url = _detectar(urls)
    if adapter is not None:
        estrategia = resolver_access_strategy(site.get("access_strategy"), adapter)
        _designar(supabase, site, adapter.id, estrategia, f"detectado em {url}")
        return "designado"

    diagnostico = _relatorio_diagnostico(urls[-1])
    supabase.table("sites_suportados").update({"diagnostico": diagnostico}).eq("id", site["id"]).execute()
    print(f"  {site['nome']}: nenhum adaptador reconheceu — diagnóstico gravado.")
    return "sem_adaptador"


def herdar_do_grupo(supabase, sem_adaptador: list[dict], todos: list[dict]) -> int:
    """
    Espelhos: domínio sem adaptador cujo `grupo` já tem um membro com
    adaptador herda o mesmo adaptador e estratégia (ex.: comix.li herda do
    comix.to). O espelho às vezes nem responde ao runner (bloqueio, domínio
    reserva), e é o mesmo site: testar de novo não acrescenta nada.
    """
    designado_por_grupo: dict[str, dict] = {}
    for s in todos:
        if s.get("grupo") and s.get("adaptador") and s["grupo"] not in designado_por_grupo:
            designado_por_grupo[s["grupo"]] = s
    herdados = 0
    for site in sem_adaptador:
        modelo = designado_por_grupo.get(site.get("grupo") or "")
        if modelo is None:
            continue
        _designar(supabase, site, modelo["adaptador"], modelo.get("access_strategy") or "http", f"espelho de {modelo['nome']}")
        site["adaptador"] = modelo["adaptador"]
        herdados += 1
    return herdados


def _carregar_sites(supabase) -> list[dict]:
    try:
        return buscar_todas(
            lambda: supabase.table("sites_suportados")
            .select("id, nome, url_base, ativo, adaptador, access_strategy, grupo, sem_scraper")
            .order("id")
        )
    except Exception:  # noqa: BLE001 - sem a migration 0029 não há `grupo`
        return buscar_todas(
            lambda: supabase.table("sites_suportados")
            .select("id, nome, url_base, ativo, adaptador, access_strategy")
            .order("id")
        )


def executar(supabase) -> tuple[int, int]:
    """Retorna (designados, sem_adaptador). Considera todos os domínios sem adaptador, aprovados ou não."""
    todos = _carregar_sites(supabase)
    # Plataforma marcada sem scraper por decisão (sem_scraper) não é testada.
    # Domínio fora do ar (migration 0030) também não: não tem o que testar.
    fora_do_ar = saude.carregar_fora_do_ar(supabase)
    sites = [
        s
        for s in todos
        if not s.get("adaptador") and not s.get("sem_scraper") and str(s.get("nome") or "").lower() not in fora_do_ar
    ]
    print(f"{len(sites)} domínio(s) sem adaptador para detectar.")
    fontes = buscar_todas(lambda: supabase.table("fontes").select("url").eq("status_aprovacao", "aprovado").order("id"))

    designados = herdar_do_grupo(supabase, sites, todos)
    sem_adaptador = 0
    for site in sites:
        if site.get("adaptador"):
            continue  # herdou do grupo
        try:
            if processar_site(supabase, site, fontes) == "designado":
                designados += 1
            else:
                sem_adaptador += 1
        except Exception as exc:  # noqa: BLE001 - um domínio com erro não derruba o resto
            sem_adaptador += 1
            print(f"  {site.get('nome')}: erro na detecção — {exc}")

    print(f"\nConcluído. {designados} designado(s), {sem_adaptador} sem adaptador.")
    return designados, sem_adaptador


def main():
    supabase = get_supabase()
    run_id = iniciar_run(supabase, "designar")
    try:
        designados, sem_adaptador = executar(supabase)
        finalizar_run(
            supabase,
            run_id,
            "concluido",
            f"{designados} designado(s), {sem_adaptador} sem adaptador",
        )
    except Exception as exc:
        finalizar_run(supabase, run_id, "erro", f"{exc}\n{traceback.format_exc()}"[:2000])
        raise


if __name__ == "__main__":
    main()
