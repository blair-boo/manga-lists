"""
Vigia de bloqueio dos domínios do comix.

Até dezembro de 2026 este módulo também roteava o comix por APIs pagas de
scraping (ScraperAPI, ScrapingBee, scrape.do). Desde agosto o comix responde
direto ao scraper e as APIs ficaram em stand-by; em 14/12/2026 a Mariana
decidiu cancelá-las e o roteamento saiu do código e dos workflows. Ficou só a
parte que avisa quando o acesso direto volta a ser barrado, pra o scraper não
parar de achar capítulo em silêncio (656 obras dependem do comix).

Dois sinais alimentam o aviso, porque um só não cobre tudo:

- `registrar_bloqueio()` pega o bloqueio explícito (403/desafio), chamado
  pelo `adapter_base` depois que curl e curl_cffi também falharam.
- `avaliar_taxa_sem_capitulo()` pega o caso silencioso: o site responde 200
  mas para de entregar capítulo (mudou o HTML, passou a exigir JS).

No fim da run, `common.registrar_alerta_bloqueio` grava os hosts e a aba
Updates mostra o aviso. A saída gratuita, se o Cloudflare voltar, é a
biblioteca curl_cffi (já usada como último fallback em `adapter_base`).
"""

# Só estes hosts contam. Bloqueio em qualquer outro domínio é um site atrás de
# desafio que o scraper nunca leu, e a saúde por domínio (saude.py) já cuida
# dele; avisar aqui seria ruído.
HOSTS_VIGIADOS = frozenset({"comix.to", "comix.ws", "comix.li", "comix.st"})

# host -> diagnóstico do bloqueio. Preenchido durante a run; lido no fim pra
# gravar o alerta.
_bloqueios: dict[str, str] = {}


def resetar_estado() -> None:
    """Zera os bloqueios anotados (testes; cada run de produção é processo novo)."""
    _bloqueios.clear()


def _host_de(url: str) -> str:
    from urllib.parse import urlparse

    return (urlparse(url).hostname or "").lower().removeprefix("www.")


def registrar_bloqueio(url: str, diagnostico: str | None = None) -> None:
    """Anota que um host vigiado levou bloqueio no acesso direto (guarda o 1º diagnóstico)."""
    host = _host_de(url)
    if host in HOSTS_VIGIADOS:
        _bloqueios.setdefault(host, diagnostico or "acesso bloqueado")


def bloqueios() -> dict[str, str]:
    """Hosts vigiados que foram barrados nesta run (host -> diagnóstico)."""
    return dict(_bloqueios)


# Fração de fontes sem capítulo, num domínio, a partir da qual a run entende
# que o site parou de responder de verdade, e não que algumas obras ainda não
# têm capítulo publicado.
#
# Calibrado no log real da run de 29/08: o comix saudável fica em ~4,7% sem
# capítulo (20 de 430 obras) e, bloqueado, foi a 100%. 50% é 10x a linha de
# base e ainda pega quebra PARCIAL (o Cloudflare costuma barrar de forma
# intermitente).
LIMIAR_SEM_CAPITULO = 0.5

# Piso de fontes avaliadas pra a fração significar alguma coisa: num domínio
# com 2 fontes, uma obra sem capítulo já daria 50%.
MINIMO_FONTES_AVALIADAS = 10


def avaliar_taxa_sem_capitulo(host: str, avaliadas: int, sem_capitulo: int) -> bool:
    """
    Registra o host vigiado quando a fração de fontes sem capítulo passa do
    limiar. Devolve True quando registrou.
    """
    host = (host or "").lower().removeprefix("www.")
    if host not in HOSTS_VIGIADOS:
        return False
    if avaliadas < MINIMO_FONTES_AVALIADAS or sem_capitulo <= 0:
        return False
    fracao = sem_capitulo / avaliadas
    if fracao < LIMIAR_SEM_CAPITULO:
        return False
    _bloqueios.setdefault(host, f"{sem_capitulo} de {avaliadas} fontes ({fracao:.0%}) sem capítulo")
    return True
