// Edge Function: inicia/para os workflows do scraper no GitHub Actions.
//
// O token do GitHub (GH_ACTIONS_TOKEN) fica só aqui no servidor, nunca é
// exposto ao navegador. Exige usuária logada: o verify_jwt do Supabase aceita
// também a chave anon pública, então a checagem de verdade é exigirUsuaria
// (ver _shared/autenticacao.ts).
//
// Body esperado: { "acao": "start" | "stop", "alvo": "capitulos" | "obras" | "fontes" | "designar" | "novelupdates",
//                  "opcoes"?: { [input do workflow]: string } }  (só no start; vira `inputs` do workflow_dispatch)

import { exigirUsuaria } from '../_shared/autenticacao.ts';

const GITHUB_OWNER = 'blair-boo';
const GITHUB_REPO = 'manga-lists';
const REF = 'main';

const WORKFLOW_FILES: Record<string, string> = {
  capitulos: 'scraper-capitulos.yml',
  obras: 'scraper-obras.yml',
  fontes: 'scraper-fontes.yml',
  designar: 'scraper-designar.yml',
  novelupdates: 'scraper-novelupdates.yml',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (!(await exigirUsuaria(req))) {
    return jsonResponse({ error: 'login necessário' }, 401);
  }

  let acao: string;
  let alvo: string;
  let opcoes: Record<string, string> = {};
  try {
    const corpo = await req.json();
    ({ acao, alvo } = corpo);
    // GitHub só aceita strings em `inputs`; ignora o resto em vez de falhar o dispatch.
    if (corpo.opcoes && typeof corpo.opcoes === 'object') {
      for (const [k, v] of Object.entries(corpo.opcoes)) {
        if (typeof v === 'string') opcoes[k] = v;
      }
    }
  } catch {
    return jsonResponse({ error: 'corpo da requisição inválido' }, 400);
  }

  if (acao !== 'start' && acao !== 'stop') {
    return jsonResponse({ error: 'ação inválida, use "start" ou "stop"' }, 400);
  }

  const workflowFile = WORKFLOW_FILES[alvo];
  if (!workflowFile) {
    return jsonResponse({ error: 'alvo inválido, use "capitulos", "obras", "fontes", "designar" ou "novelupdates"' }, 400);
  }

  const token = Deno.env.get('GH_ACTIONS_TOKEN');
  if (!token) {
    return jsonResponse({ error: 'GH_ACTIONS_TOKEN não configurado nos secrets da Edge Function' }, 500);
  }

  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  try {
    if (acao === 'start') {
      const resp = await fetch(
        `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${workflowFile}/dispatches`,
        {
          method: 'POST',
          headers: { ...ghHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.keys(opcoes).length ? { ref: REF, inputs: opcoes } : { ref: REF }),
        }
      );
      if (!resp.ok) {
        console.error('dispatch falhou', resp.status, await resp.text());
        return jsonResponse({ error: `GitHub respondeu ${resp.status}` }, 502);
      }
      return jsonResponse({ ok: true });
    }

    // acao === 'stop': cancela a execução em andamento, se houver
    const runsResp = await fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${workflowFile}/runs?per_page=1`,
      { headers: ghHeaders }
    );
    if (!runsResp.ok) {
      console.error('listar runs falhou', runsResp.status, await runsResp.text());
      return jsonResponse({ error: `GitHub respondeu ${runsResp.status}` }, 502);
    }
    const runsData = await runsResp.json();
    const ultimaRun = runsData.workflow_runs?.[0];
    // Cancela qualquer run que ainda não terminou (queued, pending, in_progress,
    // waiting, requested…). Antes só pegava in_progress/queued e deixava runs
    // presas em 'pending' sem como parar.
    if (!ultimaRun || ultimaRun.status === 'completed') {
      return jsonResponse({ ok: true, mensagem: 'Nenhuma execução em andamento pra cancelar' });
    }

    const cancelResp = await fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/runs/${ultimaRun.id}/cancel`,
      { method: 'POST', headers: ghHeaders }
    );
    if (!cancelResp.ok) {
      console.error('cancelar run falhou', cancelResp.status, await cancelResp.text());
      return jsonResponse({ error: `GitHub respondeu ${cancelResp.status}` }, 502);
    }
    return jsonResponse({ ok: true });
  } catch (err) {
    return jsonResponse({ error: String(err) }, 500);
  }
});
