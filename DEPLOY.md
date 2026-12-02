# Deploying the ApexBooks API to LeafCloud

The API is committed in this folder. LeafCloud builds server apps from a Git repository,
so the only manual step is creating that repository.

## 1. Create the repository (30 seconds)

github.com/new → name `apexbooks-api` → **Private** → do not add a README → Create.

## 2. Push this folder

```powershell
cd api
git remote add origin https://github.com/<you>/apexbooks-api.git
git push -u origin main
```

## 3. Connect it in LeafCloud

LeafCloud builds the Dockerfile in this repo. In the dashboard, install the LeafCloud GitHub
app for that repository, then from this folder:

```powershell
leaf launch --name apexbooks-api --size nano --yes
```

## 4. Environment the app needs

Set these on the app (dashboard → app → environment, or `leaf launch` when prompted):

| Name | Value |
|---|---|
| `DATABASE_URL` | from `leaf db url apexbooks --show` |
| `APP_SECRET` | 48+ random characters — `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ALLOW_ORIGIN` | `https://apexbooks-finance.leafcloud.app` |
| `GOOGLE_CLIENT_ID` | your OAuth Web Client ID (needed for the Gmail button) |

Never commit `DATABASE_URL`, `APP_SECRET` or any key. `.gitignore` already blocks `.env*`.

## 5. Schema

Already applied to the `apexbooks` database. To re-apply after a change:

```powershell
$env:DATABASE_URL = (leaf db url apexbooks --show)
node api/migrate.mjs
```

## 6. Point the site at it

Set in `js/config.js`:

```js
apiUrl: 'https://<app>.leafcloud.app',
googleClientId: '<your-client-id>.apps.googleusercontent.com',
```

Then rebuild and deploy the static site (`leaf deploy dist --no-build`). Accounts then live on
the server, and the same email opens the same ledger in any browser.

## What is verified vs pending

Verified against the live database: signup, login, wrong password rejection, password change,
ledger PUT/GET round-trip, duplicate email 409, forged token 401, Google token verification
(against a stand-in for Google's validator).

Pending, because it needs the repository: the public deployment itself, and the site's Gmail
button wiring.
