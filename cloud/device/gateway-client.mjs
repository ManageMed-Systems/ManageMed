const { MANAGEMED_SUPABASE_URL, MANAGEMED_PUBLISHABLE_KEY, MANAGEMED_DEVICE_TOKEN } = process.env;

export async function gateway(method,event) {
  if (!MANAGEMED_SUPABASE_URL || !MANAGEMED_PUBLISHABLE_KEY || !/^[a-f0-9]{64}$/.test(MANAGEMED_DEVICE_TOKEN ?? '')) {
    throw new Error('Set the project URL, publishable key, and the corresponding device token.');
  }
  if (!['ingest_cabinet_event_v1','claim_cabinet_command_v1','finish_cabinet_command_v1'].includes(method)) {
    throw new Error('Unsupported gateway method.');
  }
  const endpoint = new URL('/rest/v1/rpc/'+method, MANAGEMED_SUPABASE_URL);
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.supabase.co')) {
    throw new Error('The URL must be the HTTPS Supabase project URL.');
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: MANAGEMED_PUBLISHABLE_KEY,
      'x-managemed-device-token': MANAGEMED_DEVICE_TOKEN,
      'content-type': 'application/json'
    },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(10000),
    redirect: 'error'
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error('Gateway HTTP '+response.status+(detail?.message ? ': '+detail.message : ''));
  }
  return response.json();
}
