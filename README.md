# ကိုထက် ငွေစာရင်း (kohtet-finance)

Personal finance APK, Stage 1: income/expense, wallets, categories,
transfers+fee, monthly summary, PIN+fingerprint, auto daily local
backup snapshot + JSON export/import, in-app updater. Offline-first
Expo/SQLite, integer kyat, derived balances. Package `com.kohtet.finance`.
Data layer is multi-user-ready (`owner_id` on every record; solo UI now).

## Owner steps (first release)

1. Create GitHub repo `Naythuya22/kohtet-finance` (private recommended).
2. Create YOUR keystore once (WSL/laptop), keep file + password backed up
   in two places — losing it breaks in-place updates forever:
   ```
   keytool -genkeypair -v -keystore finance-release.keystore -alias finance -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 finance-release.keystore > keystore-base64.txt
   ```
   NEVER commit the keystore (`.gitignore` already blocks `*.keystore`).
3. Repo Settings → Secrets and variables → Actions → add 4 secrets
   (same names as nyi-launcher):
   `KEYSTORE_BASE64` (file contents), `KEYSTORE_PASSWORD`,
   `KEY_ALIAS` (= `finance`), `KEY_PASSWORD`.
4. Push + tag:
   ```
   git init && git add -A && git commit -m "Stage 1 v0.1.0"
   git remote add origin https://github.com/Naythuya22/kohtet-finance.git
   git branch -M main && git push -u origin main
   git tag v0.1.0 && git push --tags
   ```
5. GitHub Actions builds, tests, publishes Release
   (`kohtet-finance.apk` + `version.json`). Install APK on phone,
   set PIN, enter opening balances. Later updates: Settings →
   Update စစ်မည် inside the app (never uninstall).

## Develop
```
npm install
npm test          # unit tests (parser/balance/transfer/summary/updater)
npx tsc --noEmit  # typecheck
npx expo lint
```
Expo SDK 58 — read versioned docs before touching Expo APIs (AGENTS.md).
Icon is a placeholder copied from koncar; replace `assets/icon.png`.
