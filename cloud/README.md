# ManageMed Cloud Foundation

The cloud workbench starts at `cloud/`. GitHub Pages publishes the static frontend from the repository root. Supabase provides authentication, organization membership, inventory, and operational data.

## Application entry points

| Entry | Purpose | Data |
| --- | --- | --- |
| `index.html` | Public GitHub Pages homepage | Product information |
| `cloud/index.html` | Cloud staging workbench | Dedicated Supabase staging project |
| `nurse.html`, `manager.html` | Linked public demos | Synthetic data in browser storage |
| `nurse-dashboard.html`, `manager-dashboard.html` | Earlier standalone interface prototypes | Synthetic data |
| `worker/landing.html`, `worker/dashboard.html`, `worker/routes.mjs` | Earlier ChatGPT Sites deployment, built with `build.mjs` | Separate deployment and browser storage |

Edit the root `index.html` for the GitHub Pages homepage. Historical Worker files are retained so the old deployment can still be built. Browser demo data stays on the demo side. Staff should enter synthetic test data in staging.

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
