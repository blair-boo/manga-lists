-- Plataformas oficiais com adaptador e último capítulo livre (passo 3 do
-- plano de scrapers, 14/12/2026). Idempotente: pode rodar de novo sem efeito.
--
-- Rodar ANTES do deploy do código: o update_fontes.py passa a gravar as
-- colunas novas, e o app passa a enviá-las no sync.

-- 1. Último capítulo livre ----------------------------------------------------
--
-- Em sites com capítulo pago (anubis, tapas, manta, tappytoon, luacomic) o
-- último lançado não é o último que dá pra ler de graça. A fonte guarda o
-- que o scraper viu; a obra guarda o maior livre entre as fontes aprovadas
-- (se outra fonte tem o capítulo de graça, ele conta como livre).
-- NULL = sem informação (fonte manual ou ainda não verificada).

alter table fontes add column if not exists ultimo_capitulo_livre_detectado numeric;
alter table obras add column if not exists ultimo_capitulo_livre numeric;

-- 2. Plataformas oficiais deixam de ser "sem scraper por decisão" --------------
--
-- A Mariana decidiu em 14/12/2026 ter adaptador para tapas, webtoons, manta e
-- tappytoon. Lezhin continua sem scraper (a página da obra exige login).

update sites_suportados set adaptador = 'tapas', access_strategy = 'http', sem_scraper = false
 where host in ('tapas.io', 'm.tapas.io');

update sites_suportados set adaptador = 'webtoons', access_strategy = 'http', sem_scraper = false
 where host in ('webtoons.com', 'm.webtoons.com');

update sites_suportados set adaptador = 'manta', access_strategy = 'http', sem_scraper = false
 where host = 'manta.net';

update sites_suportados set adaptador = 'tappytoon', access_strategy = 'http', sem_scraper = false
 where host = 'tappytoon.com';

update sites_suportados set adaptador = 'luacomic', access_strategy = 'http'
 where host = 'luacomic.org';

-- Anubis Scans saiu do Madara para um tema próprio.
update sites_suportados set adaptador = 'anubis', access_strategy = 'http'
 where host = 'anubisscans.com';

-- 3. URLs que mudaram -----------------------------------------------------------

-- Anubis: o slug da obra mudou (o antigo dá 404).
update fontes
   set url = 'https://anubisscans.com/novel/the-crown-i-will-take-from-you/'
 where url = 'https://anubisscans.com/novel/the-crown-ill-take-from-you/';

-- Manta: a única fonte sem ?seriesId= é um link de campanha; a página da
-- série é a versão completa (seriesId 4195), a que a campanha aponta primeiro.
update fontes
   set url = 'https://manta.net/en/series/the-bondservant-full-ver?seriesId=4195'
 where url = 'https://manta.net/en/campaign/the-bondservant?id=751';
