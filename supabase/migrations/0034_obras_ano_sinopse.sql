-- Rodar manualmente no SQL Editor do Supabase, ANTES de publicar a versão do
-- app que envia estas colunas (sem elas o push de `obras` é recusado).
--
-- Dados trazidos do Novel Updates pelo favorito (tela /importar-novel) e usados
-- depois na página de dados do EPUB. Independentes por obra: a novel e a
-- adaptação em mangá têm ano e sinopse próprios, então não são espelhados.
alter table obras add column if not exists ano integer;
alter table obras add column if not exists sinopse text;
