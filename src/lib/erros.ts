/** Safari, Chrome e Firefox, nesta ordem, quando um pedaço do app não carrega (sem rede ou trocado por um deploy). */
const FALHA_DE_MODULO = /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module/i;

/** Extrai uma mensagem legível de qualquer formato de erro (Error, PostgrestError, FunctionsHttpError, objeto plano, string). */
export function mensagemDeErro(err: unknown): string {
  if (err instanceof Error) {
    if (FALHA_DE_MODULO.test(err.message)) {
      return 'Part of the app could not be loaded. Check your connection. If the app was just updated, reload the page and try again.';
    }
    return err.message;
  }
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    for (const chave of ['message', 'error_description', 'error', 'details', 'hint']) {
      const v = o[chave];
      if (typeof v === 'string' && v.trim()) return v;
    }
    try {
      return JSON.stringify(err);
    } catch {
      /* segue pro fallback */
    }
  }
  return String(err);
}

/** Mensagem de erro para ações que dependem da Edge Function scraper-control. */
export function mensagemErroAcao(err: unknown): string {
  const detalhe = mensagemDeErro(err);
  return `Could not reach the scraper control (${detalhe}). Check that the "scraper-control" Edge Function is deployed and that the GH_ACTIONS_TOKEN secret is set.`;
}

/** Mensagem de erro para a busca de obras no comix.to via Edge Function. */
export function mensagemErroComix(err: unknown): string {
  return `Could not fetch from comix.to (${mensagemDeErro(err)}). Check that the "comix-fetch" Edge Function is deployed.`;
}
