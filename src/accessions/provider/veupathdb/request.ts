import type { ProviderContext } from '../provider-model.js';

export async function request(
  url: string,
  context: ProviderContext,
  method = 'GET',
): Promise<Response> {
  context.signal.throwIfAborted();
  const key = context.secrets['api-key'];
  if (!key?.trim() || /[\r\n]/.test(key)) {
    throw new Error('Configure a VEuPathDB API key in Manage tooling.');
  }
  let response: Response;
  try {
    response = await (context.fetchImpl ?? fetch)(url, {
      method,
      signal: context.signal,
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: method === 'HEAD' ? '*/*' : 'application/json, application/octet-stream',
      },
    });
  } catch {
    context.signal.throwIfAborted();
    throw new Error(
      'VEuPathDB could not be reached or redirected the request. Check the connection and retry.',
    );
  }
  context.signal.throwIfAborted();
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    throw new Error('VEuPathDB rejected access. Check the configured API key and account access.');
  }
  return response;
}

export async function json(url: string, context: ProviderContext): Promise<unknown> {
  const response = await request(url, context);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`VEuPathDB metadata request failed (HTTP ${response.status}).`);
  }
  try {
    return await response.json();
  } catch {
    context.signal.throwIfAborted();
    throw new Error('VEuPathDB returned unreadable metadata.');
  }
}
