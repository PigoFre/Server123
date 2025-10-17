# Extension User Notifier

Server that runs on Render (or any Node host) to watch your Chrome extension's Google Analytics property, email you when a new user appears, and optionally play a "ding" in an open browser tab.

## Features

- Polls the Google Analytics Data API (GA4) on a cron schedule (default: every 5 minutes).
- Sends an email for each positive change in `newUsers` for the current day.
- Streams events with Server-Sent Events so an open tab can play an audible ding inside the browser.

## Prerequisites

- Node.js 18+.
- A GA4 property connected to your Chrome extension.
- A Google service account with access to that property; download its JSON key.
- An SMTP account (SendGrid, Gmail, etc.).

## Setup

1. **Create environment variables**

   Copy `.env.example` to `.env`, then set:

   - `GA_PROPERTY_ID`: Numeric GA4 property ID.
   - `GA_CREDENTIALS_BASE64`: Base64-encode the JSON key for the service account (Render secret tip below).
   - SMTP settings and email sender/recipient.

   On macOS/Linux you can encode the credentials with:

   ```bash
   base64 -w0 service-account.json
   ```

   On Windows (PowerShell):

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("service-account.json"))
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Run locally**

   ```bash
   npm start
   ```

   Open http://localhost:3000 (serves `index.html` from the project root). Leave the tab open.

## Deploying to Render

1. Push this folder to a Git repository.
2. Either push to a repo *or* zip the project (everything inside the `SERVER` folder) and choose Manual Deploy > Web Service on Render to upload the archive.
3. Set the build & start commands:
   - Build command: `npm install`
   - Start command: `npm start`
4. Add the environment variables from `.env` as **Render Secrets**.
   - For `GA_CREDENTIALS_BASE64`, paste the base64 string directly.
5. Optional: attach a persistent disk if you want to keep the `data/state.json` file between deploys; otherwise the job re-seeds on start.

Render keeps your process running, so the cron job will continue to poll Google Analytics and send notifications.

## Notes

- The job compares the `newUsers` metric for **today**; if you need finer granularity, adjust the `dateRanges` call in `server.js`.
- For Gmail SMTP you must use an app password.
- The audible ding only plays in browsers connected to `/events`; the server itself cannot play sound in the Render environment.
