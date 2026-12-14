-- Rodar manualmente no SQL Editor do Supabase, ANTES de usar a opção
-- "Only the sites comix lists for each work" do Find new sources.
--
-- Mapa "scan do comix -> domínio": a página de cada obra no comix lista as
-- scans que publicam a obra (só o nome, sem link). O estágio de fontes
-- (discover_fontes.py, modo comix) grava aqui cada nome novo e, quando o
-- domínio é conhecido, busca a obra só naquele site e cadastra o link direto.
-- Tabela de configuração do scraper: o app lê e grava direto no Supabase
-- (como sites_suportados), sem passar pelo Dexie.
create table if not exists grupos_scan (
    id uuid primary key default gen_random_uuid(),
    nome text not null unique,          -- nome exatamente como o comix mostra (ex.: 'Temple Scan')
    dominio text,                       -- ex.: 'templetoons.com'; NULL = ainda sem site
    dominio_automatico boolean not null default false, -- true = o scraper deduziu pelo nome; a usuária pode corrigir
    ignorar boolean not null default false, -- scan sem site próprio (ou que não interessa): o scraper pula
    obras integer not null default 0,   -- em quantas obras da biblioteca o comix listou a scan (última run)
    visto_em timestamptz,               -- última run que viu a scan no comix
    criado_em timestamptz not null default now()
);

alter table grupos_scan enable row level security;

drop policy if exists "authenticated_full_access_grupos_scan" on grupos_scan;
create policy "authenticated_full_access_grupos_scan" on grupos_scan
    for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
