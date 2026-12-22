import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

import { gateway } from './gateway-client.mjs';

if (process.argv[2]) {
  try {
    const event = JSON.parse(await readFile(process.argv[2], 'utf8'));
    console.log(JSON.stringify(await gateway('ingest_cabinet_event_v1',event)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  // JSON lines let an ESP32 bridge or a YOLO worker submit one event at a time.
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    try { console.log(JSON.stringify(await gateway('ingest_cabinet_event_v1',JSON.parse(line)))); }
    catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
