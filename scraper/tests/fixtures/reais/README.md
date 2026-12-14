# Fixtures reais (diagnóstico de 14/12/2026)

Recortes de páginas REAIS, capturados pelo Chrome da Mariana durante o
diagnóstico dos sites (passo 1 do plano de scrapers). Diferente dos fixtures
sintéticos da pasta acima, aqui o conteúdo (hrefs, textos, classes, campos
JSON) veio do site, não foi inventado.

Por que recortes e não a página inteira: a extensão do Chrome não deixa
transferir páginas grandes nem textos com query string ou trechos que
parecem base64, então cada arquivo guarda só a parte que um adaptador lê.
O comentário no topo de cada arquivo diz a URL, o que foi mantido e o que
foi removido.

Nenhum teste usa estes arquivos ainda: eles são a base para corrigir e criar
adaptadores no passo 2.
