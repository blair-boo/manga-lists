"""
Saúde por domínio: diz se o scraper de um domínio está entregando capítulo.

Antes disto, a run de capítulos de um domínio terminava "concluido" com 0
falhas mesmo quando nenhuma fonte trazia capítulo (o site mudou o HTML, ou
passou a bloquear) — "falha" só contava exceção. A saúde olha o resultado:
quantas fontes responderam sem número de capítulo.

Os valores espelham o check de `sites_suportados.saude` (migration 0029):
  ok             o adaptador trouxe capítulo em pelo menos metade das fontes
  degradado      trouxe em algumas, mas falhou em metade ou mais
  parado         não trouxe em nenhuma
  sem_adaptador  domínio sem adaptador (só a leitura genérica): não é falha
  sem_scraper    plataforma oficial marcada sem scraper por decisão
"""

from datetime import datetime, timezone

OK = "ok"
DEGRADADO = "degradado"
PARADO = "parado"
SEM_ADAPTADOR = "sem_adaptador"
SEM_SCRAPER = "sem_scraper"

# A partir desta fração de fontes sem capítulo o domínio deixa de ser "ok".
LIMIAR_DEGRADADO = 0.5


def avaliar_saude(avaliadas: int, sem_capitulo: int, tem_adaptador: bool, sem_scraper: bool = False) -> str:
    """Saúde de um domínio a partir do resultado de uma run de capítulos."""
    if sem_scraper:
        return SEM_SCRAPER
    if not tem_adaptador:
        return SEM_ADAPTADOR
    if avaliadas <= 0:
        return OK
    if sem_capitulo >= avaliadas:
        return PARADO
    if sem_capitulo / avaliadas >= LIMIAR_DEGRADADO:
        return DEGRADADO
    return OK


def detalhe_saude(avaliadas: int, sem_capitulo: int) -> str:
    """Texto curto mostrado no app (inglês, como o resto da interface)."""
    return f"{avaliadas - sem_capitulo} of {avaliadas} sources returned a chapter"


def eh_alerta(saude: str) -> bool:
    return saude in (DEGRADADO, PARADO)


def gravar_saude(supabase, nome_site: str, avaliadas: int, sem_capitulo: int, tem_adaptador: bool, sem_scraper: bool) -> str:
    """
    Grava a saúde no domínio (`sites_suportados.nome`). Best-effort: sem a
    migration 0029 as colunas não existem e a run segue sem isso.
    Devolve a saúde calculada.
    """
    saude = avaliar_saude(avaliadas, sem_capitulo, tem_adaptador, sem_scraper)
    agora = datetime.now(timezone.utc).isoformat()
    registro = {"saude": saude, "saude_detalhe": detalhe_saude(avaliadas, sem_capitulo), "saude_em": agora}
    if avaliadas - sem_capitulo > 0:
        registro["ultimo_sucesso_em"] = agora
    try:
        supabase.table("sites_suportados").update(registro).eq("nome", nome_site).execute()
    except Exception as exc:  # noqa: BLE001 - saúde é informativa, não derruba a run
        print(f"  (saúde não gravada para {nome_site}: {exc})")
    return saude
