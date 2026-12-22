import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { gateway } from './gateway-client.mjs';

const deviceId=process.argv[2];
const scenario=process.argv[3]??'match';
if (!/^[0-9a-f-]{36}$/i.test(deviceId??'') || !['match','disagree','failure','ignore'].includes(scenario)) {
  console.error('Usage: node simulate-cabinet.mjs <virtual-device-uuid> [match|disagree|failure|ignore]');
  process.exitCode=1;
} else {
  let lastHeartbeat=0;
  console.log('Virtual cabinet running. Press Ctrl+C to stop.');
  while (true) {
    try {
      if (Date.now()-lastHeartbeat>15000) {
        await gateway('ingest_cabinet_event_v1',{
          device_id:deviceId,event_id:randomUUID(),source:'cabinet',event_type:'heartbeat',
          occurred_at:new Date().toISOString(),payload:{firmware:'virtual-1'}
        });
        lastHeartbeat=Date.now();
      }
      const command=await gateway('claim_cabinet_command_v1',{did:deviceId});
      if (command && scenario!=='ignore' && Date.now()<Date.parse(command.expires_at)) {
        const closed=command.desired_state==='closed';
        const feedback={did:deviceId,command_id:command.id,outcome:scenario==='failure'?'failed':'observed',
          lock_closed:closed,door_closed:scenario==='disagree'?!closed:closed};
        const finalState=await gateway('finish_cabinet_command_v1',feedback);
        console.log(JSON.stringify({id:command.id,compartment:command.compartment,state:finalState}));
      }
    } catch (error) { console.error(error.message); }
    await sleep(2000);
  }
}
