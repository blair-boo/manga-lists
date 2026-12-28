-- Rodar manualmente no SQL Editor do Supabase, ANTES de publicar a versão do
-- app que envia estas colunas (sem elas o push de `obras` é recusado).
--
-- Série da novel (campo Series do EPUB) e a lista de EPUBs guardados no bucket
-- privado `reader`: um por combinação de publisher e volume. Cada item tem
-- id, path, publisher, volume, primeiro, ultimo, gerado_em e tamanho (ver
-- EpubGuardado em src/types/index.ts). Por obra, não espelhadas.
-- `epub_path` (0035) fica só para as cópias guardadas antes desta lista.
alter table obras add column if not exists serie text;
alter table obras add column if not exists epubs jsonb;
