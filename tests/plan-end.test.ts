import { test, expect, mock, beforeAll, afterAll, beforeEach } from 'bun:test';

// A robot or news trade works only while its owner's plan runs (1 Jan 2027).
// Nothing here reaches a broker, a database or EMC's website: all three are faked.
process.env.API2TRADE_BASE_URL = 'https://api2trade.test';
process.env.API2TRADE_API_KEY = 'test-key';
process.env.EMC_AUTH_BASE_URL = 'https://emc.test/admin';
process.env.TESTFLIGHT_PERSIST = '1';
process.env.NEWS_PERSIST = '1';

const rows = new Map<string, string>();
mock.module('@/app/api/_db', () => ({
  getPool: async () => ({
    query: async (sql: string, args: any[] = []) => {
      if (sql.startsWith('SELECT uuid')) return [[...rows].map(([uuid, data]) => ({ uuid, data }))];
      if (sql.startsWith('SELECT id')) return [[]];
      if (sql.startsWith('INSERT INTO emc_testflights_2')) rows.set(args[0], args[1]);
      if (sql.startsWith('DELETE FROM emc_testflights_2')) rows.delete(args[0]);
      return [[]];
    },
  }),
}));

const ended = new Set<string>();
let websiteDown = false;
let calls: { path: string; id: string }[] = [];
let openOrders: any[] = [];
let ticket = 100;
const realFetch = globalThis.fetch;

let engine: typeof import('../app/api/mt5/testflight/engine');
let news: typeof import('../app/api/news/engine');
let startPOST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.hostname === 'emc.test') {
      if (websiteDown) throw new Error('down');
      const { email } = JSON.parse(String(init?.body));
      return reply({ ok: false, reason: ended.has(email) ? 'unpaid' : 'signed_in_elsewhere' });
    }
    const path = url.pathname.slice(1);
    calls.push({ path, id: url.searchParams.get('id') || '' });
    if (path === 'OpenedOrders') return reply(openOrders);
    if (path === 'OrderSend') return reply({ ticket: ++ticket });
    if (path === 'AccountSummary') return reply({ balance: 1000, leverage: 500 });
    if (path === 'GetQuote') return reply({ bid: 1.1, ask: 1.1002 });
    if (path === 'PriceHistory') {
      return reply(Array.from({ length: 60 }, (_, i) => ({ openPrice: 1.1, highPrice: 1.102 + i * 0.00001, lowPrice: 1.098, closePrice: 1.101 })));
    }
    return reply({});
  }) as typeof fetch;
  engine = await import('../app/api/mt5/testflight/engine');
  news = await import('../app/api/news/engine');
  startPOST = (await import('../app/api/mt5/testflight/start/route')).POST;
});

afterAll(() => { globalThis.fetch = realFetch; });
beforeEach(() => { calls = []; openOrders = []; websiteDown = false; });

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const count = (path: string) => calls.filter((c) => c.path === path).length;
const start = (id: string, owner: string) =>
  engine.startTestFlight({ owner, id, symbol: 'EURUSD', volume: 0.01, count: 2, intervalMs: 60_000 });

test('a member whose plan has ended opens nothing', async () => {
  ended.add('gone@x.test');
  await start('acc-ended', 'gone@x.test');
  await settle();
  expect(count('OrderSend')).toBe(0);
  expect(engine.getStatus('acc-ended').running).toBe(false);
});

test('a paid-up member trades, and the owner is saved with the robot', async () => {
  await start('acc-paid', 'paid@x.test');
  await settle();
  expect(count('OrderSend')).toBe(2);
  expect(rows.get('acc-paid')).toContain('paid@x.test');
  await engine.stopTestFlight('acc-paid', false);
});

test('a website outage does not stop anyone', async () => {
  websiteDown = true;
  await start('acc-outage', 'paid@x.test');
  await settle();
  expect(count('OrderSend')).toBe(2);
  await engine.stopTestFlight('acc-outage', false);
});

test('a running robot stops when the plan ends, and closes nothing', async () => {
  await start('acc-running', 'later@x.test');
  await settle();
  expect(count('OrderSend')).toBe(2);
  ended.add('later@x.test');
  calls = [];
  await settle(32_000); // the master tick runs every 15 s, the next look is 20 s on
  expect(count('OrderSend')).toBe(0);
  expect(count('OrderClose')).toBe(0);
  expect(engine.getStatus('acc-running').running).toBe(false);
  expect(rows.has('acc-running')).toBe(false);
}, 45_000);

test('the start route records the signed-in member', async () => {
  const res = await startPOST(new Request('https://app.test/api/mt5/testflight/start', {
    method: 'POST',
    headers: { Authorization: `Bearer ${'a'.repeat(64)}`, 'X-EMC-Email': 'Route@X.test' },
    body: JSON.stringify({ id: 'acc-route', symbols: ['EURUSD'], volume: 0.01, count: 1 }),
  }));
  expect(res.status).toBe(200);
  await settle();
  expect(rows.get('acc-route')).toContain('route@x.test');
  await engine.stopTestFlight('acc-route', false);
});

test('a robot saved without an owner is not restarted', async () => {
  const leg = { symbol: 'EURUSD', volume: 0.01, count: 2, intervalMs: 60_000, nextActionAt: 0 };
  rows.clear();
  rows.set('acc-old', JSON.stringify({ v: 2, flights: [leg] }));
  rows.set('acc-new', JSON.stringify({ v: 2, flights: [{ ...leg, owner: 'paid@x.test' }] }));
  await engine.resumeFlights();
  await settle();
  expect(engine.getStatus('acc-old').running).toBe(false);
  expect(rows.has('acc-old')).toBe(false);
  expect(engine.getStatus('acc-new').running).toBe(true);
  await engine.stopTestFlight('acc-new', false);
});

test('a news trade does not fire after the plan ends, and never shows the owner', async () => {
  const armed = news.scheduleNews({
    owner: 'gone@x.test', uuid: 'acc-news', eventId: 'e1', eventTitle: 'CPI', currency: 'USD',
    symbol: 'EURUSD', volume: 0.01, count: 2, leadSeconds: 0, eventAt: Date.now() + 100,
  });
  expect('owner' in armed.schedule).toBe(false);
  await settle(600);
  expect(count('OrderSend')).toBe(0);
  const [s] = news.listNews('acc-news');
  expect(s.status).toBe('failed');
  expect('owner' in s).toBe(false);
  news.cancelNews('acc-news', 'e1', 'EURUSD');
});
