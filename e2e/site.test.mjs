// End-to-end tests against a built site in ../dist, served under /minigraf-docs/ the way
// GitHub Pages serves it (including its 404 page). Run after `cargo run -- build`.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const BASE = "/minigraf-docs/";
// One picker entry per [[version]] in site.toml.
const VERSIONS = (
  await readFile(fileURLToPath(new URL("../site.toml", import.meta.url)), "utf8")
).match(/^\[\[version\]\]$/gm).length;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".xml": "application/xml",
};

let server;
let browser;
let origin;

async function resolveFile(urlPath) {
  if (!urlPath.startsWith(BASE)) return null;
  let p = normalize(join(dist, decodeURIComponent(urlPath.slice(BASE.length))));
  if (!p.startsWith(dist)) return null;
  try {
    const s = await stat(p);
    if (s.isDirectory()) {
      if (!urlPath.endsWith("/")) return { redirect: `${urlPath}/` };
      p = join(p, "index.html");
      await stat(p);
    }
    return { path: p };
  } catch {
    return null;
  }
}

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const found = await resolveFile(url.pathname);
    if (found?.redirect) {
      res.writeHead(301, { location: found.redirect + url.search });
      return res.end();
    }
    const path = found?.path ?? join(dist, "404.html");
    res.writeHead(found ? 200 : 404, {
      "content-type": TYPES[extname(path)] ?? "application/octet-stream",
    });
    res.end(await readFile(path));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function openPage(path, opts = {}) {
  const context = await browser.newContext(opts);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(origin + BASE + path);
  return { page, context, errors };
}

const indexReady = (page) =>
  page.waitForFunction(() => document.documentElement.dataset.index === "ready", null, {
    timeout: 20000,
  });

test("prerelease version times preserve milliseconds and reject unsupported suffixes", async () => {
  const { page, context } = await openPage("latest/home/");
  const actual = await page.evaluate(async () => {
    const { versionTime, versionMillis, compareVersions } = await import("./../../assets/docs.js");
    const suffixes = ["alpha", "alpha2", "alpha99", "beta", "beta2", "beta99", "rc1", "rc9"];
    const invalid = ["alpha0", "alpha1", "alpha02", "alpha100", "alpha.1", "beta1", "beta100",
      "rc", "rc0", "rc01", "rc10", "dev", "alpha+build", "alpha2\n"];
    return {
      times: suffixes.map((s) => versionTime(`v3.0.0-${s}`)),
      stable: versionTime("v3.0.0"),
      ordered: ["v2.0.86399", "v2.1.0-alpha", "v2.1.0-alpha2", "v2.1.0-alpha10",
        "v2.1.0-beta", "v2.1.0-rc1", "v2.1.0-rc9", "v2.1.0"].every((v, i, vs) =>
          i === 0 || compareVersions(vs[i - 1], v) < 0),
      rejected: invalid.map((s) => {
        try { versionMillis(`v3.0.0-${s}`); return false; } catch { return true; }
      }),
    };
  });
  assert.deepEqual(actual.times, [100, 102, 199, 400, 402, 499, 701, 709]
    .map((ms) => `2002-12-31T23:59:59.${ms}Z`));
  assert.equal(actual.stable, "2003-01-01T00:00:00Z");
  assert.equal(actual.ordered, true);
  assert.deepEqual(actual.rejected, Array(14).fill(true));
  await context.close();
});

test("switching to a prerelease labels it and browser history restores it in place", async () => {
  const { page, context, errors } = await openPage("latest/home/");
  await indexReady(page);
  await page.evaluate(() => {
    window.__noReload = true;
  });
  const pick = async (tag) => {
    await page.locator("#version-picker summary").click();
    await page.locator(`#version-picker a[data-version="${tag}"]`).click();
    await page.waitForFunction((t) => document.body.dataset.version === t, tag);
  };
  await pick("v3.0.0-alpha");
  const architecture = page.locator("#frags .frag").filter({ has: page.getByRole("link", { name: "Architecture", exact: true }) });
  assert.match(await architecture.textContent(), /file format \(v8\)/);
  assert.equal(await architecture.locator(".badge-added").count(), 0);
  assert.match(await page.locator("#banner").textContent(), /which is a prerelease/);
  assert.equal(await page.locator(".picker-current").textContent(), "v3.0.0-alpha (prerelease)");
  assert.match(await page.locator("#assembled-query").textContent(), /2002-12-31T23:59:59\.100Z/);
  await pick("v3.0.0");
  await page.goBack();
  await page.waitForFunction(() => document.body.dataset.version === "v3.0.0-alpha");
  assert.equal(await page.evaluate(() => window.__noReload), true);
  assert.match(await page.locator("#banner").textContent(), /which is a prerelease/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("doc pages are complete without JavaScript", async () => {
  const { page, context } = await openPage("v2.0.4/architecture/", { javaScriptEnabled: false });
  assert.equal(await page.locator("h1#page-title").textContent(), "Architecture");
  assert.ok((await page.locator("#frags > .frag").count()) > 5);
  assert.equal(await page.locator(".picker a[data-version]").count(), VERSIONS);
  assert.ok(await page.locator('.sidebar a[aria-current="page"]').count());
  // v2 documents format v7 as current; v3-only sections are absent.
  const text = await page.locator("#frags").textContent();
  assert.ok(text.includes("v7"));
  await context.close();
});

test("switching versions swaps fragments in place and back restores", async () => {
  const { page, context, errors } = await openPage("v2.0.4/architecture/");
  await indexReady(page);
  await page.evaluate(() => (window.__noReload = true));
  const before = await page.locator("#frags > .frag").evaluateAll((els) => els.map((e) => e.dataset.blob));

  await page.locator("#version-picker summary").click();
  await page.locator('#version-picker a[data-version="v3.0.0"]').click();
  await page.waitForURL(/\/v3\.0\.0\/architecture\/$/);
  assert.equal(await page.evaluate(() => window.__noReload), true, "page must not reload");
  assert.equal(await page.locator("body").getAttribute("data-version"), "v3.0.0");
  const afterSwitch = await page.locator("#frags > .frag").evaluateAll((els) => els.map((e) => e.dataset.blob));
  assert.notDeepEqual(afterSwitch, before);
  assert.ok(afterSwitch.some((b) => before.includes(b)), "shared fragments are kept");
  assert.ok(await page.locator(".banner-dev").isVisible());
  assert.match(await page.locator("#toast").textContent(), /v3\.0\.0/);
  assert.match(await page.locator("#assembled-query").textContent(), /2003-01-01T00:00:00Z/);

  await page.goBack();
  await page.waitForURL(/\/v2\.0\.4\/architecture\/$/);
  await page.waitForFunction(() => document.body.dataset.version === "v2.0.4");
  const restored = await page.locator("#frags > .frag").evaluateAll((els) => els.map((e) => e.dataset.blob));
  assert.deepEqual(restored, before);
  assert.deepEqual(errors, []);
  await context.close();
});

test("the server-rendered v3 page matches the in-place switch", async () => {
  const { page, context } = await openPage("v3.0.0/architecture/", { javaScriptEnabled: false });
  const ssr = await page.locator("#frags > .frag").evaluateAll((els) => els.map((e) => e.dataset.blob));
  await context.close();
  const live = await openPage("v2.0.4/architecture/");
  await indexReady(live.page);
  await live.page.locator("#version-picker summary").click();
  await live.page.locator('#version-picker a[data-version="v3.0.0"]').click();
  await live.page.waitForFunction(() => document.body.dataset.version === "v3.0.0");
  const swapped = await live.page.locator("#frags > .frag").evaluateAll((els) => els.map((e) => e.dataset.blob));
  assert.deepEqual(swapped, ssr);
  await live.context.close();
});

// ── Page navigator ───────────────────────────────────────────────────────────

const WIDE = { viewport: { width: 1440, height: 900 } };
const tocLinks = (page) =>
  page.locator("#toc .toc-list a").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.textContent]));

test("the page navigator lists the page's headings, without JavaScript too", async () => {
  const { page, context } = await openPage("v2.0.4/datalog-reference/", {
    ...WIDE,
    javaScriptEnabled: false,
  });
  assert.ok(await page.locator("#toc").isVisible());
  const h2 = await page.locator("#frags h2[id]").count();
  assert.equal(await page.locator("#toc .toc-list > li").count(), h2);
  const ids = await page.locator("#frags h2[id], #frags h3[id]").evaluateAll((hs) => hs.map((h) => "#" + h.id));
  assert.deepEqual((await tocLinks(page)).map(([href]) => href), ids);
  // Without JavaScript nothing is marked, so only the `##` headings show.
  assert.equal(await page.locator("#toc ul ul").first().isVisible(), false);
  await context.close();
});

test("the page navigator marks the section being read", async () => {
  const { page, context, errors } = await openPage("latest/datalog-reference/", WIDE);
  // A `##` section with `###` headings under it.
  const parent = page.locator("#toc .toc-list > li:has(ul)").first();
  await parent.locator(":scope > a").click();
  await page.waitForFunction(() => document.querySelector("#toc a[aria-current]"));
  assert.equal(
    await page.locator("#toc a[aria-current]").textContent(),
    await parent.locator(":scope > a").textContent(),
  );
  assert.ok(await parent.locator("ul").isVisible(), "its `###` headings show");

  const sub = parent.locator("ul a").nth(1);
  const subText = await sub.textContent();
  await sub.click();
  await page.waitForFunction((t) => document.querySelector("#toc a[aria-current]")?.textContent === t, subText);
  assert.ok(await parent.locator("ul").isVisible());
  assert.equal(await page.locator("#toc .toc-open").count(), 1);
  // The box shares the marking, and stays out of the way on a wide screen.
  assert.equal(await page.locator("#toc-box a[aria-current]").textContent(), subText);
  assert.equal(await page.locator("#toc-box").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("the page navigator follows an in-place version switch", async () => {
  const ssr = await openPage("v3.0.0/architecture/", { ...WIDE, javaScriptEnabled: false });
  const want = await tocLinks(ssr.page);
  await ssr.context.close();

  const { page, context, errors } = await openPage("v2.0.4/architecture/", WIDE);
  const before = await tocLinks(page);
  await indexReady(page);
  await page.locator("#version-picker summary").click();
  await page.locator('#version-picker a[data-version="v3.0.0"]').click();
  await page.waitForFunction(() => document.body.dataset.version === "v3.0.0");
  const after = await tocLinks(page);
  assert.notDeepEqual(after, before);
  assert.deepEqual(after, want);
  const box = await page.locator("#toc-box .toc-list a").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.textContent]));
  assert.deepEqual(box, want);
  await page.locator("#toc .toc-list > li > a").last().click();
  await page.waitForFunction(() => document.querySelector("#toc a[aria-current]"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("narrower screens get the page navigator as a collapsed box", async () => {
  for (const width of [1100, 375]) {
    const { page, context, errors } = await openPage("latest/datalog-reference/", {
      viewport: { width, height: 800 },
    });
    assert.equal(await page.locator("#toc").isVisible(), false);
    const box = page.locator("#toc-box");
    assert.ok(await box.isVisible());
    assert.equal(await box.locator(".toc-list").isVisible(), false, "collapsed at first");
    await box.locator("summary").click();
    const link = box.locator(".toc-list > li > a").nth(2);
    const id = (await link.getAttribute("href")).slice(1);
    await link.click();
    await page.waitForFunction((id) => location.hash === "#" + id, id);
    const top = await page.locator(`[id="${id}"]`).evaluate((h) => h.getBoundingClientRect().top);
    assert.ok(top >= 0 && top < 200, `heading at ${top}px`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `scrolls sideways by ${overflow}px at ${width}px`);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

// The builder (src/site.rs) and the browser (assets/toc.js) each build the navigator. Check
// that they agree on every page of every version, so the two copies cannot drift apart.
test("the browser's page navigator matches the builder's on every page", async () => {
  const paths = [];
  for (const dir of await readdir(dist)) {
    if (!/^v\d+\.\d+\.\d+$/.test(dir)) continue;
    for (const slug of await readdir(join(dist, dir))) {
      if ((await stat(join(dist, dir, slug))).isDirectory()) paths.push(`${dir}/${slug}/`);
    }
  }
  assert.ok(paths.length > 100, `${paths.length} pages`);
  const { page, context, errors } = await openPage("latest/home/");
  const mismatches = await page.evaluate(
    async ({ base, paths }) => {
      const { tocEntries, tocList } = await import(`${base}assets/toc.js`);
      // Compare as the browser parses both, so equivalent escapes compare equal.
      const norm = (html) => {
        const t = document.createElement("template");
        t.innerHTML = html;
        return t.innerHTML;
      };
      const out = [];
      for (const p of paths) {
        const doc = new DOMParser().parseFromString(await (await fetch(base + p)).text(), "text/html");
        const built = tocList(tocEntries(doc.getElementById("frags")));
        for (const id of ["toc", "toc-box"]) {
          const el = doc.getElementById(id);
          const server = el.querySelector(".toc-list").innerHTML;
          if (norm(built) !== server || el.hidden !== !built) out.push(`${p} #${id}`);
        }
      }
      return out;
    },
    { base: BASE, paths },
  );
  assert.deepEqual(mismatches, []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("diff view lists what changed between v2.0.4 and v3.0.0", async () => {
  const { page, context, errors } = await openPage("diff/?from=v2.0.4&to=v3.0.0");
  await page.locator(".diff-index").waitFor({ timeout: 20000 });
  const index = await page.locator(".diff-index").textContent();
  for (const title of ["Architecture", "Changelog", "Error Reference"]) {
    assert.ok(index.includes(title), `${title} changed`);
  }
  assert.ok((await page.locator(".diff-added").count()) > 0);
  assert.match(await page.locator("#diff-query").textContent(), /:db\/valid-from/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("diff view reports identical versions", async () => {
  const { page, context } = await openPage("diff/?from=v2.0.0&to=v2.0.0");
  await page.waitForFunction(() => document.getElementById("diff-status").textContent.includes("different"));
  await context.close();
});

test("query console runs Datalog and reports errors", async () => {
  const { page, context, errors } = await openPage("console/?version=v3.0.0&page=architecture");
  await page.locator("table.results").waitFor({ timeout: 20000 });
  assert.ok((await page.locator("table.results tbody tr").count()) > 5);
  await page.locator("#console-input").fill("(query [:find ?x :where [?e :a ?x]");
  await page.locator("#console-form button[type=submit]").click();
  await page.locator(".result-error").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("old wiki paths and bare versions redirect", async () => {
  const { page, context } = await openPage("Datalog-Reference");
  await page.waitForURL(/\/latest\/datalog-reference\/$/);
  await page.goto(origin + BASE + "v3.0.0/");
  await page.waitForURL(/\/v3\.0\.0\/home\/$/);
  await page.goto(origin + BASE);
  await page.waitForURL(/\/latest\/home\/$/);
  await context.close();
});

test("pages fit a phone screen", async () => {
  for (const path of ["latest/datalog-reference/", "diff/?from=v2.0.4&to=v3.0.0", "console/"]) {
    const { page, context } = await openPage(path, { viewport: { width: 375, height: 760 } });
    await page.waitForLoadState("networkidle");
    // The diff renders after the docs graph loads; measure the rendered page.
    if (path.startsWith("diff/")) await page.locator(".diff-index").waitFor({ timeout: 20000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `${path} scrolls sideways by ${overflow}px`);
    await context.close();
  }
});

// ── Search ───────────────────────────────────────────────────────────────────

/** Types a query and waits for the result count to be announced. */
async function searchFor(page, q) {
  await page.locator("#search-input").fill(q);
  await page.waitForFunction(
    () => /results?|No results|updated/.test(document.getElementById("search-status").textContent),
    null,
    { timeout: 20000 },
  );
  return page.locator('#search-results [role="option"]');
}

async function clearSearch(page) {
  await page.locator("#search-input").fill("");
  await page.waitForFunction(() => document.getElementById("search-status").textContent === "");
}

test("search is hidden without JavaScript", async () => {
  const { page, context } = await openPage("v3.0.0/home/", { javaScriptEnabled: false });
  assert.equal(await page.locator(".search").isVisible(), false);
  await context.close();
});

test("search finds terms, scoped to the version being read", async () => {
  const { page, context, errors } = await openPage("v3.0.0/home/");
  const input = page.locator("#search-input");
  assert.ok(await input.isVisible());
  assert.equal(await input.getAttribute("role"), "combobox");

  let opts = await searchFor(page, "LogWriter");
  assert.ok((await opts.count()) > 0, "LogWriter is in v3.0.0");
  assert.equal(await input.getAttribute("aria-expanded"), "true");
  const href = await opts.first().getAttribute("data-href");
  assert.match(href, /\/v3\.0\.0\/[a-z0-9-]+\/(#[a-z0-9-]+)?$/);
  await page.waitForFunction(() => document.querySelector("#search-results mark") !== null);

  await clearSearch(page);
  opts = await searchFor(page, "recurs");
  const titles = await page.locator("#search-results").textContent();
  assert.ok((await opts.count()) > 0);
  assert.match(titles.toLowerCase(), /recursive/, "prefix matches recursive");

  await clearSearch(page);
  const one = await (await searchFor(page, "negation")).count();
  await clearSearch(page);
  const both = await (await searchFor(page, "negation stratification ")).count();
  assert.ok(both > 0 && both <= one, "two terms narrow the results");

  await clearSearch(page);
  opts = await searchFor(page, "PRS-015 ");
  assert.match(await opts.first().getAttribute("data-href"), /error-reference\/#prs-015/);

  await clearSearch(page);
  assert.equal(await (await searchFor(page, "zzqqxx")).count(), 0);
  assert.equal(await page.locator(".search-message").textContent(), "No results");
  assert.deepEqual(errors, []);
  await context.close();

  const old = await openPage("v2.0.4/home/");
  assert.equal(await (await searchFor(old.page, "LogWriter")).count(), 0, "not in v2.0.4");
  assert.equal(
    await old.page.locator("#search-input").getAttribute("aria-label"),
    "Search the docs for v2.0.4",
  );
  await old.context.close();
});

test("search follows an in-place version switch", async () => {
  const { page, context } = await openPage("v3.0.0/architecture/");
  await indexReady(page);
  assert.ok((await (await searchFor(page, "LogWriter")).count()) > 0);
  await clearSearch(page);
  await page.locator("#version-picker summary").click();
  await page.locator('#version-picker a[data-version="v2.0.4"]').click();
  await page.waitForFunction(() => document.body.dataset.version === "v2.0.4");
  assert.equal(await (await searchFor(page, "LogWriter")).count(), 0);

  // Results already shown are redone for the new version.
  await clearSearch(page);
  assert.equal(await (await searchFor(page, "LogWriter")).count(), 0);
  await page.locator("#version-picker summary").click();
  await page.locator('#version-picker a[data-version="v3.0.0"]').click();
  await page.waitForFunction(
    () => document.querySelectorAll('#search-results [role="option"]').length > 0,
    null,
    { timeout: 20000 },
  );
  const href = await page.locator("#search-opt-0").getAttribute("data-href");
  assert.match(href, /\/v3\.0\.0\//);
  await context.close();
});

test("search keyboard: slash, arrows, Enter and Escape", async () => {
  const { page, context } = await openPage("v3.0.0/home/");
  await page.locator("main").click();
  await page.keyboard.press("/");
  const input = page.locator("#search-input");
  assert.equal(await page.evaluate(() => document.activeElement.id), "search-input");
  await input.pressSequentially("checkpoint");
  await page.waitForFunction(() => /results?/.test(document.getElementById("search-status").textContent));

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const second = page.locator("#search-opt-1");
  assert.equal(await second.getAttribute("aria-selected"), "true");
  assert.equal(await input.getAttribute("aria-activedescendant"), "search-opt-1");

  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#search-results").isVisible(), false);
  assert.equal(await input.getAttribute("aria-expanded"), "false");
  assert.equal(await input.inputValue(), "checkpoint");
  await page.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "");

  await input.pressSequentially("checkpoint");
  await page.waitForFunction(() => /results?/.test(document.getElementById("search-status").textContent));
  const href = await page.locator("#search-opt-0").getAttribute("data-href");
  await page.keyboard.press("Enter");
  await page.waitForURL(href);
  await context.close();
});

test("a result in a section split by version annotations opens at its section heading", async () => {
  // The Pages list on home is split around the Architecture variants, so the
  // Comparison line is in a fragment that does not start with a heading.
  const { page, context, errors } = await openPage("v3.0.0/home/");
  await searchFor(page, "side-by-side comparison ");
  const opt = page.locator('#search-results [role="option"]', {
    hasText: "Side-by-side comparison with",
  });
  await opt.waitFor();
  assert.equal(await opt.count(), 1);
  assert.match(await opt.locator(".search-heading").textContent(), /Pages/);
  assert.match(await opt.getAttribute("data-href"), /\/v3\.0\.0\/home\/#pages$/);
  await opt.click();
  await page.waitForURL(/#pages$/);
  await page.waitForFunction(() => scrollY > 0);
  const top = await page.evaluate(() => document.getElementById("pages").getBoundingClientRect().top);
  assert.ok(top >= 0 && top < 200, "the Pages heading is at the top of the window");
  assert.deepEqual(errors, []);
  await context.close();
});

test("search reports a search index from another build", async () => {
  const { page, context } = await openPage("v3.0.0/home/");
  await page.route(/search-[0-9a-f]+\.graph/, (route) => route.fulfill({ status: 404, body: "" }));
  await searchFor(page, "query");
  assert.match(await page.locator(".search-message").textContent(), /Reload the page/);
  assert.match(await page.locator("#search-status").textContent(), /Reload the page/);
  await context.close();
});

test("search fits a phone screen", async () => {
  const { page, context } = await openPage("v3.0.0/home/", { viewport: { width: 375, height: 740 } });
  const toggle = page.locator(".search-toggle");
  assert.ok(await toggle.isVisible());
  assert.equal(await page.locator("#search-input").isVisible(), false);
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.ok((await (await searchFor(page, "query")).count()) > 0);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 375, `page is ${width}px wide`);
  await context.close();
});

test("one docs graph import spans article, search, tools and history until reload", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  let imports = 0;
  await page.exposeFunction("recordGraphImport", () => imports++);
  await page.route("**/minigraf_wasm.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      const importGraph = BrowserDb.prototype.importGraph;
      BrowserDb.prototype.importGraph = async function(bytes) {
        await window.recordGraphImport();
        return importGraph.call(this, bytes);
      };` });
  });

  await page.goto(origin + BASE + "v3.0.0/home/");
  await indexReady(page);
  assert.equal(imports, 1);
  await page.locator('#sidebar a[data-slug="architecture"]').click();
  await page.waitForURL("**/v3.0.0/architecture/");
  await indexReady(page);
  assert.equal(imports, 1, "the sidebar reuses the docs database");

  const result = (await searchFor(page, "PRS-015 ")).first();
  const href = await result.getAttribute("data-href");
  await result.click();
  await page.waitForURL(href);
  assert.ok(await page.evaluate(() => document.getElementById(location.hash.slice(1)) !== null));
  assert.equal(imports, 2, "search adds only its own index");

  await page.getByRole("link", { name: "What changed", exact: true }).first().click();
  await page.locator("#diff-queries:not([hidden])").waitFor();
  await page.locator(".toplinks").getByText("Query console").click();
  await page.locator("#console-output table").waitFor();
  await page.goBack();
  await page.locator("#diff-queries:not([hidden])").waitFor();
  await page.goForward();
  await page.locator("#console-output table").waitFor();
  assert.equal(imports, 2);
  await page.reload();
  await page.locator("#console-output table").waitFor();
  assert.equal(imports, 3, "a reload imports a fresh docs database");
});

test("internal navigation works while the initial graph is loading", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let requests = 0;
  await page.route("**/docs.graph.gz", async (route) => {
    requests++;
    await gate;
    await route.continue();
  });
  const loading = page.waitForRequest("**/docs.graph.gz");
  await page.goto(origin + BASE + "latest/home/");
  await loading;
  await page.evaluate(() => { window.originalDocument = document; });
  await page.locator('#sidebar a[data-slug="architecture"]').click();
  await page.waitForURL("**/latest/architecture/");
  await page.locator(".brand").click();
  await page.waitForURL("**/latest/home/");
  release();
  await indexReady(page);
  assert.equal(await page.evaluate(() => window.originalDocument === document), true);
  assert.equal(requests, 1);
});

test("Back restores the reading position after the diff results render", async (t) => {
  const { page, context } = await openPage("diff/?from=v2.0.4&to=v3.0.0");
  t.after(() => context.close());
  const section = page.locator('.diff-index a[href="#page-architecture"]');
  await section.click();
  const offset = await page.evaluate(() => scrollY);
  assert.ok(offset > 200);
  await page.locator(".toplinks").getByText("Query console").evaluate((a) => a.click());
  await page.locator("#console-output table").waitFor();
  await page.goBack();
  await page.locator(".diff-index").waitFor();
  assert.ok(Math.abs(await page.evaluate(() => scrollY) - offset) < 2);
});

test("a later view can retry a failed first graph download", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const graphFiles = /\/docs\.graph(?:\.gz)?$/;
  await page.route(graphFiles, (route) => route.fulfill({ status: 503, body: "" }));
  await page.goto(origin + BASE + "console/");
  await page.locator("#console-output .result-error").waitFor();
  await page.unroute(graphFiles);
  await page.locator(".brand").click();
  await page.locator("#page-title").waitFor();
  await page.locator(".toplinks").getByText("Query console").click();
  await page.locator("#console-output table").waitFor();
});

test("a destination built with another graph opens in a fresh document", async (t) => {
  const { page, context } = await openPage("latest/home/");
  t.after(() => context.close());
  await indexReady(page);
  await page.evaluate(() => { window.originalDocument = document; });
  await page.route("**/latest/architecture/", async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      /(<meta name="graph-revision" content=")[^"]+"/, '$1different-revision"',
    );
    await route.fulfill({ response, body: html });
  });
  await page.locator('#sidebar a[data-slug="architecture"]').click();
  await page.waitForURL("**/latest/architecture/");
  await indexReady(page);
  assert.equal(await page.evaluate(() => document === window.originalDocument), false);
});
