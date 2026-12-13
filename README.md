# ManageMed Systems Software Description

## 1\. Pages

### 1.1 Landing Page

The landing page is an introductory page of our product and software. It should cover the pain point we aim to solve, the ways we solve each one correspondingly, 3D renderings of our product (This coudl wait for now), and software feature introductions, as well as at the bottom of the page sponsors, supporters, and a support us + contact button. There should be **No References** to the Conrad Challenge anywhere on this page.

### 1.2 Different Accounts

#### Managers:

- **Dashboard & Oversight:** Displays 7-day on-time dispensing rates across shifts, active primary and backup caregiver assignments, and live cabinet/hub status (such as Hub-01 online state and simple cabinet fault alerts like broken locks).
- **Exception & Audit Queue:** Centralized queue for reviewing caregiver-submitted flags—prescription change reviews, low-stock alerts, and resident refusals—allowing head nurses to verify and close incidents.
- **Assigned Task Status Monitor:** Collapsible, dropdown-filterable table (`All`, `Pending`, `Completed`, `Overdue`, `Reassigned to Backup`) showing the live status of every assigned medication task.
- **Master Orders & Slot Mapping:** Admin-only control to add or edit prescriptions, configure overdue escalation thresholds, and map residents/medications to physical cabinet slots.
- **Inventory & Supply Forecasting:** Tracks current stock levels, daily usage, estimated days of supply remaining, and expiration dates.
- **Hardware Fleet & Emergency Overrides:** Monitors hub and cabinet status and provides logged emergency unlock controls.
- Refer to **Appendix 1 (**`NursePage.html`**)** and **Appendix 2 (**`ManagerPage.html`**)** for the full UI prototypes.

#### Nurses:

- **Dashboard & Round Overview:** Daily caregiver workbench displaying shift progress (Morning/Noon/Evening), urgent reminders/equipment alerts, and on-duty contacts (head nurse and backup caregiver).
- **Medication Task Queue:** Segmented into `Upcoming`, `Completed`, and `Overdue`, with search filtering, resident safety notes (allergies, administration instructions), and assigned cabinet slot tags.
- **Flagging & Exception Reporting:** One-click `Flag` workflow on any task (or via quick actions) with three structured options:
  - **Flag for Review:** Notifies the head nurse/manager when a prescription may have changed without being updated in the system.
  - **Flag for Low Stock:** Available before or after dispensing, with input fields for the cabinet/slot and medication name.
  - **Resident Refusal:** Includes input fields for room number and resident name, and automatically notifies the backup caregiver to follow up.
- Refer to **Appendix 1 (**`NursePage.html`**)** for the full UI prototype.

### 1.3 Resident & Prescription Management Page (Manager Sidebar)

- **Dedicated Sidebar Page:** Allows managers to add new residents (including room QR ID and RFID tag) and add or modify prescriptions for any existing resident.
- **Screenshot-to-JSON AI Import:** Because facility prescriptions are often handwritten or stored in Word/Excel documents, managers can upload a screenshot or photo of the prescription. The backend sends the image to an ultra-low-cost cloud AI model (e.g., **DeepSeek V4.1 Flash**—chosen over local inference because most care institutions lack dedicated GPU hardware) to extract the medication, dosage, and timing into structured **JSON**.
- **Human Verification Before Saving:** The AI-generated JSON is populated into an editable confirmation form so the user can verify every field before confirming it into the live database.
- **Nurse Assignment & Schedule Sync:** During confirmation, the manager can assign the prescription to a specific primary nurse (and backup caregiver), automatically adding the scheduled doses into that nurse's daily task queue.

## 2\. UI

The UI should generally mirror ManageBac to an approapriate extent. See appendices for reference, though these references are not definitive. There should be both English and Chinese language support in a settings page, as well as dark and light themes.

## 3\. Backend logics

### 3.1 Core Data Model

- `residents`**:** `id`, `name`, `room_number`, `rfid_tag_id`, `allergies`, `special_instructions`
- `cabinet_slots`**:** `id`, `hub_id`, `stack_id` (e.g., Stack A), `slot_number`, `hardware_status` (`ok` / `lock_fault` / `offline`)
- `medications`**:** `id`, `name`, `unit`, `stock_count`, `slot_id`, `earliest_expiry`
- `prescriptions`**:** `id`, `resident_id`, `medication_id`, `dose_qty`, `round` (`Morning`/`Noon`/`Evening`/`Bedtime`), `scheduled_time`, `escalation_minutes` (default 15), `is_active`
- `medication_tasks`**:** `id`, `prescription_id`, `date`, `status` (`pending` / `overdue` / `given` / `refused` / `reassigned`), `assigned_nurse_id`, `backup_nurse_id`, `completed_at`
- `flags`**:** `id`, `task_id` (nullable), `type` (`review` / `low_stock` / `refuse`), `cabinet_slot`, `drug_name`, `room_number`, `resident_name`, `note`, `reported_by`, `status` (`open` / `resolved`), `resolved_by`
- `audit_logs` **(immutable):** `id`, `timestamp`, `actor_id`, `action` (`dispense` / `bedside_delivery` / `resident_resistance` / `yolo_override` / `flag_submitted` / `emergency_unlock` / `order_edit`), `qr_room_id`, `photo_url`, `ai_expected_count`, `ai_detected_count`, `notes`

### 3.2 Role-Based Access Control (RBAC)

- **Caregiver (**`nurse`**):** Read-only access to prescriptions and physical slot mappings. Can confirm `given` tasks, submit `flags`, and trigger RFID-verified slot unlocks. Cannot edit prescriptions, delete logs, or trigger emergency unlocks.
- **Manager / Head Nurse (**`manager`**):** Full permission to create/edit `prescriptions` and `cabinet_slots`, resolve `flags`, view facility-wide compliance/inventory forecasts, and execute logged `emergency_unlock` overrides.

### 3.3 Task Scheduling & Overdue Escalation Worker

- **Daily Task Generation & Notifications:** A scheduled job runs at midnight (and whenever a manager adds/edits an order) to generate `medication_tasks` for all active `prescriptions`. When a scheduled dose time arrives, the backend pushes a notification to the assigned caregiver's web/mobile app.
- **Overdue & Backup Escalation (runs every 60 seconds):** Queries `pending` tasks past `scheduled_time`. Once past `scheduled_time`, status flips to `overdue`. If elapsed time exceeds `escalation_minutes` (e.g., 15 min), the backend sends an alert to the assigned **backup caregiver** and logs the escalation.

### 3.4 Flagging & Exception Routing

- `review` **(Prescription Mismatch):** Inserts an `open` flag into the Manager Audit Queue and pushes an immediate notification to the Head Nurse without blocking the rest of the round.
- `low_stock` **(Before or After Dispensing):** Accepts `cabinet_slot` and `drug_name` (auto-filled from a task or entered manually), flags the slot for restock on the Manager Console, and leaves the dispensing workflow uninterrupted.
- `refuse` **(Resident Refusal):** Accepts `room_number` and `resident_name`, marks the task as `reassigned`, and dispatches an automatic follow-up notification to the **backup caregiver** to re-attempt or check on the resident.

### 3.5 Hardware & AI Vision Pipeline

1. **RFID Scan → JSON Prescriptions & Unlock:** Hub ESP32 sends `POST /api/hardware/rfid-scan` (`hub_id`, `rfid_tag_id`, `timestamp`). The backend returns the resident's exact due prescriptions and target `{stack_id, slot_number}` list in JSON, and records the cabinets as `open` once unlocked.
2. **Door-State & Sensor Disagreement Ingestion:** The backend listens for immediate `closed` transitions, 1-minute `door_left_open` warnings, and `sensor_disagreement` error reports (passing the affected cabinet ID to the Manager Console).
3. **Cloud YOLO Verification & Permanent Audit Logging:** After the caregiver places the pillbox back on the platform, the Hub uploads the compressed JPEG to `POST /api/vision/verify`. The cloud backend runs YOLO and returns `{expected_count, detected_count}` in JSON. If they differ (e.g., 7 detected vs. 8 expected), the UI flags the mismatch for double-checking; if the caregiver overrides it as a YOLO error, the override and suspicion flag are **permanently logged** in `audit_logs`.
4. **Privacy-Preserving Bedside QR Delivery & Full Traceability:** Upon arriving at the resident's room, the caregiver places the pills on a bedside table displaying a room/resident-specific **QR code** and captures a delivery photo. The backend verifies the QR code matches the assigned resident and room—confirming accurate delivery **without capturing the resident's face** (protecting portrait rights / 肖像权). All verification photos, bedside delivery photos, caregiver-reported errors, and resident resistance/refusal events are **permanently written to** `audit_logs` for end-to-end accountability down to the exact operator.
5. **Emergency Unlock:** Triggered only by a `manager` account via `POST /api/hardware/emergency-unlock`, requiring a reason and writing an immutable entry to `audit_logs`.

### 3.6 Inventory & Supply Forecasting

- Every confirmed `given` event decrements `medications.stock_count` by `dose_qty`.
- **Days Remaining:** Calculated dynamically as `stock_count / SUM(active_prescriptions.daily_dose_qty)` so the Manager Console automatically flags **Critical (&lt; 3 days)** and **Reorder Soon (&lt; 7 days)** medications.

## 4\. Hardware-software integration

### 4.1 Communication Architecture (Wi-Fi + Cloud YOLO)

- **No Raspberry Pi Required:** All external communication runs over **Wi-Fi** from the Hub's main **ESP32** directly to the **cloud backend**, which hosts the API, database, and **YOLO pill-counting model** (avoiding the added cost of a Raspberry Pi when cloud inference or an existing facility computer can run YOLO).
- **Wired Camera Link:** The overhead **ESP32-CAM** connects via a **wired connection** to the Hub's main ESP32, which applies JPEG compression and uploads the image over Wi-Fi.
- **Wired Shelf Bus:** The Hub ESP32 communicates with each shelf stack's Arduino Nano over a wired **RS-485 (**`MAX485`**)** bus to actuate solenoid locks and read cabinet door sensors.

### 4.2 End-to-End Dispensing & Safeguard Flow

1. **App/Web Notification:** When a scheduled medication time arrives, the cloud backend sends a notification to the assigned caregiver.
2. **Platform Placement & RFID Query:** The caregiver retrieves the resident's dedicated pillbox and places it on the Hub's **verification platform** (RFID reader at the bottom, camera at the top). Once scanned, the ESP32 queries the cloud backend over Wi-Fi with the resident ID and current time, receiving the exact due prescriptions in **JSON**.
3. **Cabinet Unlock & Open Report:** The ESP32 unlocks the corresponding cabinet(s) and reports to the cloud backend that those cabinets are **open**.
4. **Two-Layer Door-Closure Safeguard:** Each cabinet monitors closure using two independent sensors:
   - **Layer 1 (Lock Sensor):** Built-in sensor on the electromagnetic lock detecting whether the latch is open or closed.
   - **Layer 2 (Door Button):** Separate top-mounted switch detecting whether the cabinet door is physically open or closed.
   - **Reporting Rules:**
     - *Both report closed:* Immediately upon detecting the `open → closed` state change, the ESP32 reports **closed** to the cloud backend.
     - *Both remain open:* After **1 minute**, the ESP32 sends a **door-left-open warning** to the cloud backend.
     - *Sensors disagree:* The ESP32 immediately sends a **sensor fault report** to the cloud backend, which alerts the **Manager Console** with the specific cabinet ID.
5. **Post-Dispense Photo & Cloud YOLO Check:** The caregiver places the pillbox back onto the verification platform. The wired ESP32-CAM captures a photo, the main ESP32 compresses and uploads it to the cloud backend, and YOLO returns a JSON count of `detected_pills` vs. `expected_pills`.
6. **Mismatch Double-Check & Permanent Log:** If the counts do not match (e.g., 7 detected vs. 8 expected), the system flags the discrepancy for the caregiver to double-check. The caregiver can either correct the pills or confirm/ignore the alert as a YOLO false negative, which is **permanently logged** to the audit file for manager review.
7. **Bedside QR Delivery Confirmation (Portrait-Rights Safe):** At the resident's room, the caregiver places the pillbox on a table marked with a resident/room-specific **QR code** and takes a quick photo of the pills with the QR code. The system confirms the QR code matches the target resident and permanently archives all dispensing photos, delivery photos, caregiver-reported errors, and any signs of resident resistance in the immutable audit log—ensuring full traceability without photographing residents' faces.

## 6\. Implementation Checklist (Codex Handoff)

### Landing Page

- [ ] Build public introductory landing page covering care-facility medication pain points and ManageMed's corresponding solutions
- [ ] Include section for 3D product renderings and software feature overview
- [ ] Add sponsors/supporters section and "Support Us" + contact button at the bottom
- [ ] Ensure **zero references** to the Conrad Challenge anywhere on the landing page

### Global UI, Navigation & Settings

- [ ] Mirror ManageBac-style layout: slim left icon sidebar with inline SVG icons (no emojis) and hover-activated flyout text labels, top header (search, quick-add `+`, notification bell, user avatar), and clean card grid
- [ ] Remove any hardcoded cross-account links between standalone Nurse and Manager entry pages
- [ ] Build a Settings page supporting **English / Chinese** language switching and **Light / Dark** theme switching

### Manager Account Features

- [ ] **Dashboard & Oversight:** Display 7-day on-time rates by shift, active primary/backup caregiver assignments, and live hub/cabinet status with plain, non-jargon fault messages (e.g., broken lock, system frozen)
- [ ] **Exception & Audit Queue:** Review and resolve caregiver-submitted flags (`review`, `low_stock`, `refuse`), inspect Hub/bedside photos, and review YOLO count overrides
- [ ] **Assigned Task Status Monitor:** Collapsible, dropdown-filterable table (`All`, `Pending`, `Completed`, `Overdue`, `Reassigned to Backup`) showing the live status of every assigned task
- [ ] **Resident & Prescription Management (Dedicated Sidebar Page):**
  - [ ] Add/edit residents with `room_number`, `rfid_tag_id`, `qr_room_id`, `allergies`, and `special_instructions`
  - [ ] Add/edit prescriptions manually OR upload a screenshot/photo (handwritten, Word, or Excel) to a cloud VLM (**DeepSeek V4.1 Flash**) to parse into structured JSON
  - [ ] Render parsed JSON in an editable verification form so staff can check and confirm before saving to the database
  - [ ] Allow assigning a primary nurse (and backup caregiver) during confirmation, syncing directly into that nurse's schedule
- [ ] **Master Orders & Slot Mapping:** Admin-only mapping of residents/medications to physical `stack_id` and `slot_number` plus overdue escalation thresholds
- [ ] **Inventory & Supply Forecast:** Track `stock_count`, daily usage, `days_remaining` (`Critical < 3d`, `Reorder Soon < 7d`), and earliest expiration date
- [ ] **Hardware Fleet & Overrides:** Monitor Hub/cabinet status and provide logged `emergency_unlock` controls

### Nurse Account Features

- [ ] **Dashboard & Round Overview:** Display shift progress (Morning/Noon/Evening), urgent reminders/equipment alerts, and on-duty contacts (head nurse and backup caregiver)
- [ ] **Medication Task Queue:** Segmented into `Upcoming`, `Completed`, and `Overdue`, with search filtering, safety/allergy tags, and cabinet slot badges (no premature unlock buttons on future tasks)
- [ ] **Structured** `Flag` **Workflow (per-task and quick-action):**
  - [ ] **Flag for Review:** Notify head nurse/manager when a prescription may have changed without being updated
  - [ ] **Flag for Low Stock:** Available before or after dispensing, with input fields for **cabinet/slot** and **medication name**
  - [ ] **Resident Refusal:** Include input fields for **room number** and **resident name**, log resistance/refusal, and automatically notify the backup caregiver

### Backend Logics, Database & Audit Trail

- [ ] Implement database tables: `residents`, `cabinet_slots`, `medications`, `prescriptions`, `medication_tasks`, `flags`, and immutable `audit_logs`
- [ ] Enforce Role-Based Access Control (RBAC): nurses cannot edit prescriptions, delete logs, or trigger emergency unlocks
- [ ] Implement midnight task-generation cron job and scheduled-time push notifications to assigned nurses
- [ ] Implement 60-second overdue worker that marks missed tasks `overdue` and escalates to the backup caregiver after `escalation_minutes`
- [ ] Implement dynamic stock decrement on `given` events and `days_remaining` calculation
- [ ] Make `audit_logs` append-only/immutable, permanently storing **all photos** (Hub + bedside), **all caregiver-reported errors/flags**, **resident resistance events**, **YOLO overrides**, and **emergency unlocks** for full traceability

### Hardware-Software Integration (ESP32 + Cloud YOLO + Bedside QR)

- [ ] Use Wi-Fi on the Hub ESP32 to communicate directly with the cloud backend (no Raspberry Pi required)
- [ ] Support wired ESP32-CAM → Hub ESP32 image transfer, compression, and Wi-Fi upload, plus wired RS-485 (`MAX485`) bus to shelf stack Arduino Nanos
- [ ] `POST /api/hardware/rfid-scan`: Accept resident RFID scan from Hub platform, return exact due prescriptions & target `{stack_id, slot_number}` in JSON, and record cabinets as `open`
- [ ] Two-layer door-closure safeguard (electromagnetic lock sensor + top door button):
  - [ ] Both closed (`open → closed`): report `closed` immediately to cloud backend
  - [ ] Both open &gt; 1 minute: send `door_left_open` warning to cloud backend
  - [ ] Sensors disagree: send `sensor_disagreement` fault alert to Manager Console identifying the exact cabinet
- [ ] `POST /api/vision/verify`: Run cloud YOLO pill counting on uploaded pillbox photo, return `{expected_count, detected_count}` JSON, flag mismatches for caregiver double-check, and permanently log any caregiver override
- [ ] Bedside QR delivery verification: Accept delivery photo of pills on bedside table with room/resident QR code (no resident face / portrait-rights safe), verify QR matches target resident, and permanently archive in `audit_logs`

## Appendix 1: NursePage.html

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ManageMed — 护理工作台</title>
  <style>
    :root {
      --bg: #f4f6f9;
      --surface: #ffffff;
      --border: #e5e8ed;
      --text: #1f2937;
      --muted: #6b7280;
      --blue: #1d6ce0;
      --blue-hover: #1558bd;
      --blue-soft: #eef4ff;
      --red: #dc2626;
      --red-soft: #fee2e2;
      --amber: #b45309;
      --amber-soft: #fef3c7;
      --green: #15803d;
      --green-soft: #dcfce7;
      --teal: #0f766e;
      --teal-soft: #ccfbf1;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      min-height: 100vh;
    }

    /* Left ManageBac-style Icon Sidebar */
    .sidebar {
      width: 56px;
      background: var(--surface);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 12px 0;
      gap: 8px;
      position: fixed;
      top: 0;
      bottom: 0;
      left: 0;
      z-index: 40;
    }
    .side-item {
      position: relative;
      display: flex;
      align-items: center;
    }
    .side-btn {
      width: 38px;
      height: 38px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: #4b5563;
      display: grid;
      place-items: center;
      cursor: pointer;
    }
    .side-btn svg { width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .side-btn:hover { background: #f3f4f6; color: #111827; }
    .side-btn.active { background: var(--blue-soft); color: var(--blue); }

    /* ManageBac-style hover flyout label */
    .side-tooltip {
      position: absolute;
      left: 50px;
      top: 50%;
      transform: translateY(-50%) translateX(-4px);
      background: #1f2937;
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 600;
      padding: 6px 11px;
      border-radius: 6px;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.14s ease, transform 0.14s ease;
      box-shadow: 0 4px 12px rgba(0,0,0,0.14);
      z-index: 50;
    }
    .side-tooltip::before {
      content: "";
      position: absolute;
      left: -4px;
      top: 50%;
      transform: translateY(-50%) rotate(45deg);
      width: 8px;
      height: 8px;
      background: #1f2937;
    }
    .side-item:hover .side-tooltip {
      opacity: 1;
      transform: translateY(-50%) translateX(0);
    }

    /* Main Shell */
    .shell {
      margin-left: 56px;
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    /* Top Header */
    .topbar {
      height: 56px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 0 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      position: sticky;
      top: 0;
      z-index: 20;
    }
    .org-title {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 15px;
      color: #111827;
    }
    .org-logo {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: #0f3d5e;
      color: #fff;
      display: grid;
      place-items: center;
      font-size: 13px;
      font-weight: 700;
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .search-box {
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 13px;
      width: 230px;
      background: #fff;
      color: var(--text);
    }
    .plus-btn {
      width: 32px;
      height: 32px;
      border-radius: 6px;
      border: none;
      background: var(--blue);
      color: #fff;
      font-size: 18px;
      cursor: pointer;
      display: grid;
      place-items: center;
    }
    .plus-btn:hover { background: var(--blue-hover); }
    .bell-wrap {
      position: relative;
      width: 32px;
      height: 32px;
      display: grid;
      place-items: center;
      cursor: pointer;
      color: #4b5563;
    }
    .bell-wrap svg { width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 1.8; }
    .bell-count {
      position: absolute;
      top: 0;
      right: -2px;
      background: var(--red);
      color: #fff;
      font-size: 10px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 999px;
    }
    .avatar {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: #334155;
      color: #fff;
      font-size: 12px;
      font-weight: 700;
      display: grid;
      place-items: center;
    }

    /* Main Content */
    .main {
      max-width: 1220px;
      width: 100%;
      margin: 0 auto;
      padding: 22px 24px 48px;
    }
    .greeting-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-bottom: 18px;
      gap: 12px;
      flex-wrap: wrap;
    }
    .date-sub { font-size: 13px; color: var(--muted); margin-bottom: 2px; }
    .greeting-row h1 { font-size: 24px; font-weight: 700; color: #111827; }

    .btn-outline {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-outline:hover { background: #f9fafb; }
    .btn-blue {
      background: var(--blue);
      border: 1px solid var(--blue);
      color: #fff;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-blue:hover { background: var(--blue-hover); }

    /* 4 Quick Action Cards */
    .quick-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 18px;
    }
    .quick-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 15px 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
      color: #1f2937;
    }
    .quick-card:hover { border-color: #cbd5e1; background: #fcfcfd; }
    .q-icon {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      display: grid;
      place-items: center;
    }
    .q-icon svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
    .q-plus {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1.5px solid #6b7280;
      display: grid;
      place-items: center;
      font-size: 12px;
      color: #4b5563;
    }

    /* 3-Column Middle Row */
    .mid-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 18px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px 18px;
    }
    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }
    .card-title { font-size: 16px; font-weight: 700; color: #111827; }
    .mini-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 0;
      border-top: 1px solid #f1f5f9;
      font-size: 13px;
      gap: 8px;
    }
    .mini-row:first-of-type { border-top: none; }
    .contact-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 0;
      border-top: 1px solid #f1f5f9;
    }
    .contact-item:first-of-type { border-top: none; }
    .c-avatar {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: #475569;
      color: #fff;
      font-size: 12px;
      font-weight: 700;
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }

    /* Bottom Tasks Panel */
    .tasks-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 18px 20px;
    }
    .tasks-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .seg-group {
      display: inline-flex;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }
    .seg-btn {
      background: #fff;
      border: none;
      border-right: 1px solid var(--border);
      padding: 6px 12px;
      font-size: 13px;
      font-weight: 600;
      color: #4b5563;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .seg-btn:last-child { border-right: none; }
    .seg-btn.active { background: var(--blue-soft); color: var(--blue); }
    .seg-badge {
      background: var(--red);
      color: #fff;
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 999px;
    }

    .day-label {
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
      margin: 12px 0 8px;
    }

    .task-item {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 14px 16px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
      background: #fff;
    }
    .task-left {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      min-width: 260px;
      flex: 1;
    }
    .task-icon {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      background: var(--blue-soft);
      color: var(--blue);
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    .task-icon svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .task-title {
      font-size: 14.5px;
      font-weight: 700;
      color: #111827;
      margin-bottom: 5px;
    }
    .task-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--muted);
    }
    .pill {
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 11.5px;
      font-weight: 600;
    }
    .p-blue { background: var(--blue-soft); color: var(--blue); }
    .p-teal { background: var(--teal-soft); color: var(--teal); }
    .p-amber { background: var(--amber-soft); color: var(--amber); }
    .p-red { background: var(--red-soft); color: var(--red); }
    .p-green { background: var(--green-soft); color: var(--green); }
    .p-gray { background: #f3f4f6; color: #4b5563; }

    .task-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .flag-btn {
      background: #fff;
      border: 1px solid #d1d5db;
      color: #374151;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .flag-btn:hover { background: #f9fafb; border-color: #9ca3af; }

    /* Modal */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(17, 24, 39, 0.45);
      display: none;
      place-items: center;
      padding: 20px;
      z-index: 50;
    }
    .modal-backdrop.open { display: grid; }
    .modal {
      background: #fff;
      border-radius: 10px;
      width: 100%;
      max-width: 460px;
      border: 1px solid var(--border);
      overflow: hidden;
    }
    .modal-head {
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-head h3 { font-size: 15.5px; font-weight: 700; }
    .modal-body { padding: 16px 18px; font-size: 13.5px; }
    .modal-foot {
      padding: 12px 18px;
      border-top: 1px solid var(--border);
      background: #f9fafb;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .flag-option {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 11px 13px;
      margin-bottom: 9px;
      cursor: pointer;
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    .flag-option:hover { background: #f9fafb; }
    .flag-option.selected { border-color: var(--blue); background: var(--blue-soft); }
    .flag-option strong { display: block; font-size: 13.5px; color: #111827; }
    .flag-option span { font-size: 12px; color: var(--muted); }
    .input {
      width: 100%;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
      margin-top: 6px;
    }

    .toast {
      position: fixed;
      bottom: 20px;
      right: 20px;
      background: #1f2937;
      color: #fff;
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 13px;
      display: none;
      z-index: 60;
    }
    .toast.show { display: block; }

    @media (max-width: 960px) {
      .quick-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .mid-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>

  <!-- Left Icon Rail with SVG Icons & Hover Flyout Labels -->
  <aside class="sidebar">
    <div class="side-item">
      <button class="side-btn active" onclick="document.getElementById('tasksPanel').scrollIntoView({behavior:'smooth'})">
        <svg viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>
      </button>
      <span class="side-tooltip">护理工作台</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="setFilter('upcoming')">
        <svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/></svg>
      </button>
      <span class="side-tooltip">用药任务清单</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="showToast('已打开住户档案视图')">
        <svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      </button>
      <span class="side-tooltip">住户档案</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="openFlagModal(null, 'low_stock')">
        <svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/></svg>
      </button>
      <span class="side-tooltip">低库存上报</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="openFlagModal(null, 'review')">
        <svg viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
      </button>
      <span class="side-tooltip">异常标记与上报</span>
    </div>
  </aside>

  <div class="shell">
    <!-- Top Header -->
    <header class="topbar">
      <div class="org-title">
        <div class="org-logo">康</div>
        <span>阳光颐养中心 · ManageMed 护理工作台</span>
      </div>
      <div class="top-actions">
        <input class="search-box" id="searchInput" type="text" placeholder="搜索住户、房间号或药品..." oninput="renderTasks()" />
        <button class="plus-btn" title="快速发起异常标记" onclick="openFlagModal(null, 'review')">+</button>
        <div class="bell-wrap" title="通知中心" onclick="showToast('您有 2 条未读异常提醒')">
          <svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span class="bell-count">2</span>
        </div>
        <div class="avatar" title="林护工 · 早班">林</div>
      </div>
    </header>

    <main class="main">
      <div class="greeting-row">
        <div>
          <div class="date-sub">2026年12月13日 星期日 · 3楼东区 / 西区</div>
          <h1>欢迎，林护工！</h1>
        </div>
        <button class="btn-outline" onclick="showToast('已同步最新排药计划')">同步最新医嘱</button>
      </div>

      <!-- 4 Quick Action Cards -->
      <section class="quick-grid">
        <div class="quick-card" onclick="setFilter('upcoming')">
          <div class="q-icon" style="background:#eef4ff;color:#1d6ce0;">
            <svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
          </div>
          <span>待发药清单</span>
          <span class="q-plus">+</span>
        </div>
        <div class="quick-card" onclick="openFlagModal(null, 'review')">
          <div class="q-icon" style="background:#fef3c7;color:#b45309;">
            <svg viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
          </div>
          <span>医嘱变更报核</span>
          <span class="q-plus">+</span>
        </div>
        <div class="quick-card" onclick="openFlagModal(null, 'low_stock')">
          <div class="q-icon" style="background:#ccfbf1;color:#0f766e;">
            <svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/></svg>
          </div>
          <span>药品低库存上报</span>
          <span class="q-plus">+</span>
        </div>
        <div class="quick-card" onclick="openFlagModal(null, 'refuse')">
          <div class="q-icon" style="background:#fee2e2;color:#dc2626;">
            <svg viewBox="0 0 24 24"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
          </div>
          <span>住户拒服转备用</span>
          <span class="q-plus">+</span>
        </div>
      </section>

      <!-- 3-Column Middle Widgets -->
      <section class="mid-grid">
        <div class="card">
          <div class="card-head">
            <span class="card-title">今日时段概览</span>
            <button class="btn-outline" style="padding:3px 9px;font-size:12px;" onclick="setFilter('upcoming')">查看</button>
          </div>
          <div class="mini-row">
            <span>早班（08:00）</span>
            <span class="pill p-green">已完成 2 / 3</span>
          </div>
          <div class="mini-row">
            <span>午班（12:00）</span>
            <span class="pill p-blue">待发药 2 项</span>
          </div>
          <div class="mini-row">
            <span>晚班（18:00）</span>
            <span class="pill p-gray">待发药 1 项</span>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title">提醒与设备异常</span>
          </div>
          <div class="mini-row">
            <span>302室 · 格口 A-#04</span>
            <span class="pill p-red">已逾期 15 分钟</span>
          </div>
          <div class="mini-row">
            <span>赖诺普利 10mg（B-#04）</span>
            <span class="pill p-amber">余量仅 8 粒</span>
          </div>
          <div class="mini-row">
            <span>B柜 02号</span>
            <span class="pill p-red">门锁损坏 / 无法弹开</span>
          </div>
          <div class="mini-row">
            <span>主控 Hub-01</span>
            <span class="pill p-green">运行正常</span>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title">当班联系人</span>
          </div>
          <div class="contact-item">
            <div class="c-avatar" style="background:#1e3a5f;">陈</div>
            <div>
              <div style="font-size:13.5px;font-weight:700;">陈护士长 <span style="font-weight:400;color:var(--muted);">· 主管审核</span></div>
              <div style="font-size:12px;color:var(--blue);">接收医嘱变更复核与库存补货</div>
            </div>
          </div>
          <div class="contact-item">
            <div class="c-avatar" style="background:#0f766e;">王</div>
            <div>
              <div style="font-size:13.5px;font-weight:700;">王护工 <span style="font-weight:400;color:var(--muted);">· 备用替班</span></div>
              <div style="font-size:12px;color:var(--blue);">住户拒服时自动接收二次提醒</div>
            </div>
          </div>
        </div>
      </section>

      <!-- Tasks Panel -->
      <section class="tasks-panel" id="tasksPanel">
        <div class="tasks-head">
          <h2 style="font-size:18px;font-weight:700;">今日用药任务</h2>
          <div class="seg-group" id="segGroup">
            <button class="seg-btn active" data-tab="upcoming" onclick="setFilter('upcoming', this)">待处理</button>
            <button class="seg-btn" data-tab="past" onclick="setFilter('past', this)">已处理</button>
            <button class="seg-btn" data-tab="overdue" onclick="setFilter('overdue', this)">
              已逾期 <span class="seg-badge" id="overdueBadge">1</span>
            </button>
          </div>
        </div>

        <div id="taskList"></div>
      </section>
    </main>
  </div>

  <!-- Flag Modal -->
  <div class="modal-backdrop" id="flagModal">
    <div class="modal">
      <div class="modal-head">
        <h3>标记异常 / 上报处理</h3>
        <button class="btn-outline" style="padding:3px 9px;" onclick="closeModal()">关闭</button>
      </div>
      <div class="modal-body">
        <p id="flagTargetText" style="margin-bottom:12px;font-weight:600;color:#111827;"></p>

        <div class="flag-option selected" data-type="review" onclick="selectFlagType('review', this)">
          <div>
            <strong>标记待复核（医嘱可能已变更）</strong>
            <span>系统药单与实际医嘱不一致时使用，立即推送给护士长/管理员核实。</span>
          </div>
        </div>

        <div class="flag-option" data-type="low_stock" onclick="selectFlagType('low_stock', this)">
          <div>
            <strong>标记低库存（发药前后均可上报）</strong>
            <span>发现药格余量不足时通知管理员安排补货，不影响当前发药记录。</span>
          </div>
        </div>

        <div class="flag-option" data-type="refuse" onclick="selectFlagType('refuse', this)">
          <div>
            <strong>住户拒服（通知备用护工接手）</strong>
            <span>记录拒服情况，系统将自动向备用护工（王护工）发送跟进通知。</span>
          </div>
        </div>

        <div id="lowStockFields" style="display:none;margin-top:10px;">
          <label style="display:block;font-size:12.5px;font-weight:600;">所在药柜 / 格口</label>
          <input class="input" id="lowStockCabinet" placeholder="例如：B柜 #04" />
          <label style="display:block;font-size:12.5px;font-weight:600;margin-top:8px;">药品名称</label>
          <input class="input" id="lowStockDrug" placeholder="例如：赖诺普利 10mg" />
        </div>

        <div id="refuseFields" style="display:none;margin-top:10px;">
          <label style="display:block;font-size:12.5px;font-weight:600;">房间号</label>
          <input class="input" id="refuseRoom" placeholder="例如：308室" />
          <label style="display:block;font-size:12.5px;font-weight:600;margin-top:8px;">住户姓名</label>
          <input class="input" id="refuseResident" placeholder="例如：陈伯伯" />
        </div>

        <label style="display:block;font-size:12.5px;font-weight:600;margin-top:8px;">补充说明（选填）</label>
        <input class="input" id="flagNote" placeholder="例如：家属反馈昨晚已停药 / 格口内仅剩3粒" />
      </div>
      <div class="modal-foot">
        <button class="btn-outline" onclick="closeModal()">取消</button>
        <button class="btn-blue" onclick="submitFlag()">提交标记</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    const tasks = [
      {
        id: 1, dayGroup: '早班 · 08:00', time: '08:00',
        resident: '302室 · 张伯伯 (Theodore)', drug: '二甲双胍缓释片 · 1片 (500mg)',
        slot: 'A柜 #04', safety: '随餐服用', allergy: false,
        status: 'overdue', flagText: ''
      },
      {
        id: 2, dayGroup: '午班 · 12:00', time: '12:00',
        resident: '310室 · 李奶奶 (Martha)', drug: '钙尔奇 D3 · 1片',
        slot: 'B柜 #09', safety: '需研碎温水送服', allergy: false,
        status: 'upcoming', flagText: ''
      },
      {
        id: 3, dayGroup: '午班 · 12:00', time: '12:00',
        resident: '301室 · 周爷爷 (Arthur)', drug: '阿托伐他汀 · 1片 (20mg)',
        slot: 'A柜 #02', safety: '青霉素过敏', allergy: true,
        status: 'upcoming', flagText: ''
      },
      {
        id: 4, dayGroup: '晚班 · 18:00', time: '18:00',
        resident: '308室 · 陈伯伯 (Jasper)', drug: '赖诺普利 · 1片 (10mg)',
        slot: 'B柜 #04', safety: '服药前测血压', allergy: false,
        status: 'upcoming', flagText: ''
      },
      {
        id: 5, dayGroup: '早班 · 08:00', time: '08:00',
        resident: '305室 · 王奶奶 (Eleanor)', drug: '氨氯地平 · 1片 (5mg)',
        slot: 'A柜 #07', safety: 'AI核对已通过 (1/1)', allergy: false,
        status: 'past', flagText: '已确认服药'
      }
    ];

    let currentTab = 'upcoming';
    let activeTaskId = null;
    let selectedFlagType = 'review';

    function setFilter(tab, btn) {
      currentTab = tab;
      document.querySelectorAll('#segGroup .seg-btn').forEach(b => b.classList.remove('active'));
      if (btn) {
        btn.classList.add('active');
      } else {
        const target = document.querySelector(`#segGroup .seg-btn[data-tab="${tab}"]`);
        if (target) target.classList.add('active');
      }
      renderTasks();
    }

    function renderTasks() {
      const q = document.getElementById('searchInput').value.trim().toLowerCase();
      const container = document.getElementById('taskList');

      const filtered = tasks.filter(t => {
        if (currentTab === 'upcoming' && t.status !== 'upcoming' && t.status !== 'overdue') return false;
        if (currentTab === 'past' && t.status !== 'past') return false;
        if (currentTab === 'overdue' && t.status !== 'overdue') return false;
        if (q && !(t.resident + ' ' + t.drug + ' ' + t.slot).toLowerCase().includes(q)) return false;
        return true;
      });

      document.getElementById('overdueBadge').textContent = tasks.filter(t => t.status === 'overdue').length;

      if (!filtered.length) {
        container.innerHTML = `<div style="text-align:center;padding:32px;color:var(--muted);font-size:13.5px;">当前分类下暂无用药任务</div>`;
        return;
      }

      const groups = {};
      filtered.forEach(t => {
        if (!groups[t.dayGroup]) groups[t.dayGroup] = [];
        groups[t.dayGroup].push(t);
      });

      container.innerHTML = Object.entries(groups).map(([group, items]) => `
        <div class="day-label">${group}</div>
        ${items.map(t => `
          <div class="task-item">
            <div class="task-left">
              <div class="task-icon">
                <svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
              </div>
              <div>
                <div class="task-title">${t.resident} — ${t.drug}</div>
                <div class="task-meta">
                  <span>计划 ${t.time}</span>
                  <span class="pill p-blue">${t.slot}</span>
                  <span class="pill ${t.allergy ? 'p-red' : 'p-gray'}">${t.safety}</span>
                  ${t.status === 'overdue' ? '<span class="pill p-red">已逾期</span>' : ''}
                  ${t.flagText ? `<span class="pill p-amber">${t.flagText}</span>` : ''}
                </div>
              </div>
            </div>
            <div class="task-actions">
              <button class="flag-btn" onclick="openFlagModal(${t.id}, 'review')">标记异常</button>
              ${t.status !== 'past'
                ? `<button class="btn-blue" onclick="markDispensed(${t.id})">确认已发药</button>`
                : `<span class="pill p-green">已完成</span>`}
            </div>
          </div>
        `).join('')}
      `).join('');
    }

    function markDispensed(id) {
      const t = tasks.find(x => x.id === id);
      if (t) {
        t.status = 'past';
        t.flagText = '已完成发药（林护工）';
      }
      renderTasks();
      showToast(`已登记完成：${t.resident}`);
    }

    function openFlagModal(id, defaultType) {
      activeTaskId = id;
      const t = id ? tasks.find(x => x.id === id) : null;
      document.getElementById('flagTargetText').textContent = t
        ? `${t.resident} · ${t.drug}（${t.slot}）`
        : '快速上报（将直接提交给陈护士长）';

      document.getElementById('lowStockCabinet').value = t ? t.slot : '';
      document.getElementById('lowStockDrug').value = t ? t.drug : '';
      const parts = t ? t.resident.split(' · ') : [];
      document.getElementById('refuseRoom').value = parts[0] || '';
      document.getElementById('refuseResident').value = parts[1] || '';

      const opt = document.querySelector(`.flag-option[data-type="${defaultType}"]`);
      if (opt) selectFlagType(defaultType, opt);
      document.getElementById('flagNote').value = '';
      document.getElementById('flagModal').classList.add('open');
    }

    function selectFlagType(type, el) {
      selectedFlagType = type;
      document.querySelectorAll('.flag-option').forEach(o => o.classList.remove('selected'));
      el.classList.add('selected');
      document.getElementById('lowStockFields').style.display = type === 'low_stock' ? 'block' : 'none';
      document.getElementById('refuseFields').style.display = type === 'refuse' ? 'block' : 'none';
    }

    function submitFlag() {
      const t = activeTaskId ? tasks.find(x => x.id === activeTaskId) : null;

      if (selectedFlagType === 'review') {
        if (t) t.flagText = '已提交护士长复核';
        showToast('已标记「待复核」，通知已发送给陈护士长');
      } else if (selectedFlagType === 'low_stock') {
        const cab = document.getElementById('lowStockCabinet').value.trim() || '未指定格口';
        const drug = document.getElementById('lowStockDrug').value.trim() || '未指定药品';
        if (t) t.flagText = t.flagText ? `${t.flagText} · 已报低库存` : '已上报低库存';
        showToast(`已标记「低库存」：${cab} · ${drug}`);
      } else if (selectedFlagType === 'refuse') {
        const room = document.getElementById('refuseRoom').value.trim() || '未指定房间';
        const res = document.getElementById('refuseResident').value.trim() || '住户';
        if (t) {
          t.status = 'past';
          t.flagText = '住户拒服 · 已转备用护工(王护工)';
        }
        showToast(`已记录「住户拒服」(${room} ${res})，已通知备用护工王护工`);
      }

      closeModal();
      renderTasks();
    }

    function closeModal() {
      document.getElementById('flagModal').classList.remove('open');
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      setTimeout(() => el.classList.remove('show'), 2800);
    }

    renderTasks();
  </script>
</body>
</html>
```

## Appendix 2: ManagerPage.html

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ManageMed — 护士长与管理控制台</title>
  <style>
    :root {
      --bg: #f4f6f9;
      --surface: #ffffff;
      --border: #e5e8ed;
      --text: #1f2937;
      --muted: #6b7280;
      --blue: #1d6ce0;
      --blue-hover: #1558bd;
      --blue-soft: #eef4ff;
      --red: #dc2626;
      --red-soft: #fee2e2;
      --amber: #b45309;
      --amber-soft: #fef3c7;
      --green: #15803d;
      --green-soft: #dcfce7;
      --teal: #0f766e;
      --teal-soft: #ccfbf1;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      min-height: 100vh;
    }

    /* Left ManageBac-style Icon Sidebar */
    .sidebar {
      width: 56px;
      background: var(--surface);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 12px 0;
      gap: 8px;
      position: fixed;
      top: 0;
      bottom: 0;
      left: 0;
      z-index: 40;
    }
    .side-item {
      position: relative;
      display: flex;
      align-items: center;
    }
    .side-btn {
      width: 38px;
      height: 38px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: #4b5563;
      display: grid;
      place-items: center;
      cursor: pointer;
    }
    .side-btn svg { width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .side-btn:hover { background: #f3f4f6; color: #111827; }
    .side-btn.active { background: var(--blue-soft); color: var(--blue); }

    /* ManageBac-style hover flyout label */
    .side-tooltip {
      position: absolute;
      left: 50px;
      top: 50%;
      transform: translateY(-50%) translateX(-4px);
      background: #1f2937;
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 600;
      padding: 6px 11px;
      border-radius: 6px;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.14s ease, transform 0.14s ease;
      box-shadow: 0 4px 12px rgba(0,0,0,0.14);
      z-index: 50;
    }
    .side-tooltip::before {
      content: "";
      position: absolute;
      left: -4px;
      top: 50%;
      transform: translateY(-50%) rotate(45deg);
      width: 8px;
      height: 8px;
      background: #1f2937;
    }
    .side-item:hover .side-tooltip {
      opacity: 1;
      transform: translateY(-50%) translateX(0);
    }

    .shell {
      margin-left: 56px;
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .topbar {
      height: 56px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 0 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      position: sticky;
      top: 0;
      z-index: 20;
    }
    .org-title {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 15px;
      color: #111827;
    }
    .org-logo {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: #0f3d5e;
      color: #fff;
      display: grid;
      place-items: center;
      font-size: 13px;
      font-weight: 700;
    }
    .top-actions { display: flex; align-items: center; gap: 10px; }
    .search-box {
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 13px;
      width: 220px;
      background: #fff;
    }
    .plus-btn {
      width: 32px;
      height: 32px;
      border-radius: 6px;
      border: none;
      background: var(--blue);
      color: #fff;
      font-size: 18px;
      cursor: pointer;
      display: grid;
      place-items: center;
    }
    .plus-btn:hover { background: var(--blue-hover); }
    .bell-wrap {
      position: relative;
      width: 32px;
      height: 32px;
      display: grid;
      place-items: center;
      cursor: pointer;
      color: #4b5563;
    }
    .bell-wrap svg { width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 1.8; }
    .bell-count {
      position: absolute;
      top: 0;
      right: -2px;
      background: var(--red);
      color: #fff;
      font-size: 10px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 999px;
    }
    .avatar {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: #1e3a5f;
      color: #fff;
      font-size: 12px;
      font-weight: 700;
      display: grid;
      place-items: center;
    }

    .main {
      max-width: 1220px;
      width: 100%;
      margin: 0 auto;
      padding: 22px 24px 48px;
    }
    .greeting-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-bottom: 18px;
      gap: 12px;
      flex-wrap: wrap;
    }
    .date-sub { font-size: 13px; color: var(--muted); margin-bottom: 2px; }
    .greeting-row h1 { font-size: 24px; font-weight: 700; color: #111827; }

    .btn-outline {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-outline:hover { background: #f9fafb; }
    .btn-blue {
      background: var(--blue);
      border: 1px solid var(--blue);
      color: #fff;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-blue:hover { background: var(--blue-hover); }

    .quick-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 18px;
    }
    .quick-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 15px 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
      color: #1f2937;
    }
    .quick-card:hover { border-color: #cbd5e1; background: #fcfcfd; }
    .q-icon {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      display: grid;
      place-items: center;
    }
    .q-icon svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
    .q-plus {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1.5px solid #6b7280;
      display: grid;
      place-items: center;
      font-size: 12px;
      color: #4b5563;
    }

    .mid-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 18px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px 18px;
    }
    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }
    .card-title { font-size: 16px; font-weight: 700; color: #111827; }
    .mini-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 0;
      border-top: 1px solid #f1f5f9;
      font-size: 13px;
      gap: 8px;
    }
    .mini-row:first-of-type { border-top: none; }

    .bar-track {
      width: 90px;
      height: 7px;
      background: #e5e7eb;
      border-radius: 999px;
      overflow: hidden;
      display: inline-block;
      vertical-align: middle;
      margin-right: 6px;
    }
    .bar-fill { height: 100%; background: var(--blue); border-radius: 999px; }

    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 18px 20px;
      margin-bottom: 18px;
    }
    .panel-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;
      flex-wrap: wrap;
    }
    .seg-group {
      display: inline-flex;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }
    .seg-btn {
      background: #fff;
      border: none;
      border-right: 1px solid var(--border);
      padding: 6px 12px;
      font-size: 13px;
      font-weight: 600;
      color: #4b5563;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .seg-btn:last-child { border-right: none; }
    .seg-btn.active { background: var(--blue-soft); color: var(--blue); }
    .seg-badge {
      background: var(--red);
      color: #fff;
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 999px;
    }

    .select {
      border: 1px solid var(--border);
      background: #fff;
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 13px;
      color: var(--text);
    }

    .pill {
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 11.5px;
      font-weight: 600;
      display: inline-block;
    }
    .p-blue { background: var(--blue-soft); color: var(--blue); }
    .p-teal { background: var(--teal-soft); color: var(--teal); }
    .p-amber { background: var(--amber-soft); color: var(--amber); }
    .p-red { background: var(--red-soft); color: var(--red); }
    .p-green { background: var(--green-soft); color: var(--green); }
    .p-gray { background: #f3f4f6; color: #4b5563; }

    .view-section { display: none; }
    .view-section.active { display: block; }

    .list-item {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 14px 16px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
    }
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    th {
      text-align: left;
      font-size: 12px;
      color: var(--muted);
      background: #f9fafb;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
    }
    td { padding: 12px; border-bottom: 1px solid var(--border); }
    tr:last-child td { border-bottom: none; }

    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(17, 24, 39, 0.45);
      display: none;
      place-items: center;
      padding: 20px;
      z-index: 50;
    }
    .modal-backdrop.open { display: grid; }
    .modal {
      background: #fff;
      border-radius: 10px;
      width: 100%;
      max-width: 460px;
      border: 1px solid var(--border);
      overflow: hidden;
    }
    .modal-head {
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-body { padding: 16px 18px; font-size: 13.5px; }
    .modal-foot {
      padding: 12px 18px;
      border-top: 1px solid var(--border);
      background: #f9fafb;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .input {
      width: 100%;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
      margin: 6px 0 10px;
    }

    .toast {
      position: fixed;
      bottom: 20px;
      right: 20px;
      background: #1f2937;
      color: #fff;
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 13px;
      display: none;
      z-index: 60;
    }
    .toast.show { display: block; }

    @media (max-width: 960px) {
      .quick-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .mid-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>

  <!-- Left Icon Rail with SVG Icons & Hover Flyout Labels -->
  <aside class="sidebar">
    <div class="side-item">
      <button class="side-btn active" onclick="switchView('audit', this)">
        <svg viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>
      </button>
      <span class="side-tooltip">总览与异常审核</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="switchView('orders', this)">
        <svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/></svg>
      </button>
      <span class="side-tooltip">主医嘱与格口</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="switchView('inventory', this)">
        <svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/></svg>
      </button>
      <span class="side-tooltip">库存与天数预测</span>
    </div>
    <div class="side-item">
      <button class="side-btn" onclick="switchView('hardware', this)">
        <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/></svg>
      </button>
      <span class="side-tooltip">柜体设备与开锁</span>
    </div>
  </aside>

  <div class="shell">
    <header class="topbar">
      <div class="org-title">
        <div class="org-logo">康</div>
        <span>阳光颐养中心 · ManageMed 护士长管理端</span>
      </div>
      <div class="top-actions">
        <input class="search-box" type="text" placeholder="搜索住户、医嘱或异常工单..." />
        <button class="plus-btn" title="新增医嘱排班" onclick="openOrderModal()">+</button>
        <div class="bell-wrap" onclick="showToast('当前有 3 条护工上报的异常待处理')">
          <svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span class="bell-count" id="bellCount">3</span>
        </div>
        <div class="avatar" title="陈护士长">陈</div>
      </div>
    </header>

    <main class="main">
      <div class="greeting-row">
        <div>
          <div class="date-sub">2026年12月13日 星期日 · 全院监管视图</div>
          <h1>欢迎，陈护士长！</h1>
        </div>
        <button class="btn-blue" onclick="openOrderModal()">+ 新增医嘱与格口分配</button>
      </div>

      <!-- 4 Quick Action Cards -->
      <section class="quick-grid">
        <div class="quick-card" onclick="switchView('audit')">
          <div class="q-icon" style="background:#fee2e2;color:#dc2626;">
            <svg viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
          </div>
          <span>异常审核队列</span>
          <span class="q-plus">3</span>
        </div>
        <div class="quick-card" onclick="switchView('orders')">
          <div class="q-icon" style="background:#eef4ff;color:#1d6ce0;">
            <svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
          </div>
          <span>主医嘱与格口</span>
          <span class="q-plus">+</span>
        </div>
        <div class="quick-card" onclick="switchView('inventory')">
          <div class="q-icon" style="background:#ccfbf1;color:#0f766e;">
            <svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/></svg>
          </div>
          <span>库存天数预测</span>
          <span class="q-plus">→</span>
        </div>
        <div class="quick-card" onclick="switchView('hardware')">
          <div class="q-icon" style="background:#fef3c7;color:#b45309;">
            <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/></svg>
          </div>
          <span>柜体与应急开锁</span>
          <span class="q-plus">→</span>
        </div>
      </section>

      <!-- 3-Column Middle Widgets -->
      <section class="mid-grid">
        <div class="card">
          <div class="card-head">
            <span class="card-title">近7日按时发药率</span>
            <span class="pill p-green">达标 96.4%</span>
          </div>
          <div class="mini-row">
            <span>早班（08:00）</span>
            <span><span class="bar-track"><span class="bar-fill" style="width:94%;"></span></span><strong>94%</strong></span>
          </div>
          <div class="mini-row">
            <span>午班（12:00）</span>
            <span><span class="bar-track"><span class="bar-fill" style="width:98%;"></span></span><strong>98%</strong></span>
          </div>
          <div class="mini-row">
            <span>晚班（18:00）</span>
            <span><span class="bar-track"><span class="bar-fill" style="width:96%;"></span></span><strong>96%</strong></span>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title">排班与备用机制</span>
          </div>
          <div class="mini-row">
            <span>早班主责护工</span>
            <strong>林护工（3楼）</strong>
          </div>
          <div class="mini-row">
            <span>拒服/超时备用护工</span>
            <strong>王护工（自动接单）</strong>
          </div>
          <div class="mini-row">
            <span>超时升级阈值</span>
            <span class="pill p-blue">15 分钟</span>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title">设备与柜体状态</span>
          </div>
          <div class="mini-row">
            <span>主控 Hub-01</span>
            <span class="pill p-green">在线</span>
          </div>
          <div class="mini-row">
            <span>B柜 02号</span>
            <span class="pill p-red">门锁损坏 / 无法弹开</span>
          </div>
          <div class="mini-row">
            <span>AI 视觉数粒匹配率</span>
            <strong>98.9%</strong>
          </div>
        </div>
      </section>

      <!-- View 1 (Landing Page): 异常审核 + 已分配任务状态 -->
      <div class="view-section active" id="view-audit">
        <section class="panel">
          <div class="panel-head">
            <h2 style="font-size:18px;font-weight:700;">护工上报与异常审核</h2>
            <div class="seg-group">
              <button class="seg-btn active" onclick="filterFlags('open', this)">待处理 <span class="seg-badge" id="openFlagBadge">3</span></button>
              <button class="seg-btn" onclick="filterFlags('done', this)">已核销</button>
            </div>
          </div>
          <div id="flagList"></div>
        </section>

        <!-- Assigned Tasks Status Panel (Collapsible + Dropdown Filter) -->
        <section class="panel">
          <div class="panel-head">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <h2 style="font-size:18px;font-weight:700;">今日已分配任务状态</h2>
              <span class="pill p-blue" id="taskSummaryPill">共 5 项</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <select class="select" id="taskStatusSelect" onchange="renderAssignedTasks()">
                <option value="all">全部状态</option>
                <option value="待处理">待处理</option>
                <option value="已完成">已完成</option>
                <option value="已逾期">已逾期</option>
                <option value="已转备用">已转备用</option>
              </select>
              <button class="btn-outline" id="toggleTasksBtn" onclick="toggleAssignedTasks()">收起列表</button>
            </div>
          </div>
          <div id="assignedTasksBody">
            <table>
              <thead>
                <tr>
                  <th>计划时间</th>
                  <th>住户与药品</th>
                  <th>格口</th>
                  <th>负责护工</th>
                  <th>当前状态</th>
                </tr>
              </thead>
              <tbody id="assignedTasksTable"></tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- View 2: Master Orders -->
      <section class="panel view-section" id="view-orders">
        <div class="panel-head">
          <h2 style="font-size:18px;font-weight:700;">主医嘱与物理格口映射（仅管理端可编辑）</h2>
          <button class="btn-blue" onclick="openOrderModal()">+ 新增医嘱</button>
        </div>
        <table>
          <thead>
            <tr>
              <th>住户</th>
              <th>药品与剂量</th>
              <th>给药时段</th>
              <th>绑定格口</th>
              <th>超时转备用规则</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody id="ordersBody"></tbody>
        </table>
      </section>

      <!-- View 3: Inventory Forecast -->
      <section class="panel view-section" id="view-inventory">
        <div class="panel-head">
          <h2 style="font-size:18px;font-weight:700;">药品库存与可用天数预测</h2>
        </div>
        <table>
          <thead>
            <tr>
              <th>药品名称</th>
              <th>所在格口</th>
              <th>当前余量</th>
              <th>日均消耗</th>
              <th>预计可用天数</th>
              <th>有效期至</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>赖诺普利 10mg</strong></td>
              <td><span class="pill p-blue">B柜 #04</span></td>
              <td>8 粒</td>
              <td>4 粒/天</td>
              <td><strong>2.0 天</strong></td>
              <td>2027-08-15</td>
              <td><span class="pill p-red">急需补货</span></td>
            </tr>
            <tr>
              <td><strong>二甲双胍缓释片 500mg</strong></td>
              <td><span class="pill p-blue">A柜 #04</span></td>
              <td>42 片</td>
              <td>6 片/天</td>
              <td><strong>7.0 天</strong></td>
              <td>2027-11-01</td>
              <td><span class="pill p-amber">建议采购</span></td>
            </tr>
            <tr>
              <td><strong>氨氯地平 5mg</strong></td>
              <td><span class="pill p-blue">A柜 #07</span></td>
              <td>68 片</td>
              <td>3 片/天</td>
              <td><strong>22.6 天</strong></td>
              <td>2028-02-20</td>
              <td><span class="pill p-green">充足</span></td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- View 4: Hardware Fleet -->
      <section class="panel view-section" id="view-hardware">
        <div class="panel-head">
          <h2 style="font-size:18px;font-weight:700;">柜体设备状态与应急开锁</h2>
        </div>
        <table>
          <thead>
            <tr>
              <th>设备名称</th>
              <th>当前状态</th>
              <th>异常说明</th>
              <th>应急操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>主控 Hub-01</strong></td>
              <td><span class="pill p-green">在线</span></td>
              <td>运行正常（若出现卡顿可点击右侧重启或检查供电）</td>
              <td><button class="btn-outline" onclick="showToast('已发送重启测试指令至 Hub-01')">远程测试</button></td>
            </tr>
            <tr>
              <td><strong>A柜（1–8号）</strong></td>
              <td><span class="pill p-green">全部正常</span></td>
              <td>无异常</td>
              <td><button class="btn-outline" style="color:var(--red);border-color:#fecaca;" onclick="showToast('已记录管理员应急开锁：A柜 #04')">应急开锁</button></td>
            </tr>
            <tr>
              <td><strong>B柜（1–8号）</strong></td>
              <td><span class="pill p-red">02号异常</span></td>
              <td>B柜 02号：门锁损坏 / 无法弹开</td>
              <td><button class="btn-outline" style="color:var(--red);border-color:#fecaca;" onclick="showToast('已记录管理员应急开锁：B柜 #02')">应急开锁</button></td>
            </tr>
          </tbody>
        </table>
      </section>
    </main>
  </div>

  <!-- Add Order Modal -->
  <div class="modal-backdrop" id="orderModal">
    <div class="modal">
      <div class="modal-head">
        <h3>新增医嘱与格口分配</h3>
        <button class="btn-outline" style="padding:3px 9px;" onclick="closeOrderModal()">关闭</button>
      </div>
      <div class="modal-body">
        <label style="font-size:12.5px;font-weight:600;">住户房间与姓名</label>
        <input class="input" id="mRes" placeholder="例如：304室 · 赵阿姨" />
        <label style="font-size:12.5px;font-weight:600;">药品与剂量</label>
        <input class="input" id="mDrug" placeholder="例如：阿司匹林肠溶片 · 1片 (100mg)" />
        <label style="font-size:12.5px;font-weight:600;">给药时段</label>
        <input class="input" id="mTime" placeholder="例如：早班 08:00" />
        <label style="font-size:12.5px;font-weight:600;">分配格口</label>
        <input class="input" id="mSlot" placeholder="例如：A柜 #08" />
      </div>
      <div class="modal-foot">
        <button class="btn-outline" onclick="closeOrderModal()">取消</button>
        <button class="btn-blue" onclick="saveOrder()">保存并同步护工端</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    const flags = [
      { id: 1, type: '待复核（医嘱变更）', badge: 'p-amber', title: '302室 · 张伯伯 — 二甲双胍缓释片 500mg', detail: '林护工上报：家属反馈昨晚医生已减量，需核对最新医嘱单。', time: '今天 08:14', status: 'open' },
      { id: 2, type: '低库存预警', badge: 'p-teal', title: 'B柜 #04 · 赖诺普利 10mg', detail: '林护工在早班发药后标记：格口内仅剩 8 粒，预计仅够 2 天。', time: '今天 08:35', status: 'open' },
      { id: 3, type: '住户拒服（已转备用）', badge: 'p-red', title: '308室 · 陈伯伯 — 赖诺普利 10mg', detail: '住户早间轻微头晕拒服，系统已自动通知备用护工（王护工）跟进。', time: '昨天 21:05', status: 'open' }
    ];

    const assignedTasks = [
      { time: '早班 08:00', target: '302室 · 张伯伯 — 二甲双胍 500mg', slot: 'A柜 #04', nurse: '林护工', status: '已逾期' },
      { time: '早班 08:00', target: '305室 · 王奶奶 — 氨氯地平 5mg', slot: 'A柜 #07', nurse: '林护工', status: '已完成' },
      { time: '午班 12:00', target: '310室 · 李奶奶 — 钙尔奇 D3', slot: 'B柜 #09', nurse: '林护工', status: '待处理' },
      { time: '午班 12:00', target: '301室 · 周爷爷 — 阿托伐他汀 20mg', slot: 'A柜 #02', nurse: '林护工', status: '待处理' },
      { time: '晚班 18:00', target: '308室 · 陈伯伯 — 赖诺普利 10mg', slot: 'B柜 #04', nurse: '王护工（备用）', status: '已转备用' }
    ];

    const orders = [
      { res: '302室 · 张伯伯', drug: '二甲双胍缓释片 · 1片 (500mg)', time: '早班 08:00', slot: 'A柜 #04', rule: '15分钟转王护工' },
      { res: '310室 · 李奶奶', drug: '钙尔奇 D3 · 1片', time: '午班 12:00', slot: 'B柜 #09', rule: '15分钟转王护工' },
      { res: '301室 · 周爷爷', drug: '阿托伐他汀 · 1片 (20mg)', time: '午班 12:00', slot: 'A柜 #02', rule: '15分钟转王护工' },
      { res: '308室 · 陈伯伯', drug: '赖诺普利 · 1片 (10mg)', time: '晚班 18:00', slot: 'B柜 #04', rule: '20分钟转王护工' }
    ];

    let flagFilter = 'open';
    let tasksExpanded = true;

    function switchView(name, sideEl) {
      document.querySelectorAll('.view-section').forEach(v => v.classList.remove('active'));
      document.getElementById('view-' + name).classList.add('active');
      if (sideEl) {
        document.querySelectorAll('.sidebar .side-btn').forEach(b => b.classList.remove('active'));
        sideEl.classList.add('active');
      }
    }

    function filterFlags(status, btn) {
      flagFilter = status;
      btn.parentElement.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderFlags();
    }

    function renderFlags() {
      const list = document.getElementById('flagList');
      const openCount = flags.filter(f => f.status === 'open').length;
      document.getElementById('openFlagBadge').textContent = openCount;
      document.getElementById('bellCount').textContent = openCount;

      const items = flags.filter(f => f.status === flagFilter);
      if (!items.length) {
        list.innerHTML = `<div style="text-align:center;padding:24px;color:var(--muted);font-size:13.5px;">暂无记录</div>`;
        return;
      }

      list.innerHTML = items.map(f => `
        <div class="list-item">
          <div>
            <div style="margin-bottom:5px;">
              <span class="pill ${f.badge}">${f.type}</span>
              <strong style="margin-left:6px;font-size:14.5px;">${f.title}</strong>
            </div>
            <div style="font-size:12.5px;color:var(--muted);">${f.detail} · ${f.time}</div>
          </div>
          <div>
            ${f.status === 'open'
              ? `<button class="btn-blue" onclick="resolveFlag(${f.id})">核实并关闭</button>`
              : `<span class="pill p-green">已处理</span>`}
          </div>
        </div>
      `).join('');
    }

    function resolveFlag(id) {
      const f = flags.find(x => x.id === id);
      if (f) f.status = 'done';
      renderFlags();
      showToast('异常工单已核实并同步至全院台账');
    }

    function statusPill(st) {
      if (st === '已完成') return '<span class="pill p-green">已完成</span>';
      if (st === '已逾期') return '<span class="pill p-red">已逾期</span>';
      if (st === '已转备用') return '<span class="pill p-amber">已转备用</span>';
      return '<span class="pill p-blue">待处理</span>';
    }

    function renderAssignedTasks() {
      const val = document.getElementById('taskStatusSelect').value;
      const rows = val === 'all' ? assignedTasks : assignedTasks.filter(t => t.status === val);
      document.getElementById('taskSummaryPill').textContent = `共 ${rows.length} 项`;
      document.getElementById('assignedTasksTable').innerHTML = rows.map(t => `
        <tr>
          <td>${t.time}</td>
          <td><strong>${t.target}</strong></td>
          <td><span class="pill p-blue">${t.slot}</span></td>
          <td>${t.nurse}</td>
          <td>${statusPill(t.status)}</td>
        </tr>
      `).join('');
    }

    function toggleAssignedTasks() {
      tasksExpanded = !tasksExpanded;
      document.getElementById('assignedTasksBody').style.display = tasksExpanded ? 'block' : 'none';
      document.getElementById('toggleTasksBtn').textContent = tasksExpanded ? '收起列表' : '展开列表';
    }

    function renderOrders() {
      document.getElementById('ordersBody').innerHTML = orders.map(o => `
        <tr>
          <td><strong>${o.res}</strong></td>
          <td>${o.drug}</td>
          <td>${o.time}</td>
          <td><span class="pill p-blue">${o.slot}</span></td>
          <td><span class="pill p-gray">${o.rule}</span></td>
          <td><button class="btn-outline" onclick="showToast('已打开编辑弹窗：${o.res}')">修改医嘱</button></td>
        </tr>
      `).join('');
    }

    function openOrderModal() { document.getElementById('orderModal').classList.add('open'); }
    function closeOrderModal() { document.getElementById('orderModal').classList.remove('open'); }

    function saveOrder() {
      const res = document.getElementById('mRes').value.trim();
      const drug = document.getElementById('mDrug').value.trim();
      const time = document.getElementById('mTime').value.trim();
      const slot = document.getElementById('mSlot').value.trim();
      if (!res || !drug) return;
      orders.unshift({ res, drug, time: time || '早班 08:00', slot: slot || 'A柜 #08', rule: '15分钟转王护工' });
      assignedTasks.unshift({ time: time || '早班 08:00', target: `${res} — ${drug}`, slot: slot || 'A柜 #08', nurse: '林护工', status: '待处理' });
      closeOrderModal();
      renderOrders();
      renderAssignedTasks();
      switchView('orders');
      showToast('新医嘱已保存并同步至任务列表');
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      setTimeout(() => el.classList.remove('show'), 2800);
    }

    renderFlags();
    renderAssignedTasks();
    renderOrders();
  </script>
</body>
</html>
```

\
