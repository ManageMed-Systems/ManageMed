# ManageMed Cloud Foundation

Use a dedicated Supabase staging project and synthetic accounts.

1. Apply the SQL file in `migrations/` through the staging SQL editor or migration tooling.
2. Enable email confirmations and configure an SMTP provider for the staging accounts.
3. Allowlist the staging URL ending in `/cloud/index.html` in Supabase Auth redirect settings.
4. Set the project URL and publishable client key in `config.js`. Keep service-role keys in server-side secrets.
5. Serve the repository over HTTP and open `/cloud/index.html`. The existing root site is the GitHub Pages demo.
6. Through a privileged SQL session, add the verified platform operator's auth user UUID to `private.platform_admins`. Use a dedicated staging account. This role has access to registration reviews.
7. Run `tests/tenant-isolation.sql` in the staging SQL editor. Its data rolls back.

Register and email-verify a staging account for each hospital, submit its application, and approve it as the platform operator. From each hospital administrator workspace generate a staff invitation code and share it privately with the matching staging account. The app displays one-time codes for manual delivery. Supabase handles account verification and password recovery email.

Verify the two hospital workspaces with separate browsers and the test accounts. Confirm that a pending applicant has no workspace, an invitation has one successful redemption, and a deactivated member loses database access. Also test email recovery and session reload using the hosted staging URL.

This branch covers onboarding and membership. Inventory, realtime operational data, device workflows, and the full set of reference screens are subsequent milestones. Apply the migration to staging before making any production deployment.
