// Renders the two README images from invented postings (test/fixtures/showcase.json)
// with the radar's own page builder and Telegram formatter. Reads no database and
// sends nothing.
//
//   npm run showcase     needs Chrome; another path goes in CHROME
//
// The job list is the real page. The Telegram picture is a rebuilt chat view
// around the real message text.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderJobsPage } from '../src/lib/jobs-page.js';
import { formatInstant } from '../src/lib/telegram.js';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const { generated_at: generatedAt, jobs, instant } = JSON.parse(readFileSync('test/fixtures/showcase.json', 'utf8'));

// The first posting's reason is unfolded, as after a click; always the light colours, whatever the computer uses.
const list = renderJobsPage(jobs, { generatedAt }).replace('<details>', '<details open>').replace('color-scheme:light dark', 'color-scheme:light');
const { text } = formatInstant({ jobs: instant.map((id) => jobs.find((job) => job.job_id === id)) });
const chat = `<!DOCTYPE html><html lang="de"><meta charset="utf-8"><style>
body{margin:0;padding:20px;background:#d5e3dc;font:15px/1.45 system-ui,sans-serif;color:#10201c}
div{background:#fff;border-radius:4px 14px 14px 14px;padding:12px 16px;white-space:pre-wrap;box-shadow:0 1px 2px #0003}
a{color:#1a6fb0;text-decoration:none}
</style><div>${text}</div></html>`;

const work = mkdtempSync(join(tmpdir(), 'job-radar-showcase-'));
try {
  mkdirSync('guide/images', { recursive: true });
  for (const [name, html, size] of [['job-list', list, '1280,885'], ['telegram-report', chat, '520,478']]) {
    const page = join(work, `${name}.html`);
    writeFileSync(page, html);
    // Its own profile folder, so a running Chrome is not touched.
    execFileSync(CHROME, ['--headless=new', '--hide-scrollbars', '--force-device-scale-factor=2', `--user-data-dir=${join(work, 'profile')}`,
      `--window-size=${size}`, `--screenshot=${resolve(`guide/images/${name}.png`)}`, pathToFileURL(page).href], { stdio: 'ignore', timeout: 60000 });
    console.log(`guide/images/${name}.png`);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
