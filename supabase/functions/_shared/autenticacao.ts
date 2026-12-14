// Checagem de usuária logada, compartilhada pelas Edge Functions.
//
// Por que existe: o verify_jwt do Supabase só confere se o token é um JWT
// válido do projeto, e a chave anon (que vai no bundle público do PWA) também
// é um JWT válido, com role "anon". Sem esta checagem, qualquer pessoa que
// copiasse a chave do site conseguiria chamar as funções (disparar scrapers,
// usar o image-proxy como proxy aberto).
//
// Aqui o token do header Authorization é validado no próprio Auth
// (/auth/v1/user): só responde 200 para a sessão de uma usuária de verdade.

export async function exigirUsuaria(req: Request): Promise<boolean> {
  const autorizacao = req.headers.get('Authorization') ?? '';
  if (!autorizacao.toLowerCase().startsWith('bearer ')) return false;

  const url = Deno.env.get('SUPABASE_URL');
  const chaveAnon = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !chaveAnon) return false;

  try {
    const resp = await fetch(`${url}/auth/v1/user`, {
      headers: { Authorization: autorizacao, apikey: chaveAnon },
    });
    if (!resp.ok) return false;
    const usuaria = await resp.json();
    return typeof usuaria?.id === 'string' && usuaria.id.length > 0;
  } catch {
    return false;
  }
}
