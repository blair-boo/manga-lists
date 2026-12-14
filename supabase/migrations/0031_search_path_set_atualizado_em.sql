-- Fixa o search_path da função do trigger set_atualizado_em (aviso
-- "Function Search Path Mutable" do Security Advisor). Com search_path vazio a
-- função não resolve nomes por schemas que outra role possa controlar; now()
-- vem de pg_catalog, que é sempre consultado.
alter function public.set_atualizado_em() set search_path = '';
