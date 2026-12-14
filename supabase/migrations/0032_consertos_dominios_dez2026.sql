-- Consertos rápidos de domínios (passo 2A do plano de scrapers, 14/12/2026).
-- Só dados, sem mudança de schema. Idempotente: pode rodar de novo sem efeito.
-- Base: diagnóstico pelo Chrome de 14/12/2026 (fixtures em
-- scraper/tests/fixtures/reais/).

-- 1. nyxscans trocou o CMS Next.js pelo frontend Astro do magustoon (bundle
--    /_vcomics/). O cms-generico procura o array "chapters" que não existe
--    mais; o adaptador magustoon lê os links /series/<slug>/chapter-<N>.
update sites_suportados
   set adaptador = 'magustoon'
 where host = 'nyxscans.com'
   and adaptador is distinct from 'magustoon';

-- 2. Temple Scan: templetoons.com redireciona pra home de templecomic.com,
--    com as mesmas URLs de obra. templecomic.com vira o principal do grupo e
--    recebe o adaptador; as fontes mudam de domínio (o trigger de
--    atualizado_em leva a mudança pros aparelhos no próximo sync); o domínio
--    antigo vai pra lista Offline.
update sites_suportados
   set adaptador = 'templetoons',
       access_strategy = 'http',
       grupo = 'templecomic.com'
 where host = 'templecomic.com';

update fontes
   set url = regexp_replace(url, '^https?://(www\.)?templetoons\.com', 'https://templecomic.com'),
       site = 'templecomic.com'
 where site = 'templetoons.com'
    or url ~* '^https?://(www\.)?templetoons\.com';

update sites_suportados
   set grupo = 'templecomic.com',
       fora_do_ar_em = coalesce(fora_do_ar_em, now()),
       fora_do_ar_motivo = 'Moved to templecomic.com'
 where host = 'templetoons.com';

-- 3. Sites que saíram do ar (vão pra lista Offline; continuam ativo=true e o
--    scraper deixa de visitá-los). As obras com outra fonte não perdem nada.
update sites_suportados
   set fora_do_ar_em = coalesce(fora_do_ar_em, now()),
       fora_do_ar_motivo = 'Redirects to everythingmoe.com (site closed)'
 where host in ('vymanga.com', 'vymanga.net')
   and fora_do_ar_em is null;

update sites_suportados
   set fora_do_ar_em = coalesce(fora_do_ar_em, now()),
       fora_do_ar_motivo = 'Redirects to arenascans.org home (site closed)'
 where host = 'kun-manga.com'
   and fora_do_ar_em is null;
