# Cabinet and YOLO gateway v1

The HTTPS endpoint is `POST https://<project-ref>.supabase.co/rest/v1/rpc/ingest_cabinet_event_v1`. It is served by Supabase, so the GitHub Pages frontend needs no listening port. Hardware initiates outbound connections on port 443.

## Provision a staging device

1. An authenticated Hospital Admin creates a department and registers a cabinet under it. Choose **Virtual** for simulated events.
2. Issue a **Cabinet** credential for ESP32 telemetry and a separate **Vision** credential for the YOLO worker. Store each credential on the corresponding device or worker. The service returns each token once, stores its digest, and expires it after 90 days. Rotation immediately replaces the old token. Revocation removes that source's access.
3. Send `apikey: <Supabase publishable key>`, `x-managemed-device-token: <cabinet or vision token>`, and `Content-Type: application/json`. Keep tokens out of public firmware builds, browser storage, source control, and logs.

## Event envelope

```json
{
  "device_id": "<registered device UUID>",
  "event_id": "<new UUID kept unchanged across retries>",
  "source": "cabinet",
  "event_type": "heartbeat",
  "occurred_at": "2026-12-18T04:30:00Z",
  "payload": { "firmware": "esp32-0.1.0" }
}
```

Use the actual event timestamp in UTC. Validate the TLS certificate. An accepted response includes `accepted`, `duplicate`, `event_id`, and `requires_review`. Retain the same event ID and original content when retrying an interrupted request. A reused ID with different normalized content returns HTTP 409. An older heartbeat remains in history while the latest heartbeat timestamp stays unchanged.

| Source | Event type | Payload |
| --- | --- | --- |
| `cabinet` | `heartbeat` | `firmware` string |
| `cabinet` | `door_state` | `compartment_id`, `lock_closed` boolean, `door_closed` boolean. The server derives open, closed, or sensor disagreement. |
| `vision` | `vision_result` | `capture_id` UUID, `model_version`, `detected_count` integer, `confidence` number from 0 to 1. Every result is stored as pending review. |

The gateway derives the hospital and department from the registered device. A cabinet credential cannot submit vision results. Attach only synthetic captures to the staging workflow. Use `node cloud/device/send-event.mjs event.json` with the required environment variables `MANAGEMED_SUPABASE_URL`, `MANAGEMED_PUBLISHABLE_KEY`, and `MANAGEMED_DEVICE_TOKEN`. The same command accepts one JSON object per input line when a path is omitted.

When your board is selected, its firmware can send the same envelope with an HTTPS client. When your YOLO worker is ready, have it map its inference output to a vision result and submit it using the vision credential. Capture upload, private object storage, capture-to-task authorization, and human review are future integrations. The event acknowledgement records telemetry only. It does not authorize compartment access, certify a dose, or adjust inventory.

Run `tests/cabinet-gateway.sql` in staging to check credential boundaries, retries, event ordering, and isolation. Test fixtures roll back.

## Website open and close

A Hospital Admin can queue a command for a registered **Virtual** cabinet after a heartbeat. The web workbench asks for a compartment, desired state, and reason, then requests confirmation. Managers can read the command history. The initial simulator uses a 60-second heartbeat freshness window and a 30-second command deadline.

Use the same environment variables as the telemetry sender and run:

```text
node cloud/device/simulate-cabinet.mjs <virtual-device-uuid> match
```

Use `disagree` to simulate mismatched sensors, `failure` for an explicit device failure, or `ignore` to let a claimed command expire. The simulator sends heartbeat events every 15 seconds and polls about every two seconds.

Controller calls use the same HTTPS host and cabinet token headers:

| RPC | JSON body | Return |
| --- | --- | --- |
| `claim_cabinet_command_v1` | `did` = device UUID | Command ID, compartment, desired state and deadline, or null |
| `finish_cabinet_command_v1` | `did`, `command_id`, `outcome` = `observed` or `failed`, `lock_closed`, `door_closed` | Confirmed, failed, or expired |

A claim is issued once. Never run a command after its deadline. A lost claim response leaves the command to expire. A controller retries only the same result receipt, using its original command ID. In simulation an open request is confirmed only when both synthetic sensors report open, and close only when both report closed. Receipt state and operator request are recorded. These endpoints currently accept virtual cabinets only.

For the physical integration, specify whether close means locking a manually closed door or moving a motorized door. Provide the board model, actuator or lock model, and sensor types. Use that information to validate the physical adapter and its local safety rules before enabling physical commands.

Run `tests/virtual-cabinet-commands.sql` for the virtual-control regression checks.
