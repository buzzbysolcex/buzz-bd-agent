jest.mock("../db", () => ({ getDB: jest.fn() }));
jest.mock("../lib/feature-flags", () => ({ feature: jest.fn() }));

const { feature } = require("../lib/feature-flags");
const { getDB } = require("../db");
const { fetchTweets, scrapeAixbt, runScrapeAndIngest } = require("../intel/aixbt-scraper");

const originalEnv = process.env;
const originalFetch = global.fetch;
const tweet = { id: "123", text: "$SOL news" };

beforeEach(() => {
  process.env = { ...originalEnv, TWITTERAPI_IO_KEY: "legacy", BLIPBIRD_API_KEY: " new " };
  global.fetch = jest.fn();
  feature.mockReturnValue(true);
});

afterEach(() => {
  process.env = originalEnv;
  global.fetch = originalFetch;
  jest.clearAllMocks();
});

test("uses the selected key for AIXBT and keeps signal parsing", async () => {
  global.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ data: { tweets: [tweet] } }),
  });
  const result = await scrapeAixbt();
  expect(result.source).toBe("blipbird");
  expect(result.signals[0].post_url).toBe("https://x.com/aixbt_agent/status/123");
  const [url, options] = global.fetch.mock.calls[0];
  expect(new URL(url).origin).toBe("https://api.blipbird.com");
  expect(new URL(url).pathname).toBe("/twitter/user/last_tweets");
  expect(new URL(url).searchParams.get("userName")).toBe("aixbt_agent");
  expect(options.headers["X-API-Key"]).toBe("new");
  expect(options.redirect).toBe("error");
});

test("caps a flat page locally", async () => {
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ tweets: [tweet, tweet] }) });
  expect(await fetchTweets(1)).toEqual([tweet]);
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test("a legacy key stays on the old host and a 410 is terminal", async () => {
  delete process.env.BLIPBIRD_API_KEY;
  global.fetch.mockResolvedValue({ ok: false, status: 410 });
  await expect(fetchTweets()).rejects.toThrow("BLIPBIRD_API_KEY");
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, options] = global.fetch.mock.calls[0];
  expect(new URL(url).origin).toBe("https://api.twitterapi.io");
  expect(options.headers["X-API-Key"]).toBe("legacy");
});

test("API errors do not trigger a fallback or an empty successful ingestion", async () => {
  global.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ status: "error", tweets: [] }),
  });
  expect(await runScrapeAndIngest()).toMatchObject({ success: false });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(getDB).not.toHaveBeenCalled();
});

test("the feature flag still gates the read", async () => {
  feature.mockReturnValue(false);
  await scrapeAixbt();
  expect(global.fetch).not.toHaveBeenCalled();
});
