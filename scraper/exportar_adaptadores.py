"""
Gera src/data/adaptadores.json: a ficha de cada adaptador do REGISTRY (nome,
como reconhece o site, o que busca e do que depende fora do site). O app lê
esse arquivo pra mostrar, em "Approved domains", qual adaptador atende cada
domínio e o que ele faz.

Rodar depois de criar ou mudar um adaptador:
    python scraper/exportar_adaptadores.py
O teste test_exportar_adaptadores.py falha se o JSON commitado estiver
desatualizado.
"""

import json
import os
from pathlib import Path

DESTINO = Path(__file__).resolve().parent.parent / "src" / "data" / "adaptadores.json"


def gerar_json() -> str:
    # O catálogo do comix depende de env (COMIX_CATALOGO_ATIVO); a ficha mostra o
    # padrão de produção, desligado, independente do ambiente de quem roda.
    os.environ.pop("COMIX_CATALOGO_ATIVO", None)
    from adapters import REGISTRY

    fichas = [a.ficha() for a in REGISTRY.adapters]
    return json.dumps(fichas, ensure_ascii=False, indent=2) + "\n"


def main():
    DESTINO.write_text(gerar_json(), encoding="utf-8")
    print(f"Gravado {DESTINO}")


if __name__ == "__main__":
    main()
