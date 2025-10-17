import 'dotenv/config';
import express from 'express';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import cron from 'node-cron';
import nodemailer from 'nodemailer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const port = Number(process.env.PORT || 3000);
const propertyId = process.env.GA_PROPERTY_ID;
const cronExpression = process.env.POLL_CRON || '*/5 * * * *';
const dataDir = path.join(__dirname, 'data');
const stateFile = path.join(dataDir, 'state.json');

if (!propertyId) {
  console.warn('GA_PROPERTY_ID is not set. Google Analytics polling will be skipped until it is provided.');
}

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const loadState = () => {
  try {
    const raw = fs.readFileSync(stateFile, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { lastNewUsers: null, lastRun: null };
  }
};

const saveState = (state) => {
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
};

let state = loadState();
let firstRun = state.lastNewUsers === null;

const clients = new Set();

const broadcast = (payload) => {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    res.write(data);
  }
};

const getCredentials = () => {
  const encoded = process.env.GA_CREDENTIALS_BASE64;
  if (encoded) {
    const json = Buffer.from(encoded, 'base64').toString('utf8');
    return JSON.parse(json);
  }
  return undefined;
};

let analyticsClient;
try {
  analyticsClient = new BetaAnalyticsDataClient({
    credentials: getCredentials(),
  });
} catch (err) {
  console.error('Failed to initialize Google Analytics client:', err.message);
}

const fetchNewUsers = async () => {
  if (!analyticsClient || !propertyId) {
    return null;
  }

  const [response] = await analyticsClient.runReport({
    property: `properties/${propertyId}`,
    metrics: [{ name: 'newUsers' }],
    dateRanges: [{ startDate: 'today', endDate: 'today' }],
  });

  const value = response?.rows?.[0]?.metricValues?.[0]?.value;
  return Number(value ?? 0);
};

const buildTransport = () => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;

  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS) {
    console.warn('SMTP credentials are missing. Email notifications are disabled until they are set.');
    return null;
  }

  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
  });
};

const mailTransport = buildTransport();

const sendEmail = async ({ total, delta }) => {
  if (!mailTransport) {
    return;
  }

  const from = process.env.EMAIL_FROM;
  const to = process.env.EMAIL_TO;

  if (!from || !to) {
    console.warn('EMAIL_FROM or EMAIL_TO not set. Skipping email send.');
    return;
  }

  const subject = `New Chrome extension user (+${delta})`;
  const text = [
    `You have ${total} new users today on your Chrome extension.`,
    '',
    `New users detected in this poll: ${delta}`,
    `Timestamp: ${new Date().toISOString()}`,
  ].join('\n');

  await mailTransport.sendMail({
    from,
    to,
    subject,
    text,
  });
};

const pollAnalytics = async () => {
  try {
    const newUsersToday = await fetchNewUsers();
    if (newUsersToday === null) {
      return;
    }

    if (state.lastNewUsers === null) {
      state.lastNewUsers = newUsersToday;
      state.lastRun = new Date().toISOString();
      saveState(state);
      firstRun = false;
      return;
    }

    const delta = newUsersToday - state.lastNewUsers;
    state.lastRun = new Date().toISOString();

    if (delta > 0) {
      state.lastNewUsers = newUsersToday;
      saveState(state);

      await sendEmail({ total: newUsersToday, delta });
      broadcast({
        type: 'new-user',
        total: newUsersToday,
        delta,
        at: state.lastRun,
      });
    } else if (firstRun) {
      // Prevent spam on cold starts if state file was lost.
      state.lastNewUsers = newUsersToday;
      saveState(state);
      firstRun = false;
    } else {
      saveState(state);
    }
  } catch (err) {
    console.error('Error while polling analytics:', err);
  }
};

const app = express();

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    lastRun: state.lastRun,
    lastNewUsers: state.lastNewUsers,
    cronExpression,
  });
});

app.get('/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.flushHeaders();
  res.write('retry: 15000\n\n');

  clients.add(res);
  req.on('close', () => {
    clients.delete(res);
  });
});

app.listen(port, () => {
  console.log(`Notifier listening on port ${port}`);
  console.log(`Polling Google Analytics with cron schedule "${cronExpression}"`);
});

cron.schedule(cronExpression, () => {
  pollAnalytics();
});

// Kick off immediately on boot.
pollAnalytics();
