export async function fetchApiJson<T>(
  url: string,
  init?: RequestInit,
  fallbackError = 'Erro ao comunicar com o servidor.'
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new Error('Sem conexão com o servidor. Verifique sua internet e tente novamente.');
  }

  const rawText = await response.text();
  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  if (!rawText || !rawText.trim()) {
    throw new Error(
      response.ok
        ? 'O servidor retornou uma resposta vazia inesperada.'
        : `Serviço de API indisponível (HTTP ${response.status}). Verifique se as funções de backend foram publicadas.`
    );
  }

  const trimmed = rawText.trimStart();
  if (contentType.includes('text/html') || trimmed.startsWith('<!') || trimmed.startsWith('<html')) {
    throw new Error(
      'A rota de API retornou HTML em vez de JSON. Verifique os redirecionamentos /api/* e as funções no Netlify.'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(
      `Resposta inválida do servidor (HTTP ${response.status}). Não foi possível interpretar os dados JSON.`
    );
  }

  if (!response.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `${fallbackError} (HTTP ${response.status})`;
    throw new Error(errMsg);
  }

  return parsed as T;
}
