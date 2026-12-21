# Personal Tools

A GitHub Pages dashboard for personal web apps. Running Ledger lives at `/running/` relative to the repository’s Pages URL. The dashboard and application files are public. Running Ledger loads its data after sign-in and stores the ledger in Supabase under the signed-in user’s ID.

## 1. Set up Supabase

1. Create a Supabase project. In **SQL Editor**, run the full [migration](supabase/migrations/202612210001_app_documents.sql) once. It creates `public.app_documents` with Row Level Security and grants private read, insert, and update access to each row’s owner.
2. In **Authentication → Sign In / Providers**, enable email/password and turn off **Allow new users to sign up** and **Allow anonymous sign-ins**. Leave unused providers disabled.
3. In **Authentication → Users**, choose **Add user → Create new user**. Enter your own email and a strong password. Select **Auto Confirm User** if offered so you can sign in immediately. Keep the password in your password manager.
4. In the project’s **Connect** dialog or **Settings → API Keys**, copy the project URL and publishable key (`sb_publishable_…`). Set both values in [shared/config.js](shared/config.js). The publishable key is intended for browser use. Keep the database password, secret keys and service-role keys out of the repository and frontend.
5. In **Authentication → URL Configuration**, set the Site URL to `https://davidemurari.github.io/personal-tools/` when deploying. The password login uses no redirect.

[Supabase Auth settings](https://supabase.com/docs/guides/auth/general-configuration) · [Managing users](https://supabase.com/docs/guides/auth/users) · [API keys](https://supabase.com/docs/guides/getting-started/api-keys) · [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 2. Preview and verify

Build and serve only the public files. Run these commands from the repository root.

```sh
preview_dir=$(mktemp -d)
sh scripts/build-pages.sh "$preview_dir/personal-tools"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$preview_dir"
```

Open [the local dashboard](http://127.0.0.1:8000/personal-tools/) and select **Running Ledger**. With placeholders, you’ll see a setup message. With your project URL and publishable key, sign in and confirm the ledger loads.

Run the automated checks with Node 22 or later. They use synthetic data, a local PostgreSQL test engine and intercepted Supabase responses in Chrome.

```sh
npm ci
npx playwright install chromium
npm test
```

To use an existing Chrome installation, set `LEDGER_CHROME` to its executable path when running `npm test`. The tests verify the SQL grants and policies separately from the browser flows. Before importing personal data, also verify the hosted project with disposable accounts or synthetic records. Sign in on two browsers, test a save and reload, confirm an unrelated account cannot see the first account’s data, and confirm the signed-out Data API rejects reads. Delete temporary accounts through the Supabase dashboard afterwards.

## 3. Publish after review

1. Check that `git check-ignore -v private-data/*` reports the ignore rule and that `git ls-files -- private-data` is empty. Review the staged diff and confirm that it contains only public source and synthetic tests.
2. After reviewing the changes, commit and push them. In **Settings → Pages**, select **GitHub Actions** as the source.
3. In **Actions → Deploy personal tools**, choose **Run workflow** from the reviewed branch. The workflow packages only the files on the allowlist in [scripts/build-pages.sh](scripts/build-pages.sh), then publishes the artifact.
4. Open `https://davidemurari.github.io/personal-tools/`. Verify desktop and phone sign-in, save a synthetic record, and check that it appears on the other device after returning to Running Ledger.

[GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## 4. Import your existing ledger

Sign in, then open **Settings & data → Import JSON backup**. Choose the backup from your local `private-data/` folder. Running Ledger validates the file and asks before replacing your current ledger. If you have already added data to the cloud, export a copy first. A restore replaces the whole ledger, so importing the same backup twice never appends duplicate sessions. Wait for **Saved to cloud** and open Running Ledger on the other device to check the import.

Legacy races at nominal 5K, 10K, half-marathon and marathon distances retain their former classification. Open **Fitness & races** and set the category for legacy races marked **Choose category** or correct any inferred category. Personal bests use the saved category and entered finish time.

## Day-to-day use

- Cloud saves run after changes. Opening or returning to the app checks for newer data. While a form has unsubmitted edits, refresh waits so your input stays visible.
- If another device saves first, **Use cloud copy** discards your device’s submitted changes after confirmation. **Keep this device’s copy** explicitly replaces the version involved in the conflict and checks again for newer changes. **Export backup** lets you save your copy before deciding.
- A failed save keeps the submitted changes in the open tab. Reconnect and retry, or export a JSON backup. Editing requires a connection. Changes awaiting a save are held in memory and can be lost if the browser or phone kills the tab. Check the save indicator before closing it. The browser stores your sign-in session and sign-out clears it and the displayed ledger.
- On iPhone, open Running Ledger in Safari and use **Share → Add to Home Screen**. In compatible Android browsers, use **Install app** or **Add to Home screen**. The manifest provides a standalone window and icon for online use. [Browser installation options](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Installing)

## Shared infrastructure

Each application gets one JSON document per user in `app_documents`, keyed by `(user_id, app_id)`. Updates compare and replace a version UUID in a single database statement. This model fits a personal ledger and has whole-document conflict resolution. A future app can use its own `app_id` and validation function with the shared authentication, database and synchronisation modules. Running Ledger keeps its original chart logic and its analysis limit of 520 weeks.
