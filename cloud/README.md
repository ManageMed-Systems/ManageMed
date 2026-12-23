# ManageMed Cloud Foundation

The cloud workbench starts at `cloud/`. GitHub Pages publishes the static frontend from the repository root. Supabase provides authentication, organization membership, inventory, and operational data.

## Application entry points

| Entry | Purpose | Data |
| --- | --- | --- |
| `index.html` | Public GitHub Pages homepage | Product information |
| `cloud/index.html` | Cloud staging workbench | Dedicated Supabase staging project |
| `nurse.html`, `manager.html` | Redirects to the unified workbench | Session and role resolved in Supabase |
| `nurse-dashboard.html`, `manager-dashboard.html` | Earlier standalone interface prototypes | Synthetic data |
| `worker/landing.html`, `worker/dashboard.html`, `worker/routes.mjs` | Earlier ChatGPT Sites deployment, built with `build.mjs` | Separate deployment and browser storage |

Edit the root `index.html` for the GitHub Pages homepage. Historical Worker files are retained so the old deployment can still be built. Earlier prototype files remain separate from the workbench. Use synthetic test data in staging.

## Staging setup

1. Use a dedicated Supabase staging project. Apply the migrations in filename order. If the migration history already lists a migration, proceed to the next one.
2. Enable email confirmations and configure SMTP for the staging test accounts.
3. Allowlist the exact published staging URL in Auth redirect settings. The application passes its current absolute path, so allowlist the canonical address that users actually open, including its trailing slash if present.
4. Set the public project URL and publishable client key in `config.js`. Keep database passwords, secret keys, and service-role keys outside the frontend and Git.
5. Serve the repository over HTTP and open `/cloud/`. For local use, run `python -m http.server 8765 --bind 127.0.0.1` from the repository root, then visit `http://127.0.0.1:8765/cloud/`.
6. Through a privileged SQL session, add the verified staging operator's Auth UUID to `private.platform_admins` if the project does not already have that operator.
7. Run the SQL files in `tests/` in the staging SQL editor. The fixtures roll back.

## Acceptance checks

- Verify registration email, password recovery, and sign-in at the configured URL.
- Approve two synthetic hospital registrations. Generate a staff invitation code and share it privately with the matching staging account. Check that the code can be redeemed once.
- Verify assignment visibility, role restrictions, identical stock and transactions across two sessions, and member deactivation.
- Disable browser connectivity and verify the workbench shows its offline message. Restore connectivity and use the retry or refresh action.
- Check that changes from the workbench are recorded in each hospital's audit log as appropriate for the role.

Production requires a separate environment. Clinical policy configuration, private evidence storage, notifications, and physical cabinet control are subsequent roadmap work.

## Device telemetry

See [Cabinet and YOLO gateway](device/README.md) for outbound HTTPS, cabinet and vision credentials, and the virtual connection workflow.

## Synthetic medication workflow

A hospital administrator first creates a department, adds members and assigns nurses to that department. Managers can then create synthetic residents, record demo orders and versions, and schedule a task for a primary nurse and an optional backup. The scheduled time comes from the manager's browser and is stored as an absolute timestamp. Manual review of a revised task uses the original order and time and binds the task to the latest order version.

Assigned nurses can record one outcome when a task is due. Pending tasks affected by an order revision require manager review. Recorded outcomes, timestamps and order version references are retained. Stock changes remain a separate manager workflow. Run the rollback-only `tests/demo-care-workflow.sql` to check role boundaries, tenant isolation, scheduling retries, task review, and outcome history.

This demonstration covers manual scheduling. Recurring generation, automatic escalation, clinical stock linkage, bedside evidence, and clinical validation remain separate roadmap items.


## Unified workspace

The public homepage links to `cloud/`. Supabase resolves the user's hospital and role before opening `#/nurse/<hospital-id>/overview` or `#/hospital/<hospital-id>/overview`. Module and detail links support refresh and browser history. Managers schedule and review medication tasks. Hospital administrators handle membership, department assignments and audit. Both use the existing Supabase permissions. Platform approvals and onboarding have dedicated routes.

The workbench reloads cloud data after writes. Visible overviews refetch once per minute, and every workspace has a refresh control. Dates in task and staff history use the browser time zone. The nurse and hospital workspaces share the original nurse stylesheet.

### Nurse control inventory

| Previous control | Intended action and cloud equivalent | Permission | Verification |
| --- | --- | --- | --- |
| Home rail and today overview | Open the nurse overview and today's cloud task summary | Active nurse membership and assigned tasks | Browser overview, mobile and tablet passed |
| Task rail, 待发药清单 and 查看 | Open task list or dated calendar, choose a task by ID | Assigned nurse task reads | Browser navigation, refresh and back passed |
| 我的住户 | Open the cloud resident list and search displayed rows | Department-scoped RLS | Browser page passed |
| Medication rail and 药品低库存上报 | Open medication tasks, inventory, or a stock report from the quick action | Assigned tasks and department alert rights | Browser routes and dialog passed |
| Alert rail, plus button and bell | Open the report dialog or alert history | Nurse's own reports, scoped by department | Browser route, dialog and Escape passed |
| 医嘱变更报核 | Filter tasks awaiting order review, then use the task-level report action if needed | Authorized task read and department report rights | Browser task route and staging revision SQL passed |
| 住户拒服登记, 确认已发药 | Open an assigned due task and record a distinct result through `record_demo_care_outcome` | Server validates membership, assignment, due time, version and retries | Refusal verified across two real staging sessions, other outcomes share the same form and RPC |
| 标记异常 and old report type chooser | Open the report form from a task, with its record ID and report type in the draft | `report_issue` checks department | Browser dialog, inventory and alert SQL passed |
| 待处理, 已处理, 已逾期 | Filter the authorized task list with URL state | Task read RLS | Browser routes and history passed |
| Cancel, Close, Submit | Close native dialog or submit through the existing Supabase RPC | Mutation's existing server policy | Browser Escape and close passed, staging outcome submission passed |
| Switch to manager, project home, theme and avatar | Switch organizations and roles assigned by Supabase, return to homepage, change theme, or sign out | Authenticated account for workspaces, local browser preference for theme | Browser route guards and legacy redirect passed |
| Disabled cloud sync button | Refresh the cloud-backed overview or wait for its periodic refresh | Active workspace membership | Browser refresh and staging read-back passed |

### Medication camera and future recognition

`camera.js` returns a JPEG `Blob` to the open task only after the user confirms a photo. The task keeps a temporary object URL for that preview and releases it on discard, refresh, navigation or sign-out. The capture session requests only video, prefers a rear camera, and stops tracks when a frame is captured or the camera closes.

A separately approved YOLO adapter can accept `{ taskId, image: Blob }` and return a task-scoped inference response for human review. The current capture interface performs no network request, upload, inference, medication update, or inventory update. The existing cabinet event gateway continues to handle its own device events.

### Verification

The browser smoke check covered both role layouts, the legacy redirect, hash routes, report and invite dialogs, permission guards, 1440px, 768px, and 390px layouts, and capture, retake, confirm, permission denial, absent camera and track cleanup with controlled Chromium camera inputs. The staging browser check used separate manager, nurse and unrelated hospital sessions. The manager created an order and assigned task, the nurse recorded a refusal, the manager saw the result after refresh, and the unrelated hospital was denied. All six existing rollback-only SQL scripts passed on the staging project. No migration is required for this change.

The current membership schema provides staff IDs and roles, so the directory uses member IDs as labels. Display names require a scoped staff profile source. Department assignment limits nurses under the existing policies. Manager and hospital administrator reads follow the existing hospital-wide grants.


## Nurse demonstration data

The isolated `MM-NURSE-DEMO` hospital is marked 演示数据 in the workspace. Its data covers two departments with fictional residents, multiple task and outcome states, a revised order, inventory balances and ledger, exception reports, shift handovers, and three virtual cabinets. Cabinet heartbeat timestamps are fixture records.

To reproduce in a dedicated test project after migrations 001–006, provision and confirm the dedicated `nurse-preview@managemed.example` Auth account through the project's administrator. Run [the nurse fixture](demo/nurse.sql) from a privileged SQL session. The seed checks the account's privileges, uses fixed fixture IDs, and leaves completed work intact on a rerun. It creates a nurse membership for this hospital only. Keep the password outside Git and share it privately with demo users.

### Nurse demo cabinet

In the `MM-NURSE-DEMO` workspace, a nurse assigned to a cabinet's department can use **打开药柜** on the device page. The backend records a simulated confirmed open event and an audit entry. Reusing the same operation ID returns the existing event. Physical cabinets and other hospital workspaces do not use this simulation endpoint. See the [hardware protocol review](device/CLOUD-PROTOCOL-REVIEW.md) for the remaining integration work. Run `tests/demo-nurse-cabinet.sql` after seeding the demo tenant.
