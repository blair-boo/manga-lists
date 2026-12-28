-- Rodar manualmente no SQL Editor do Supabase, ANTES de publicar a versão do
-- app que envia estas colunas (sem elas o push de `obras` é recusado).
--
-- Marca "Kindle": a novel tem um EPUB no aparelho. Preenchida ao gerar o EPUB
-- (Settings > Novels) ou à mão na tela da obra. Por obra, não espelhada.
alter table obras add column if not exists kindle_em timestamptz;
alter table obras add column if not exists kindle_site text;
alter table obras add column if not exists kindle_primeiro_capitulo numeric;
alter table obras add column if not exists kindle_ultimo_capitulo numeric;
-- Caminho do EPUB no bucket privado `reader` (<obra_id>/out/<slug>.epub).
alter table obras add column if not exists epub_path text;
