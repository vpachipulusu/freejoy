#!/usr/bin/env node
/**
 * Awin advertiser shortlist (read-only).
 *
 * Opens the Awin advertiser directory in a real browser window, walks the "Not Joined" pages, reads the
 * table and scores every advertiser against Freejoy's rules of thumb (green payment status, a healthy
 * approval rate, quick payment, a name that fits a freebie site). It writes a CSV and a JSON shortlist.
 *
 * What it never does:
 *   - It never types a password or any credential. You sign in yourself in the window it opens; the
 *     session is kept in a browser profile outside the repository, so later runs skip the sign-in.
 *   - It never presses "Join" (or anything that looks like it). Applying to a programme accepts that
 *     advertiser's terms, so that stays a human decision. `safeClick` refuses such controls.
 *
 * Run from nextjs-frontend/:
 *   node scripts/awin-advertiser-shortlist.mjs
 *   node scripts/awin-advertiser-shortlist.mjs --max-pages 60 --sectors "Retail & Shopping"
 *   node scripts/awin-advertiser-shortlist.mjs --manual        # set the filters yourself, then press Enter
 *
 * Options (all optional):
 *   --url <url>          Directory page to start from (default: the Not Joined tab of --publisher).
 *   --publisher <id>     Awin publisher id used to build the default URL (default: AWIN_PUBLISHER_ID or 3149655).
 *   --region <name>      Region checkbox to tick (default: "United Kingdom"). Pass "" to skip.
 *   --sectors <a,b>      Sector checkboxes to tick, comma separated (default: "Retail & Shopping"). "" to skip.
 *   --max-pages <n>      Stop after this many result pages (default: 40).
 *   --delay-ms <n>       Pause between pages, to be polite to Awin (default: 1500).
 *   --out <dir>          Output folder (default: test-results/awin-shortlist).
 *   --profile <dir>      Browser profile folder (default: ~/.freejoy/awin-browser-profile).
 *   --manual             Do not touch the filters; wait for you to set them and press Enter.
 *   --headless           No window. Only useful with an already signed-in profile or a local test page.
 *
 * Unverified: the selectors were written from a screenshot of the directory, not from the signed-in page.
 * The table is read by its column headings, so a restyle should not break it; the filter ticking is best
 * effort and reports what it could not find (use --manual then).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const DEFAULT_PUBLISHER = '3149655';
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
const TABLE_TIMEOUT_MS = 30 * 1000;
const FORBIDDEN_CONTROL = /\b(join|apply|accept|invite|leave|suspend)\b/i;

/** Names that suggest a freebie, sample, trial or gift-with-order fit. Crude: it only sees the name. */
const FIT_WORDS = [
  'sample', 'free', 'trial', 'gift', 'box', 'club', 'beauty', 'skin', 'hair', 'cosmetic', 'fragrance',
  'perfume', 'makeup', 'coffee', 'tea', 'snack', 'food', 'drink', 'meal', 'vitamin', 'wellness', 'pet',
  'dog', 'cat', 'baby', 'kids', 'toy', 'book', 'magazine', 'audio', 'stream', 'photo', 'print', 'garden',
  'razor', 'shave', 'candle', 'chocolate', 'sweet', 'wine', 'beer', 'craft',
];

/** Names to leave for later: nothing free, or sectors with extra advertising rules. */
const SKIP_WORDS = [
  'insurance', 'insure', 'loan', 'credit', 'mortgage', 'finance', 'bank', 'invest', 'trading', 'crypto',
  'casino', 'bet', 'bingo', 'poker', 'lottery', 'will ', 'wills', 'legal', 'doctor', 'pharmacy', 'clinic',
  'golf', 'lighting', 'furniture', 'luxury', 'luxe', 'jewel', 'watch', 'vape', 'cbd',
];

function parseArgs(argv) {
  const options = {
    url: '',
    publisher: process.env.AWIN_PUBLISHER_ID || DEFAULT_PUBLISHER,
    region: 'United Kingdom',
    sectors: 'Retail & Shopping',
    'max-pages': '40',
    'delay-ms': '1500',
    out: path.join('test-results', 'awin-shortlist'),
    profile: path.join(os.homedir(), '.freejoy', 'awin-browser-profile'),
    manual: false,
    headless: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !(name in options)) {
      throw new Error(`Unknown option: ${argv[i]}`);
    }
    if (typeof options[name] === 'boolean') {
      options[name] = true;
    } else {
      options[name] = argv[i + 1] ?? '';
      i += 1;
    }
  }
  if (!/^\d+$/.test(options.publisher)) throw new Error('--publisher must be a number');
  const maxPages = Number(options['max-pages']);
  const delayMs = Number(options['delay-ms']);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error('--max-pages must be 1 or more');
  if (!Number.isInteger(delayMs) || delayMs < 0) throw new Error('--delay-ms must be 0 or more');
  return {
    ...options,
    maxPages,
    delayMs,
    url:
      options.url ||
      `https://ui.awin.com/awin/affiliate/${options.publisher}/merchant-directory/index/tab/notJoined/page/1`,
    sectorList: options.sectors
      .split(',')
      .map((sector) => sector.trim())
      .filter(Boolean),
  };
}

/** Clicks a control only when its text cannot be a programme action such as "Join". */
async function safeClick(locator) {
  const text = ((await locator.innerText().catch(() => '')) || '').trim();
  const label = (await locator.getAttribute('aria-label').catch(() => null)) || '';
  if (FORBIDDEN_CONTROL.test(`${text} ${label}`)) {
    throw new Error(`Refusing to click "${text || label}": this script is read-only`);
  }
  await locator.click();
}

function directoryTable(page) {
  return page.locator('table').filter({ hasText: 'Advertiser' }).first();
}

async function waitForDirectory(page) {
  const table = directoryTable(page);
  try {
    await table.waitFor({ state: 'visible', timeout: TABLE_TIMEOUT_MS });
    return;
  } catch {
    console.log('\nThe advertiser table is not showing yet.');
    console.log('If Awin is asking you to sign in, do that in the browser window now.');
    console.log('This script never types your details. Waiting up to 10 minutes...\n');
  }
  await table.waitFor({ state: 'visible', timeout: SIGN_IN_TIMEOUT_MS });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Ticks one filter checkbox by its visible label. Returns true when it found and ticked it. */
async function tickFilter(page, labelText) {
  const byRole = page.getByRole('checkbox', { name: labelText, exact: true }).first();
  if (await byRole.count()) {
    if (!(await byRole.isChecked().catch(() => false))) await safeClick(byRole);
    return true;
  }
  const exactLabel = new RegExp(`^\\s*${escapeRegExp(labelText)}\\s*$`);
  const label = page.locator('label').filter({ hasText: exactLabel }).first();
  if (await label.count()) {
    await label.scrollIntoViewIfNeeded();
    await safeClick(label);
    return true;
  }
  return false;
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await directoryTable(page).waitFor({ state: 'visible', timeout: TABLE_TIMEOUT_MS });
}

async function applyFilters(page, options) {
  const wanted = [options.region, ...options.sectorList].filter(Boolean);
  for (const labelText of wanted) {
    const done = await tickFilter(page, labelText).catch((error) => {
      console.warn(`  filter "${labelText}": ${error.message}`);
      return false;
    });
    console.log(done ? `  filter ticked: ${labelText}` : `  filter NOT found: ${labelText} (use --manual)`);
    if (done) await settle(page);
  }
}

/** Reads the visible table into plain rows, keyed by column heading. Runs inside the page. */
function readTableInPage() {
  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
  const table = [...document.querySelectorAll('table')].find((t) => /Advertiser/.test(t.innerText));
  if (!table) return [];
  const headerCells = [...table.querySelectorAll('thead th, thead td')];
  const firstRowCells = headerCells.length ? headerCells : [...(table.rows[0]?.cells ?? [])];
  const headers = firstRowCells.map((cell) => clean(cell.innerText));

  const dotOf = (cell) => {
    const hints = [];
    let colour = '';
    for (const el of cell.querySelectorAll('*')) {
      hints.push(el.getAttribute('title'), el.getAttribute('aria-label'), el.getAttribute('class'));
      const style = getComputedStyle(el);
      const painted = [style.backgroundColor, style.fill].find(
        (value) => value && !/rgba\(0, 0, 0, 0\)|transparent|none/.test(value)
      );
      const box = el.getBoundingClientRect();
      if (painted && box.width > 0 && box.width <= 40 && !colour) colour = painted;
    }
    return { colour, hints: clean(hints.filter(Boolean).join(' ')) };
  };

  const bodyRows = table.tBodies.length
    ? [...table.tBodies].flatMap((body) => [...body.rows])
    : [...table.rows].slice(1);
  return bodyRows
    .map((row) => {
      const cells = [...row.cells];
      const record = {};
      headers.forEach((header, index) => {
        const cell = cells[index];
        if (!cell || !header) return;
        const text = clean(cell.innerText);
        record[header] = text || dotOf(cell);
      });
      const link = row.querySelector('a[href]');
      record.profileUrl = link ? link.href : '';
      return record;
    })
    .filter((record) => typeof record.Advertiser === 'string' && record.Advertiser);
}

function numberFrom(value) {
  if (typeof value !== 'string') return null;
  const match = value.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/** green | amber | red | unknown, from a status dot's title or class hints, else its colour. */
export function statusFrom(value) {
  if (typeof value === 'string') return value.toLowerCase() || 'unknown';
  if (!value) return 'unknown';
  const hints = value.hints.toLowerCase();
  if (/green|success|positive|good/.test(hints)) return 'green';
  if (/amber|orange|yellow|warning/.test(hints)) return 'amber';
  if (/\bred\b|danger|error|negative/.test(hints)) return 'red';
  const rgb = (value.colour.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
  if (rgb.length < 3) return 'unknown';
  const [r, g, b] = rgb;
  if (g > r * 1.15 && g > b) return 'green';
  if (r > 170 && g > 90 && g < 215 && b < 130) return 'amber';
  if (r > g * 1.6 && r > b * 1.6) return 'red';
  return 'unknown';
}

function column(record, pattern) {
  const key = Object.keys(record).find((name) => pattern.test(name));
  return key ? record[key] : undefined;
}

function textColumn(record, pattern) {
  const value = column(record, pattern);
  return typeof value === 'string' ? value : '';
}

function toAdvertiser(record) {
  return {
    advertiser: record.Advertiser,
    conversionRate: numberFrom(column(record, /conversion/i)),
    approvalRate: numberFrom(column(record, /approval/i)),
    epc: numberFrom(column(record, /^epc/i)),
    paymentStatus: statusFrom(column(record, /payment status/i)),
    avgPaymentDays: numberFrom(column(record, /payment time/i)),
    productFeed: textColumn(record, /product feed/i),
    launchDate: textColumn(record, /launch/i),
    linkStatus: statusFrom(column(record, /link status/i)),
    profileUrl: record.profileUrl,
  };
}

/** Scores one advertiser. Pure, so the rules are easy to read and change. */
export function assess(advertiser) {
  const reasons = [];
  let score = 0;
  const add = (points, reason) => {
    score += points;
    reasons.push(`${points > 0 ? '+' : ''}${points} ${reason}`);
  };
  const name = ` ${advertiser.advertiser.toLowerCase()} `;

  if (advertiser.paymentStatus === 'green') add(3, 'payment status green');
  if (advertiser.paymentStatus === 'red') add(-3, 'payment status red');
  if (advertiser.approvalRate !== null) {
    if (advertiser.approvalRate >= 60) add(2, `approval ${advertiser.approvalRate}%`);
    else if (advertiser.approvalRate >= 40) add(1, `approval ${advertiser.approvalRate}%`);
    else add(-1, `approval only ${advertiser.approvalRate}%`);
  }
  if (advertiser.avgPaymentDays !== null) {
    if (advertiser.avgPaymentDays <= 60) add(1, `pays in ${advertiser.avgPaymentDays} days`);
    else if (advertiser.avgPaymentDays > 90) add(-1, `pays in ${advertiser.avgPaymentDays} days`);
  }
  if (advertiser.epc !== null && advertiser.epc > 0) add(1, 'has earnings per click');
  if (advertiser.conversionRate !== null && advertiser.conversionRate > 0) add(1, 'has conversions');
  if (advertiser.linkStatus === 'green') add(1, 'links live');

  const fit = FIT_WORDS.find((word) => name.includes(word));
  if (fit) add(2, `name fits ("${fit}")`);
  const skip = SKIP_WORDS.find((word) => name.includes(word));
  if (skip) reasons.push(`skip word "${skip.trim()}"`);

  let verdict = 'skip';
  if (!skip && score >= 5) verdict = 'shortlist';
  else if (!skip && score >= 3) verdict = 'maybe';
  return { ...advertiser, verdict, score, reasons: reasons.join('; ') };
}

async function goToNextPage(page) {
  const next = page
    .getByRole('link', { name: /^next\b/i })
    .or(page.getByRole('button', { name: /^next\b/i }))
    .first();
  if (!(await next.count())) return false;
  const disabled =
    (await next.isDisabled().catch(() => false)) ||
    (await next.getAttribute('aria-disabled').catch(() => null)) === 'true' ||
    /disabled/.test((await next.getAttribute('class').catch(() => '')) || '');
  if (disabled) return false;
  await safeClick(next);
  await settle(page);
  return true;
}

async function collect(page, options) {
  const seen = new Map();
  let previousNames = '';
  for (let pageNumber = 1; pageNumber <= options.maxPages; pageNumber += 1) {
    const records = await page.evaluate(readTableInPage);
    const names = records.map((record) => record.Advertiser).join('|');
    if (!records.length || names === previousNames) break;
    previousNames = names;
    for (const record of records) seen.set(record.Advertiser, toAdvertiser(record));
    console.log(`  page ${pageNumber}: ${records.length} rows (${seen.size} advertisers so far)`);
    if (pageNumber === options.maxPages) break;
    await page.waitForTimeout(options.delayMs);
    if (!(await goToNextPage(page))) break;
  }
  return [...seen.values()];
}

const CSV_COLUMNS = [
  'verdict', 'score', 'advertiser', 'reasons', 'paymentStatus', 'approvalRate', 'avgPaymentDays', 'epc',
  'conversionRate', 'linkStatus', 'productFeed', 'launchDate', 'profileUrl',
];

function toCsv(rows) {
  const cell = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    // Page text must never run as a spreadsheet formula; numbers the script computed are left alone.
    const safe = typeof value === 'string' && /^[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = rows.map((row) => CSV_COLUMNS.map((name) => cell(row[name])).join(','));
  return [CSV_COLUMNS.join(','), ...lines].join('\r\n');
}

function writeResults(rows, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const csvPath = path.join(outDir, 'shortlist.csv');
  const jsonPath = path.join(outDir, 'shortlist.json');
  const json = { generatedAt: new Date().toISOString(), rows };
  fs.writeFileSync(csvPath, `﻿${toCsv(rows)}\r\n`, 'utf8');
  fs.writeFileSync(jsonPath, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
  return { csvPath, jsonPath };
}

const VERDICT_ORDER = { shortlist: 0, maybe: 1, skip: 2 };

function rank(advertisers) {
  return advertisers
    .map(assess)
    .sort(
      (a, b) =>
        VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
        b.score - a.score ||
        a.advertiser.localeCompare(b.advertiser)
    );
}

function report(rows, files) {
  const count = (verdict) => rows.filter((row) => row.verdict === verdict).length;
  console.log(
    `\n${rows.length} advertisers read: ${count('shortlist')} shortlist, ${count('maybe')} maybe, ${count('skip')} skip.`
  );
  console.table(
    rows.slice(0, 25).map(({ verdict, score, advertiser, paymentStatus, approvalRate }) => ({
      verdict,
      score,
      advertiser,
      paymentStatus,
      approvalRate,
    }))
  );
  console.log(`CSV:  ${path.resolve(files.csvPath)}\nJSON: ${path.resolve(files.jsonPath)}`);
  console.log('Nothing was joined. Open each shortlisted profile, read its terms, then press Join yourself.');
}

async function waitForManualFilters(page) {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  await prompt.question('Set the filters in the browser window, then press Enter here... ');
  prompt.close();
  await settle(page);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  fs.mkdirSync(options.profile, { recursive: true });
  const context = await chromium.launchPersistentContext(options.profile, {
    headless: options.headless,
    viewport: { width: 1500, height: 950 },
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(options.url, { waitUntil: 'domcontentloaded' });
    await waitForDirectory(page);

    if (options.manual) {
      await waitForManualFilters(page);
    } else {
      console.log('Applying filters:');
      await applyFilters(page, options);
    }

    console.log('Reading the directory:');
    const rows = rank(await collect(page, options));
    report(rows, writeResults(rows, options.out));
  } finally {
    await context.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`\nFailed: ${error.message}`);
    process.exitCode = 1;
  });
}
