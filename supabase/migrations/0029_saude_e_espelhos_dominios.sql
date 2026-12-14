-- Rodar no SQL Editor do Supabase ANTES do deploy do código que usa estas
-- colunas (update_fontes.py, retestar_adaptadores.py, designar_adaptadores.py
-- e a lista "Approved domains"). Idempotente: pode rodar de novo sem efeito.
--
-- 1. Saúde por domínio: o estágio de capítulos grava aqui se o adaptador do
--    domínio está entregando capítulo (ok / degradado / parado), e o reteste
--    semanal grava o último teste do adaptador numa fonte real.
-- 2. Grupos de espelhos: domínios do mesmo site (comix.to/ws/li/st,
--    vymanga.com/net, webtoons.com/m.webtoons.com...) compartilham `grupo`, e
--    o estágio designar copia o adaptador de um membro pros outros.
-- 3. Host único: `host` é derivado de url_base (minúsculo, sem www.) e tem
--    índice único, pra nunca mais existir "bellerepository" e
--    "bellerepository.com" apontando pro mesmo site.
-- 4. Limpeza: apaga as 5 linhas duplicadas por nome curto e reaplica a
--    rejeição da 0024 (swarm.ws, inkster.pkjob.pk, google.com).

-- --- 1. Saúde -----------------------------------------------------------------

alter table sites_suportados
  add column if not exists saude text
    check (saude in ('ok', 'degradado', 'parado', 'sem_adaptador', 'sem_scraper'));
alter table sites_suportados add column if not exists saude_detalhe text;
alter table sites_suportados add column if not exists saude_em timestamptz;
alter table sites_suportados add column if not exists ultimo_sucesso_em timestamptz;
alter table sites_suportados add column if not exists reteste jsonb;

-- Plataforma oficial sem scraper por decisão: o domínio continua aprovado
-- (as fontes servem de link), mas não conta como falha na saúde.
alter table sites_suportados add column if not exists sem_scraper boolean not null default false;

update sites_suportados set sem_scraper = true
 where nome in ('webtoons.com', 'm.webtoons.com', 'tapas.io', 'm.tapas.io', 'manta.net', 'tappytoon.com', 'lezhinus.com');

-- scraper_runs aceita o reteste semanal dos adaptadores.
alter table scraper_runs drop constraint if exists scraper_runs_tipo_check;
alter table scraper_runs
  add constraint scraper_runs_tipo_check
  check (tipo in ('capitulos', 'obras', 'fontes', 'designar', 'novelupdates', 'reader', 'reteste'));

-- --- 2. Grupos de espelhos ------------------------------------------------------

alter table sites_suportados add column if not exists grupo text;

update sites_suportados set grupo = 'comix.to' where nome in ('comix.to', 'comix.ws', 'comix.li', 'comix.st');
update sites_suportados set grupo = 'vymanga.com' where nome in ('vymanga.com', 'vymanga.net');
update sites_suportados set grupo = 'webtoons.com' where nome in ('webtoons.com', 'm.webtoons.com');
update sites_suportados set grupo = 'tapas.io' where nome in ('tapas.io', 'm.tapas.io');
update sites_suportados set grupo = 'webnovel.com' where nome in ('webnovel.com', 'm.webnovel.com');

-- --- 3/4. Duplicatas e host único ----------------------------------------------

-- As fontes usam a linha com domínio completo (fontes.site = 'bellerepository.com'
-- etc.); as de nome curto não têm nenhuma fonte apontando pra elas.
delete from sites_suportados
 where nome in ('bellerepository', 'eternalune', 'hazelnade', 'readhive', 'sakuraze');

insert into dominios_bloqueados (dominio, motivo)
values
    ('swarm.ws', 'Rejected from domain approval queue'),
    ('inkster.pkjob.pk', 'Rejected from domain approval queue')
on conflict (dominio) do nothing;

delete from sites_suportados where ativo = false and nome in ('swarm.ws', 'inkster.pkjob.pk');
delete from sites_suportados where nome in ('google.com', 'www.google.com', 'google');

alter table sites_suportados
  add column if not exists host text
    generated always as (
      lower(regexp_replace(substring(url_base from '^[a-zA-Z]+://([^/:?#]+)'), '^www\.', ''))
    ) stored;

create unique index if not exists sites_suportados_host_key on sites_suportados (host);
