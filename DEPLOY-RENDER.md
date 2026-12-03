# Update MotorLog on your existing free Render service

## Update from a GitHub Codespaces terminal

1. Double-click **MotorLog-Updated.zip** in Finder. Open the outer folder and locate **MotorLog-Update.bundle** beside the **MotorLog** source folder.
2. In the existing MotorLog GitHub Codespace, upload that one bundle into the repository folder containing **Dockerfile**. Open its browser terminal. The bundle contains the tested update based on the project's main branch.
3. Paste these commands together. They verify the bundle and push its commit to the existing repository's main branch. The push checks for newer conflicting history.

```bash
git fetch origin main &&
git bundle verify ./MotorLog-Update.bundle &&
git fetch ./MotorLog-Update.bundle refs/heads/motorlog-coverage-fleets &&
git push origin FETCH_HEAD:refs/heads/main
```

If GitHub protects main or reports a non-fast-forward update, fetch the bundle as above, push it to a feature branch with `git push origin FETCH_HEAD:refs/heads/motorlog-coverage-fleets`, and open a pull request into main. Review and merge it in GitHub. Your existing service deploys the connected branch. In Render, open **Events** to check the commit. If automatic deploys are off, use **Manual Deploy → Deploy latest commit**.

## Deploy from a Mac browser

1. In Finder, double-click **MotorLog-Updated.zip** and open the extracted **MotorLog** folder. You should see **Dockerfile**, **render.yaml**, **package.json**, **package-lock.json**, and folders including **client**, **server** and **worker**.
2. Open your current Render web service. Its **Settings** show the connected GitHub repository, branch and any configured root directory. Open that branch on GitHub and navigate to the folder where the current MotorLog **Dockerfile** lives.
3. Choose **Add file → Upload files**. Drag the **contents inside MotorLog** onto the upload area. On the upload screen, check that the paths match the existing ones, for example **server/main.mjs** and **client/main.jsx**. Commit the changes to the connected branch. If the branch requires a pull request, commit to a branch and merge the pull request in GitHub. [GitHub browser uploads](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository)
4. Open the existing service’s **Events** page in Render and look for that commit. With auto-deploy enabled, the build starts after the commit reaches the linked branch. Otherwise choose **Manual Deploy → Deploy latest commit**. Wait for **Live** and open your normal MotorLog URL. [Render deployments](https://render.com/docs/deploys)
5. Sign in with your usual customer or staff email. **My documents** opens your existing uploads, and **Expiry watchlist** uses your recorded terms. To check the reported issue, try a marksheet under **Add existing policy**. The warning should appear before the file is saved. A genuine policy lets you select a field and see its location on the page.

This update uses the service’s current free Docker configuration, OTP sender, signing key, staff email, Turso database and MongoDB Atlas collection. The first start adds SQL tables and indexes, updates the old end-date constraint for separate covers, and permits a MongoDB collection for searchable certificate pages. Existing records are upgraded in place. The deployment needs no new environment variables or paid services.

## First-time installation reference

The following reference is for setting up a separate installation from scratch.

<details>
<summary>First-time Render setup</summary>

## 1. Put the project on GitHub

1. In Windows File Explorer, right-click `MotorLog-Updated.zip` and choose **Extract All**. Open the inner **MotorLog** folder. You should see `render.yaml` alongside `Dockerfile` and `package.json`.
2. Sign into GitHub and create an empty **private** repository named `motorlog-interview`. Leave its optional README, license and .gitignore unchecked. [Create a GitHub repository](https://github.com/new)
3. On the empty repository page, click **uploading an existing file**. Drag the **contents** of the extracted MotorLog folder onto the page. Include the source folders, configuration files and the supplied `.gitignore` and `.dockerignore`. Commit the upload. Use the fresh archive so that private `.env` and `secrets` files from a Windows setup are never uploaded. GitHub's browser uploader directly uploads the selected files.
4. At the top level on GitHub, confirm you see `render.yaml`, `Dockerfile`, `package.json`, `server` and `deploy`. If everything sits under a single MotorLog directory, use `MotorLog/render.yaml` as the Blueprint path **and** add `rootDir: MotorLog` to the service entry in that YAML. The simplest setup places the files at the repository root.

If GitHub's browser uploader skips hidden files, create the two ignore files on GitHub with **Add file → Create new file**, copying the originals from the extracted folder. A private repository can power a public Render URL. People who open your demo do not need access to your source.

## 2. Create the two free databases

| Where | Steps | Private value for Render |
| --- | --- | --- |
| **Turso Cloud Free** | Create a database named `motorlog`. Choose a nearby location if offered. Open its database details and copy the libSQL URL. Create a **database authentication token with write access**. The app creates its tables automatically. | `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` |
| **MongoDB Atlas Free (M0)** | Create an M0 cluster. Create a database user with read and write access to the `motorlog` database. Choose **Connect → Drivers → Node.js**, copy the `mongodb+srv://` URI and fill in the database user's password. Percent-encode reserved characters in the username/password, or use an alphanumeric generated password. | `MONGO_URI` |

Turso stores accounts, OTP challenges, sessions, policy terms and review history. Atlas stores uploaded certificates and their OCR results. Use free-tier accounts for this demo. Keep the provider credentials in their dashboards or your password manager. Only the Render service needs them. [Turso dashboard](https://app.turso.tech/) · [Turso pricing](https://turso.tech/pricing) · [MongoDB Atlas](https://cloud.mongodb.com/) · [Atlas free-cluster guide](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/)

The Atlas connection also needs Render’s outbound IP ranges. You will add those in step 4 as soon as Render creates your service. If you use the Turso CLI, `turso db show motorlog --url` and `turso db tokens create motorlog` give the two Turso values. [Turso database tokens](https://docs.turso.tech/cli/db/tokens/create)

## 3. Set up real OTP email with your Gmail account

Render Free blocks the SMTP ports used by the Windows version. The hosted app uses a small signed HTTPS request to your Google Apps Script. Google sends the verification email from the account that owns the script. This works with your personal Gmail account without buying a domain. A school account may restrict publishing web apps. [Render Free limits](https://render.com/docs/free) · [Apps Script web apps](https://developers.google.com/apps-script/guides/web)

1. Open **New project** in Google Apps Script. Replace the contents of its `Code.gs` with the complete code from `deploy/google-mail/Code.gs` in the ZIP. Save the project. [Google Apps Script](https://script.google.com/)
2. Select `setupMotorLog` in the function dropdown and click **Run** once. Review and grant the permission to send email from your own account. Setup creates a random secret.
3. Open **Project Settings → Script properties** and copy `MAIL_RELAY_SECRET`. Keep it private.
4. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**, which allows Render to contact the script. Click **Deploy** and copy the web app URL ending in `/exec`. This is `MAIL_RELAY_URL`.
5. Keep the script URL for Render. The link for interviewers is the Render URL from step 5 below. The script checks the signature and timestamp before sending an OTP and limits the email content to the login-code template.

Google lists a quota of 100 email recipients per day for consumer accounts, shared with that account’s other Apps Script use. Two sign-ins use two recipient sends. Update an existing script deployment to a new version after changing its source. [Google mail quotas](https://developers.google.com/apps-script/guides/services/quotas)

## 4. Deploy the free web service

1. In Render choose a free **Hobby** workspace, then **New → Blueprint**. Connect GitHub, grant access to the `motorlog-interview` repository and select it. Give the Blueprint a name. [Open Render](https://dashboard.render.com/) · [Blueprint setup](https://render.com/docs/infrastructure-as-code)
2. Confirm the preview shows **one Free web service** with no paid disk or managed database. The supplied `render.yaml` selects `plan: free`. Render provisions one Docker container for the React site, Express server and Python/Tesseract reader.
3. When Render requests the values marked `sync: false`, fill the six entries below. Put each secret directly into Render’s environment form. Choose **Deploy Blueprint** or **Apply**. Render supplies the public hostname and generates the JWT signing key automatically.

| Render field | What to paste |
| --- | --- |
| `TURSO_DATABASE_URL` | The database URL starting with `libsql://`. |
| `TURSO_AUTH_TOKEN` | The database token allowed to create tables, read and write records. |
| `MONGO_URI` | The full Atlas driver URI with the database user and its real password. |
| `MAIL_RELAY_URL` | The deployed Google Apps Script URL ending in `/exec`. |
| `MAIL_RELAY_SECRET` | The 64-character value in your script properties. |
| `STAFF_EMAIL` | A real mailbox you control for the staff reviewer. Use a different mailbox for your customer account. |

4. Open the newly created **web service → Connect → Outbound**. Copy all listed IP ranges. In Atlas, open your project’s **Network Access / IP Access List** and add each range. Wait until the entries are active. If the first deployment failed while access was being set up, use **Manual Deploy → Deploy latest commit** on Render. [Render outbound IP ranges](https://render.com/docs/outbound-ip-addresses) · [Atlas access lists](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
5. Wait for the web service to show **Live**. This can take several minutes on the first Docker build. Click the HTTPS address at the top of the **web service** page. Use that exact origin for sign-in. To check both cloud databases, open `/api/health` after that address. A working deployment responds with `{"status":"ready"}`.

The free service uses included monthly usage. With no payment method on the workspace, Render describes suspending free services or pausing new builds when applicable limits are reached. The provider may request account verification. Review the displayed plan before deploying. [Render's free usage rules](https://render.com/docs/free)

## 5. Verify it from a second device and share it

1. On a phone using mobile data or on a different PC, open the actual `https://…onrender.com` web service URL from your dashboard. Visitors only need a browser and an email inbox.
2. In a normal browser, choose **Create account** with your customer email. Enter the OTP that arrives in that inbox. Upload a real certificate you have permission to use, check its extracted fields and click **Submit for review**. A copy with sensitive personal details redacted can be used for your interview.
3. In a private browser window, choose **Sign in** using `STAFF_EMAIL`. Enter its own OTP and approve the request. The original browser should update without a manual refresh. Personal submissions are visible to their owner and authorised staff. Company records are visible to the vehicle owner and members of its fleet.
4. Share the working **Render HTTPS URL** with your interviewer. The service can sleep after 15 idle minutes and may take around a minute to wake up. Open it a few minutes before the interview. Your Windows PC can stay off. [Render spin-down behaviour](https://render.com/docs/free)

The hosted staff account is provisioned at startup, so setup works on Render Free without an interactive server shell. A renewal approval still requires a new insurer-issued certificate. Existing local data is separate from this hosted database.

## Quick fixes

| Symptom | Action |
| --- | --- |
| Blueprint file missing | Confirm `render.yaml` is in the root of the selected branch. |
| Health stays red or deployment exits | Check the Render logs. Recheck the Turso database token, Atlas database credentials and the Atlas IP access list. An idle Atlas Free cluster can be resumed from Atlas. |
| Login reports mail delivery failed | Check that the relay uses `/exec`, accepts **Anyone**, executes as you and shares the exact secret with Render. Review the script's mail quota and its execution history. Once fixed, wait one minute and request a fresh code. |
| Staff sees no code | Use **Sign in** with the exact provisioned `STAFF_EMAIL`. Brand-new customers use **Create account**. Check spam and the latest OTP. |
| Sign-in says to use another origin | Open Render's displayed HTTPS address. If you manually set `PUBLIC_ORIGIN`, remove an old localhost value or set it to the exact HTTPS origin. |
| You demo again after a long break | Visit `/api/health` and do one real login in advance. Resume an inactive database in its provider dashboard if needed. |

The tests run offline using isolated records and a mail-relay test harness. Real email delivery, cloud credentials and the public URL are verified by the steps above.

</details>
