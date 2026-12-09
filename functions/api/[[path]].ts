/**
 * Cloudflare Pages Functions proxy opcional para enrutar `/api/*` hacia el Worker `odontosalud-api`
 * cuando el frontend se despliega en Pages bajo `citas.odontosaludlv.com`.
 * Soporta Service Binding (`env.API`) o variable `env.API_WORKER_URL`.
 */
interface PagesEnv {
  API?: { fetch: (req: Request) => Promise<Response> };
  API_WORKER_URL?: string;
}

export const onRequest = async (context: { request: Request; env: PagesEnv }): Promise<Response> => {
  const { request, env } = context;

  if (env.API && typeof env.API.fetch === 'function') {
    return env.API.fetch(request);
  }

  const workerOrigin = (env.API_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (!workerOrigin) {
    return new Response(
      JSON.stringify({
        success: false,
        error: 'Falta configurar Worker Route `/api/*` o Service Binding `API` en Cloudflare Pages.',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${workerOrigin}${incomingUrl.pathname}${incomingUrl.search}`;
  const proxiedReq = new Request(targetUrl, request);
  return fetch(proxiedReq);
};
