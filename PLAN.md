# Cheque printing app for Zoho Catalyst

## Summary

Build a React and Node.js app where finance staff can manage cheque books across multiple banks, track every cheque number, and print onto preprinted cheque leaves. Staff can prepare cheques manually or pull details from Zoho Books. Administrators can create and adjust multiple templates for each bank directly in the browser.

## Cheque register and template editor

- **Banks and cheque books.** Support multiple accounts per bank and multiple books per account. Enter each book’s starting and ending numbers to create its leaf register. Preserve leading zeroes, reject overlapping ranges for the same account, and show each book as active, exhausted, or closed alongside counts by cheque status.
- **Cheque workflow.** Let staff create a draft with payee, date, amount, configurable cheque type, and optional memo. When the draft is ready, reserve the next available leaf or a specific unused leaf from the selected book. Track available, reserved, printed, issued, cleared, bounced, and voided leaves. Save status changes and print attempts with the user, timestamp, and reason where required. Voided numbers stay retired.
- **Visual template editor.** Let admins create, duplicate, and archive templates, and select a default for each book. Set cheque width and height in millimetres. Drag fields on a live preview or enter exact positions, dimensions, alignment, font size, and spacing. Support boxed dates with adjustable digit spacing, payee, amount in figures and words, and optional fields such as memo and crossing text. Save printer offsets separately so alignment can be adjusted without editing the bank template.
- **Printing.** Generate a PDF at the exact cheque size and provide a marked alignment test for plain paper. Use the same layout rules for the preview and PDF, and flag text that exceeds its field before printing. Save the cheque data and template revision on the first live print attempt. Staff confirm a successful physical print. If the leaf was spoiled, void it and allocate a replacement. Require an admin and a reason to reprint after confirmation.

## Zoho integration and deployment

- **Zoho Books.** Fetch bills and vendor payments on demand. Recheck a bill’s INR balance before reserving a cheque. Match recorded cheque payments to an imported bank account and a confirmed leaf, and store the payment ID to prevent duplicate links. [Zoho Books Vendor Payments API](https://www.zoho.com/books/api/v3/vendor-payments/)
- **Settings and user access.** Provide organisation, profile, users, and a Books integration card. Each Cheque Desk workspace locks to one Books organisation. Import active Books users as inactive and let workspace admins grant access. A successful **Fetch users from Zoho Books** suspends users removed or deactivated in Books. **Fetch banks from Zoho Books** refreshes the linked bank directory.
- **App and data.** Serve the compiled React app and the Node.js 24 API from one Catalyst AppSail service. Use managed PostgreSQL for transactional number allocation and audit records. Expose authenticated `/api` endpoints for the register, templates, print actions, and Zoho lookups. Use invite-only Zoho sign-in, with admin access for configuration and operator access for day-to-day printing. [Catalyst AppSail configuration](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-configurations/) · [Zoho sign-in](https://www.zoho.com/developer/oauth/sign-in-using-zoho-oidc.html)
- **GitHub and release.** Initialise the empty workspace and push to a private GitHub repository once account access is available. Configure Catalyst Pipelines to test, build, and deploy pushes to `main` to Catalyst Development. Keep production promotion manual, with separate databases and credentials for each environment. Live deployment requires access to the target GitHub owner, Catalyst project, and Zoho organisations. [GitHub-to-AppSail deployment](https://docs.catalyst.zoho.com/en/tutorials/photo-store-app/nodejs/deploy-app/)

## Acceptance checks

- Create books for two banks and test overlapping ranges, leading zeroes, concurrent reservations, and repeated submissions. Each physical number must be assigned at most once per bank account.
- Create two templates with different dimensions for the same bank. Print alignment tests at actual size, measure field placement on the target printer, and verify that template edits preserve earlier print records.
- Exercise successful print confirmation, a cancelled print dialog, a spoiled leaf, and an authorised reprint. Verify the register and audit history after each action.
- Verify Books with test organisations, including duplicate payment linking, missing cheque numbers, expired credentials, and unavailable Zoho APIs. Deploy from GitHub and complete a smoke test on Catalyst Development before production promotion.

## First-release assumptions

One company with invited staff, INR with English rupee and paise wording, one preprinted cheque leaf per print, and read-only integration with Zoho Books. The app records printing and cheque status locally.
