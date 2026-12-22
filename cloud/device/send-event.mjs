import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const { MANAGEMED_SUPABASE_URL, MANAGEMED_PUBLISHABLE_KEY, MANAGEMED_DEVICE_TOKEN } = process.env;

async function sendDeviceEvent(event) {
  if (!MANAGEMED_SUPABASE_URL || !MANAGEMED_PUBLISHABLE_KEY || !/^[a-f0-9]{64}$/.test(MANAGEMED_DEVICE_TOKEN ?? '')) {
    throw new Error('Set the project URL, publishable key, and the corresponding device token.');
  }
  const endpoint = new URL('/rest/v1/rpc/ingest_cabinet_event_v1', MANAGEMED_SUPABASE_URL);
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

if (process.argv[2]) {
  try {
    const event = JSON.parse(await readFile(process.argv[2], 'utf8'));
    console.log(JSON.stringify(await sendDeviceEvent(event)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  // JSON lines let an ESP32 bridge or a YOLO worker submit one event at a time.
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    try { console.log(JSON.stringify(await sendDeviceEvent(JSON.parse(line)))); }
    catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
