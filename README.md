# MotorLog · Vehicle insurance policy desk

## Update your existing Render service from a Mac

Open the ZIP in Finder. The `MotorLog` folder contains the source. The accompanying Git bundle lets you update the existing GitHub branch from a browser terminal. [Mac and Render deployment instructions](DEPLOY-RENDER.md)

## Using the update

| Task | Where to find it |
| --- | --- |
| Check a certificate before saving | Choose **Policies → Add existing policy** and upload the insurer-issued summary. An academic marksheet or unrecognisable document produces a warning before an upload record is created. The reader checks the contents of up to three English pages. |
| Verify an extracted value | Choose a value under **Certificate preview**, or focus its form field. MotorLog opens the source page and highlights the words it read. Use the arrows to inspect the other pages. |
| Remove an unused upload | Under **My documents**, choose **Delete unused upload → Confirm delete**. Submitted and historical evidence stays attached to its record. Previously saved files can also be previewed. |
| Request and answer a correction | Staff open a pending vehicle, choose **Request a correction**, select the detail and write a question. The customer opens that vehicle to reply. **Include corrected fields or a replacement certificate** updates the same submission. Both people see the exchange live. |
| Compare a renewal | Staff choose **Add renewed certificate** on a pending renewal. The two terms show the rupee and percentage change in premium and any uncovered days. Optionally copy the cover names from each certificate to see which covers disappear from the renewal list. Both people can see the comparison after approval. |
| Track expiry | **Expiry watchlist** shows approved terms expiring today through day 30 in India. **Download calendar reminder** puts the expiry into a calendar with a seven-day display alert. On a Mac, open the downloaded ICS in Calendar and add the event. |
| Monitor OCR and learn from reviews | Staff open **OCR accuracy** for correct, corrected and missing counts per field. Filter by scanned OCR or embedded PDF text. The full view includes missing fields from mixed-source files. Checking and approving all six fields records one set of labels for that submission. The model uses aggregated staff-confirmed labels, reading method, confidence band and value format. Hints appear on matching certificates when a field has at least five confirmed reads, two corrections and a sufficiently high estimated correction rate. |

Older accounts, sessions, requests, terms and files keep their IDs. Historical approvals start with no training labels. On first use, the reader rechecks older uploads against the new document rules. For a flagged certificate on a pending request, staff can request a replacement and the customer can attach it to their reply.

## Cover dates, resumable submissions and fleet reviews

**Record each cover.** In the policy form, open **Dates for each cover**. Select own damage, third-party liability, personal accident or add a named cover printed on the certificate. Check each start and expiry. A supported printed date pair is suggested automatically. For other layouts, copy the dates, choose **Mark date on page**, then drag around the printed date. You can also search its wording and use the highlighted passage. Staff confirm a source for both dates before approving. Click a date in a recorded term to reopen that part of the certificate.

A rider can renew own damage while third-party liability continues. Overlap is checked within each named cover. The comparison shows other active covers, the watchlist follows each expiry, and each named cover has a calendar download with a seven-day alert. Older terms retain their recorded whole-policy dates. Their individual cover dates are unknown until documented on a certificate.

**Resume an accepted upload.** A customer starts under **Policies → Add existing policy**. Once the certificate passes the reader, its draft appears under **Submission progress**. Form changes save to SQL. **Save progress** confirms the latest edit. After a connection loss, reopen the saved draft or open the submitted request shown there. A repeated submission uses the same request. If the file transfer stopped before acceptance, choose the file again. A marksheet is flagged before its bytes or a draft are saved.

**Manage company vehicles.** A customer chooses **Fleets → Create a fleet**. The creator manages the company. Use **Invite reviewer by email** for a colleague's verified sign-in address, then ask them to open **Fleets → Accept invitation**. To add a vehicle, submit it as its owner and choose **Share with fleet**. Select a reviewer for the pending request. Only its assigned fleet reviewer can approve, and the owner cannot review their own vehicle. The fleet view shows overdue and upcoming covers, open requests, assignments and who completed the last decision. Members can open company certificates. Personal vehicles continue to use the existing staff desk.

**Search the original wording.** Open **Preview certificate**, type a question such as “Where does my policy mention theft?” and choose **Find wording**. A result quotes text from the original page and highlights it. **Search remaining pages** continues after a match. Search can reach pages beyond the first three used for admission. English scan pages use OCR. If nothing matches, the screen reports that outcome. Read the surrounding text for exclusions and conditions.

## Measure the reader on real documents

1. Sign in using the existing staff email and open **AI evaluation**. Use documents you have permission to test and keep the originals privately. Keep rescans and copies of the same policy in the same set. Before tuning, reserve part of that set under **Set aside a private test document**. MotorLog stores a fingerprint to enforce the split.
2. Open **Start an evaluation**, give it a name and choose **Development documents** for tuning or **Held-out documents** for final measurement. The run takes a snapshot of the review model. Only reserved documents can enter a held-out run. Its files do not supply training examples.
3. Choose the actual document type before evaluation. For a genuine policy, enter the values you verified on the original. Leave an unknown field empty to exclude it from field scoring. Submit the private file. Evaluation reads it temporarily and stores the classification outcome and per-field counts. It creates no customer upload or policy.
4. Review the number of genuine policies rejected, marksheets accepted, other documents accepted, incorrect readings flagged, and total hints. Each document counts once per run. The results start empty. When ready, use **Publish aggregate counts** on a held-out run. Its public link includes totals and sample size. Files, policy values and customer names stay out of the report.

## Local Windows installation

The following steps run a separate local installation.

## 1. What to have ready

| Item | Why you need it |
| --- | --- |
| A Windows 11 PC with WSL 2 and Docker Desktop | Docker runs the web app, databases, OCR engine and PDF tools. A separate installation of Node, Python or MongoDB on Windows is unnecessary. |
| An internet connection | The first build downloads dependencies. Email delivery and the public recall search also use the internet. |
| An SMTP sender you control | Nodemailer uses this account to deliver the real one-time codes. |
| A customer mailbox and a different staff mailbox that you can open | You will use two browser sessions to watch a real approval. The sender may also serve as one of these mailboxes. |
| An insurer-issued certificate you are authorised to use | Use a readable English PDF, PNG or JPEG up to 6 MiB. To finish a renewal, you will also need the genuinely renewed certificate. |

**Install the Windows tools once.** If WSL is missing, open PowerShell as Administrator, run `wsl --install` and restart Windows. If WSL is already installed, run `wsl --update`. Install Docker Desktop for Windows, start it, and select the WSL 2 engine and Linux containers. Open a fresh regular PowerShell window and run the commands below. The first command should show both a client and a server. [Microsoft WSL installation](https://learn.microsoft.com/en-us/windows/wsl/install) · [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/)

```powershell
docker version
docker compose version
```

## 2. Create your folder and project files

Save `MotorLog-Updated.zip` in your Downloads folder. Paste these lines into **PowerShell**. The archive contains a top-level folder named `MotorLog`. Extraction creates every source file and its folders.

```powershell
New-Item -ItemType Directory -Force "$HOME\Projects" | Out-Null
Expand-Archive -LiteralPath "$HOME\Downloads\MotorLog-Updated.zip" -DestinationPath "$HOME\Projects"
Set-Location "$HOME\Projects\MotorLog"
Get-ChildItem
```

You should see `Setup.cmd`, `compose.yaml`, `Dockerfile`, `package.json` and the source folders. Open this folder in VS Code using **File → Open Folder**, or run `code .` if the command is installed. Use **Terminal → New Terminal** for the remaining PowerShell commands. If your Downloads folder is redirected to OneDrive, substitute the actual location of the ZIP in `Expand-Archive`.

## 3. Connect your real email sender

From the folder containing `compose.yaml`, run the setup wizard.

```powershell
.\Setup.cmd
```

| Prompt | What to enter |
| --- | --- |
| SMTP host | Your provider's SMTP hostname. Gmail uses `smtp.gmail.com`. |
| TLS port | `587` for STARTTLS or `465` for implicit TLS. Press Enter for 587. |
| SMTP username | The username your provider issued. With Gmail, enter the full email address. |
| Verified sender email | An address this account may send from. Press Enter to use the username if it is an email. |
| SMTP password | Your provider's SMTP credential. For an eligible Gmail account, use a Google app password after enabling 2-Step Verification. Typing is hidden. |

Google can restrict app passwords on managed accounts. A different SMTP account that supports password authentication and TLS works with the same wizard. [Google app passwords](https://support.google.com/accounts/answer/185833) · [Gmail SMTP settings](https://developers.google.com/workspace/gmail/imap/imap-smtp) · [Nodemailer SMTP](https://nodemailer.com/smtp/)

The wizard creates `.env` with random JWT and database secrets, and `secrets\smtp.json` with your sender settings. Keep both private. The SMTP file contains the credential in readable form. Both paths are excluded from Git and from the Docker build context. Running the wizard again updates the sender and preserves the existing database credentials.

## 4. Build, start and check the app

```powershell
docker compose up --build -d --wait
docker compose ps
docker compose exec app npm run doctor
```

Wait for both services to become healthy. The first build downloads the images and English OCR model. The doctor checks SQLite, MongoDB, the OCR/PDF tools and the SMTP connection, TLS and login. Actual receipt of an email is checked when you sign in.

Open **[http://localhost:8080](http://localhost:8080)** in Edge or Chrome. Use this exact hostname with the default settings. To see the database health response, visit [the health endpoint](http://localhost:8080/api/health). A ready app returns `{"status":"ready"}`.

## 5. Create the two real accounts

1. In the usual browser window, click **Create account**. Enter the customer's name and email, request a code, open the actual inbox, and enter the six digits. The empty policy desk confirms that registration succeeded.
2. In PowerShell, run the following command. Enter the staff member's name and **different** email address. Only an operator with local container access can provision staff.

   ```powershell
   docker compose exec app npm run staff
   ```

3. In an Edge InPrivate or Chrome Incognito window, open [MotorLog](http://localhost:8080), click **Sign in**, and verify the staff mailbox. You should see **Review desk**. Keep the two browser windows open side by side.

Each code expires after ten minutes. A new eligible code replaces the earlier one. Five incorrect attempts exhaust a code. Resending is available after one minute.

After verification, Express signs an eight-hour JWT and sets it in an HTTP-only cookie. Each protected request checks the signature, the active SQL session and the account's current role. Signing out revokes the SQL session.

## 6. Add the first policy and watch a live decision

| Who | Action | What you should see |
| --- | --- | --- |
| Customer | Click **Add existing policy** and upload the insurer-issued certificate. | The reader checks the document type and shows a preview with selectable extracted fields. |
| Customer | Compare registration, insurer, policy number, premium, start date and end date with the document. Correct or fill missing values. Tick the confirmation and submit. | The vehicle displays **Pending review**. It appears in the staff window automatically. |
| Staff | Open the vehicle and preview the submitted certificate. Check that it matches the customer, vehicle and entered details. Choose **Review for approval → Confirm approval**, or **Decline request** and enter the reason. | The customer sees the decision and reviewer. Approval adds the first recorded term. Decline preserves the reason and lets the customer resubmit. |
| Customer | For an approved vehicle, click **Request renewal**. | A new pending request appears. The previously recorded dates and premium remain visible during review. |
| Staff | Once the insurer issues the renewal, open the request and click **Add renewed certificate**. Upload that document, verify its terms and choose **Approve and record renewal**. | Both the original and renewed terms appear in history, with their actual premiums and files. |

If you have one genuine certificate, you can demonstrate everything through the pending renewal. Complete the final approval when the renewed certificate is available. The app records consecutive or later, non-overlapping, date-level terms for a vehicle. It accepts a gap after expiry. The on-screen **In term today** count compares approved dates using the Indian calendar day.

**What approval means.** Staff are recording a certificate already issued by an insurer. The app supports the online renewal request and approval workflow. Binding insurance, charging a customer or obtaining an Indian registration or insurer policy record by number would require a separate authorised provider integration.

## 7. Where the live data and AI come from

| Feature | Input and behaviour |
| --- | --- |
| Policy and renewal records | Values originate in your documents and confirmed forms. SQLite commits a staff decision, its audit event and any new term together. |
| Live dashboards | One Express process sends a server-sent event to the owner and signed-in staff after commit. React re-reads SQLite. Reconnecting triggers a fresh read, and a 30-second background refresh recovers missed updates. |
| ML document reading | A local pretrained Tesseract LSTM neural network recognises English text in images and scanned PDFs. Poppler locates words in embedded PDF text. The reader uses OCR for scanned pages and for pages whose text layer is insufficient. |
| Field suggestions | Python identifies labels, Indian registration formats, amounts and dates in the recognised text. Those extraction rules are distinct from the trained recognition model. An unreadable field stays blank for the user to fill. The reader runs inside the app container. The separate review-hint model learns from verified approvals in the policy database. |
| Public live data | **U.S. recalls** sends the make, model and model year you type to the official NHTSA API at search time. It displays the source response link and time checked. A provider failure displays an error. The lookup is optional and independent of the Indian policy workflow. |

The reader examines up to the first three pages. All pages are available for preview and download. If the policy details are later in a PDF, upload a readable copy with the insurer’s summary at the front. OCR can confuse characters such as O and 0. Follow the printed date order carefully. Numeric non-ISO suggestions use day/month/year. A clear photo of a policy summary lets you demonstrate actual neural inference on the first run. [Tesseract neural engine](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html) · [NHTSA dataset and API](https://www.nhtsa.gov/nhtsa-datasets-and-apis)

## 8. Learn the code from scratch

Open these files in the following order. If you prefer to type the project yourself, create a second empty folder in VS Code, use **New Folder** and **New File** for the paths below, and copy the full contents from the archive. Use the same folder names and file extensions. The working copy from step 2 can serve as a reference.

| Files | What you build there |
| --- | --- |
| `package.json`, `Dockerfile`, `compose.yaml`, `.dockerignore`, `.gitignore` | JavaScript dependencies, app image, persistent data volumes and files excluded from builds and Git. |
| `Setup.cmd`, `scripts/setup.ps1`, `ops/01-mongo.js` | Windows setup, generated secrets and a database user scoped to this application. |
| `server/schema.sql`, `server/database.mjs` | Tables, foreign keys, a unique open request per policy and transactions. |
| `server/config.mjs`, `server/validation.mjs` | Read settings and check email, dates, vehicle IDs and rupee amounts. |
| `server/otp-store.mjs`, `server/mail.mjs` | Generate, hash, email and consume one-time codes. |
| `server/policies.mjs`, `server/live.mjs` | Submit, review, renew, authorise file access, save history and notify browsers. |
| `worker/read_policy.py`, `server/documents.mjs` | Read actual files, run OCR and store certificates in MongoDB. Identical uploads by the same owner are reused. |
| `server/recalls.mjs`, `server/main.mjs` | Public recall lookup, Express routes, JWT cookies, role enforcement and application start. |
| `client/index.html`, `client/main.jsx`, `client/api.js` | React entry point, workspace, session state, live subscription and API requests. |
| `client/auth.jsx`, `client/certificate.jsx`, `client/policies.jsx`, `client/recalls.jsx`, `client/style.css` | Login, document reader, policy forms, staff review, history, recall search and responsive styling. |
| `scripts/build.mjs`, `scripts/staff.mjs`, `scripts/doctor.mjs` | Build the browser bundle, create staff accounts and diagnose the installation. |
| `tests/workflow.test.mjs` | Isolated regression checks for registration, code reuse, dates, access control, duplicate reviews, renewal and live notifications. They use a separate in-memory database. |

**Follow one button through the code.** In `client/policies.jsx`, `renew()` sends a POST to `/api/policies/:id/renewals`. In `server/main.mjs`, `auth` checks the JWT and its active SQL session. In `server/policies.mjs`, `requestRenewal()` checks the vehicle owner and inserts a pending request plus its audit event inside one transaction. After commit, `server/live.mjs` tells the right browsers to refresh.

**How the databases fit together**

| Store | Main relationships |
| --- | --- |
| SQLite `accounts` | One account owns many policies and sessions. Staff accounts can review requests. OTP challenges and send limits are stored separately. |
| SQLite `policies → requests → request_events` | One vehicle record can have many requests. Each submission and decision names the actor and time. A partial unique index permits one pending request per policy. |
| SQLite `terms` | Each approved request creates one term linked to its policy and request. Currency is stored in integer paise. Older terms remain queryable. |
| MongoDB `documents` | Each private saved document has an owner, original bytes, type, fingerprint and extraction result. SQL request/term rows reference its UUID. A document is saved before submission and stays available in **My documents** for retries. |

To see an actual SQL aggregation after submitting records, run this read-only query from PowerShell.

```powershell
docker compose exec app node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.env.SQL_PATH,{readOnly:true}); console.table(db.prepare('SELECT kind,status,COUNT(*) AS total FROM requests GROUP BY kind,status').all()); db.close();"
```

## 9. Restart, edit and troubleshoot

```powershell
docker compose stop
docker compose start --wait
docker compose exec app npm test
```

An ordinary stop/start keeps both databases. After editing source code, run `docker compose up --build -d --wait`. To change the SMTP sender, rerun `.\Setup.cmd`, then `docker compose up -d --force-recreate --wait app`. Keep the `policydata` and `documents` Docker volumes together with the matching private settings when backing up this installation.

| If you see this | Check this |
| --- | --- |
| `docker` unrecognised or unable to connect | Start Docker Desktop, use Linux containers and reopen PowerShell. Run `docker version`. |
| `no configuration file provided` | Navigate to the extracted `MotorLog` folder containing `compose.yaml`. |
| Port 8080 already in use | Edit only `APP_PORT` in `.env` to an available port such as `8081`. Run `docker compose up -d --wait`, then open `http://localhost:8081`. |
| The app asks you to open a particular origin | Use `http://localhost` and the configured port. Bookmarks using `127.0.0.1` use a different browser origin. |
| MongoDB or the app fails to start | Run `docker compose ps` and `docker compose logs --tail 70 mongo app`. If settings were moved, restore the original `.env` paired with the data volumes. |
| An OTP never arrives | Run the doctor. Confirm the sender is authorised, check spam, and check the account action. Brand-new customers use **Create account**. Existing customers and provisioned staff use **Sign in**. Wait 60 seconds for another code. |
| The document reader recognises little | Use a sharper, upright English summary page within the size limit. Confirm the printed values manually. |
| Two windows show the same person | Use a normal browser window for the customer and a private window or another browser for staff. Cookies are shared by tabs in the same browser profile. |
| NHTSA is unavailable | Retry the U.S. lookup later. Policy records and approvals come from the local databases. |

The Windows Compose configuration binds the portal to this computer. The included Render Blueprint provides a separate public HTTPS deployment on the free tier. The hosted app keeps policy records in Turso and documents in MongoDB Atlas, and sends OTPs over HTTPS.
