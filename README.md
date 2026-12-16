# Cheque Desk demo

Interactive local preview of the cheque register, template editor, and sample print workflow. Requires Node.js 24 and npm.

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:4173. Use `PORT` to select another local port.

- **Cheque register** starts with sample accounts for State Bank of India and HDFC Bank. Use **New cheque book** to add a six-digit number range to an existing account or set up a new Indian bank account with the last four digits.
- **Templates** lets you switch bank layouts, drag fields, and set dimensions and spacing for DDMMYYYY date boxes. The starter layouts use the RBI reference size of 8 × 3⅔ inches (203.2 × 93.13 mm). Match the printable field placement to the bank-issued leaf before using the layout for alignment. [RBI cheque format guidance](https://rbi.org.in/scripts/PublicationsView.aspx?id=1862)
- **Settings → Integrations** connects a sample Books organisation. Use **Fetch banks from Zoho Books** or **Fetch users from Zoho Books** to repeat an import. **Settings → Users** lets you activate individual users and assign their app role.
- **Zoho Books** shows live-on-request bills and vendor payments from the selected connection. In the local demo these are sample records. Use a bill to prepare a cheque, or link an existing cheque payment to the register.
- **Reports → Cheque associations** shows the bill and vendor payment linked to each leaf. Open a cheque for its activity and current Books details, or download all rows matching the active filters as CSV.
- **Sample print** generates a PDF using the selected book’s saved template. Open it at actual size and record the result in the register.

The demo stores changes in the Node.js process. **Reset sample data** restores the sample register, and restarting also resets the sample Books connection and users. Demo PDFs include a sample mark. [RBI CTS-2010 FAQ](https://rbi.org.in/SCRIPTs/FAQDisplay.aspx?Id=175) · [Full deployment plan](PLAN.md)

Run the API and PDF workflow checks with `npm test`.

### Photo-based templates

In **Templates**, create or duplicate a named layout for a bank account. Add a clear JPEG, PNG, or WebP photo of the cheque front. Check the detected edges, adjust the four corners if needed, and enter the measured width and height. Use **Confirm size and detect fields**, review the suggestions, and save the positions. OCR works in English in the browser. Glare, low contrast, or unfamiliar labels can require manual alignment.

Use **Change** beside a cheque book’s template to select a saved layout. A reserved cheque’s **Print preview** shows its actual payee, date and amount, with optional photo alignment for that preview. Photos are discarded when leaving the editor or preview. The server receives layout measurements and cheque details, and sample PDFs contain no uploaded photo.

## Live Zoho Books on Catalyst AppSail

Use Node.js 24 and PostgreSQL 14 or later. Cheque Desk creates its tables and the database trigger that locks the confirmed Books organisation on startup. The included AppSail configuration runs `node server/index.js`, and the app listens on the port assigned by Catalyst.

Open Cheque Desk from **Serverless → AppSail → cheque-desk → Overview** using the service URL. AppSail serves both the React client and its `/api` routes from this origin. A Slate Vite preview on `onslate.in` only hosts the client and serves the page HTML in place of the session API. [AppSail service URL](https://docs.catalyst.zoho.com/en/serverless/help/appsail/console/overview/)

### Deploy from GitHub

1. Push the repository to GitHub on the `main` branch.
2. In the target Catalyst project, create a **Pipeline** with **GitHub** as its source and select the repository. Use the `catalyst-pipelines.yaml` from `main`. The pipeline installs dependencies, runs the tests, builds the AppSail package, and deploys the `cheque-desk` service to Development on pushes to `main`. [GitHub integration and AppSail pipeline](https://docs.catalyst.zoho.com/en/tutorials/photo-store-app/nodejs/deploy-app/)
3. From the Catalyst CLI, sign in to the target data centre and run `catalyst token:generate --dc in` for an India project. In the pipeline's **Global Variables**, set `CATALYST_TOKEN` to the generated token, `CATALYST_PROJECT_ID` to the project ID, `CATALYST_ORG` to the Catalyst organisation ID, and `CATALYST_DC` to the project data centre code, such as `in`. The project ID is the Catalyst project ID used for deployment. [Catalyst CLI options](https://docs.catalyst.zoho.com/en/cli/v1/cli-options/)
4. Run the pipeline by pushing to `main`. A manual run needs an event payload with `"ref": "refs/heads/main"` to satisfy the branch condition. Once the AppSail service appears, set its Development environment variables below and register its OAuth callback URLs. Check the sign-in page and Books connection on the Development URL, then promote through the Catalyst console when ready. [Production promotion](https://docs.catalyst.zoho.com/en/faq/general/deploy-to-production-from-cli-or-ci/)

To build the same deployable directory locally, run `npm ci` and `npm run build:appsail`. The output in `build/appsail/` contains the server, compiled client and OCR files, and production dependencies. The checked-in `catalyst.json` and `app-config.json` point Catalyst at that directory. For a manual CLI deployment, run `catalyst deploy --only appsail --project PROJECT_ID --org ORG_ID --dc in` from the repository root with your Catalyst CLI session.

### AppSail environment

| AppSail environment variable | Value |
| --- | --- |
| `APP_MODE` | `live` |
| `PUBLIC_URL` | The HTTPS origin for this deployment |
| `DATABASE_URL` | PostgreSQL connection URL with the host’s TLS settings |
| `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET` | Client credentials from the Zoho API Console |
| `ZOHO_REGION` | `in` for an India deployment |
| `CHEQUE_ENCRYPTION_KEY` | Base64-encoded 32-byte key, generated once per environment |

Register `PUBLIC_URL/api/auth/callback` and `PUBLIC_URL/api/books/connect/callback` as redirect URLs on a Zoho server-based application in the same data centre. Keep the encryption key stable across deployments. Use separate databases, OAuth configuration, and encryption keys for development and production. [Zoho OAuth setup](https://www.zoho.com/developer/oauth/web-server-apps/overview.html) · [AppSail environment and port configuration](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-configurations/)

Set `PUBLIC_URL` to the AppSail service origin. On that origin, `/api/health` returns `ready` after PostgreSQL initialises. If it returns `configuration-required` or stays at `starting`, check the app page for setup errors and **DevOps → Logs → Application** for PostgreSQL startup messages.

Sign in, create the Cheque Desk organisation, and connect under **Settings → Integrations**. Confirm the intended Books organisation, verify the initial bank and user imports, then activate staff from **Settings → Users**. Staff sign in with the verified Zoho email listed in the directory.

The integration requests `ZohoBooks.settings.READ`, `ZohoBooks.banking.READ`, `ZohoBooks.bills.READ`, and `ZohoBooks.vendorpayments.READ`. Bills and payment lists refresh on demand. Bank and user imports run after connecting and when an admin uses their corresponding fetch button.
