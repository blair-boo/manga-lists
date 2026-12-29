-- NovelDex ganha adaptador próprio. O domínio estava designado como
-- 'novelshub', que lê um feed por obra que o site não tem.
-- Só dados e idempotente. Rodar DEPOIS do merge do adaptador.

update sites_suportados set adaptador = 'noveldex', access_strategy = 'http', diagnostico = null
 where host = 'noveldex.io';
