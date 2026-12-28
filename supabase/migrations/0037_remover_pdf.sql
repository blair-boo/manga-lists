-- Rodar DEPOIS de publicar a versão do app que não envia mais `pdf` (PR 135):
-- com a coluna apagada, o push de `obras` de uma versão antiga é recusado.
--
-- A marca "PDF" saiu do app; o que existe de arquivo da obra está em `epubs`.
-- Apagar a coluna perde as marcas de vez.
alter table obras drop column if exists pdf;
