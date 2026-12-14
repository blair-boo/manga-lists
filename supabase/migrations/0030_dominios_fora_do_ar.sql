-- Domínios fora do ar (pedido de 14/12/2026).
--
-- Um domínio aprovado que, investigado, saiu do ar ou deixou de existir sai
-- da lista "Approved domains" e vai pra "Offline domains", onde a usuária
-- confere de tempos em tempos se ele voltou ou se exclui de vez. Continua
-- ativo=true (não volta pra fila de pendentes) e o scraper deixa de visitá-lo.
-- A exclusão definitiva acontece pelo app, que apaga também as fontes das
-- obras ligadas ao domínio (via repo.ts, pra sincronizar com os aparelhos).

alter table sites_suportados
    add column if not exists fora_do_ar_em timestamptz, -- NULL = no ar
    add column if not exists fora_do_ar_motivo text;
