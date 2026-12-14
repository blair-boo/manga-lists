-- Rodar manualmente no SQL Editor do Supabase, ANTES de publicar o app que usa
-- a coluna: o app novo pede `fontes.atualizado_em` no pull e no envio, e sem a
-- coluna o sync inteiro falha.
--
-- 1. fontes ganha atualizado_em mantida por trigger, pra o app puxar só o que
--    mudou (antes baixava as ~1.800 fontes a cada ciclo). O scraper não muda:
--    ele atualiza a linha e o trigger carimba sozinho. Linhas existentes
--    recebem now() na criação da coluna.
alter table fontes add column if not exists atualizado_em timestamptz not null default now();
create index if not exists idx_fontes_atualizado_em on fontes(atualizado_em);

drop trigger if exists trg_fontes_atualizado_em on fontes;
create trigger trg_fontes_atualizado_em
before insert or update on fontes
for each row execute function set_atualizado_em();

-- 2. As tabelas que já tinham o trigger passam a carimbar também no INSERT.
--    Antes o insert guardava o atualizado_em gerado no aparelho; com o relógio
--    de um aparelho atrasado, a linha nova ficava com data menor que o
--    watermark do outro aparelho e o pull incremental nunca a trazia. Com o
--    carimbo sempre do servidor, o last-write-wins do app compara relógios do
--    mesmo lugar.
drop trigger if exists trg_obras_atualizado_em on obras;
create trigger trg_obras_atualizado_em
before insert or update on obras
for each row execute function set_atualizado_em();

drop trigger if exists trg_reader_obras_atualizado_em on reader_obras;
create trigger trg_reader_obras_atualizado_em
before insert or update on reader_obras
for each row execute function set_atualizado_em();

drop trigger if exists trg_reader_fontes_atualizado_em on reader_fontes;
create trigger trg_reader_fontes_atualizado_em
before insert or update on reader_fontes
for each row execute function set_atualizado_em();

drop trigger if exists trg_reader_capitulos_atualizado_em on reader_capitulos;
create trigger trg_reader_capitulos_atualizado_em
before insert or update on reader_capitulos
for each row execute function set_atualizado_em();
