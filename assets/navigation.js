// Every direct URL serves complete HTML. Within a tab we mount those same views in
// the current document so the WASM database and the lazy search index stay alive.
import { preload, readyDb, root, setupChrome } from "./docs.js";
import { mountArticle } from "./app.js";
import { mountConsole } from "./console.js";
import { mountDiff } from "./diff.js";
import { mountSearch } from "./search.js";

const revision = document.querySelector('meta[name="graph-revision"]').content;
let view = new AbortController();
let pending;
let switchVersion;
let rendered;
let current = new URL(location.href);
let entry = 0;
let nextEntry = 1;
const positions = new Map();

function mount() {
  setupChrome(view.signal);
  mountSearch(navigate, view.signal);
  switchVersion = null;
  switch (document.body.dataset.kind) {
    case "doc":
      switchVersion = mountArticle(view.signal);
      break;
    case "diff":
      return mountDiff((url) => {
        history.replaceState(history.state, "", url);
        current = url;
      });
    case "console":
      return mountConsole();
  }
}

function isSitePage(url) {
  return url.origin === root.origin && url.pathname.startsWith(root.pathname) &&
    (url.pathname.endsWith("/") || url.pathname.endsWith("/index.html"));
}

async function fetchPage(url, signal) {
  // The site root and bare version directories are static HTML redirects.
  for (let redirects = 0; redirects <= 2; redirects++) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const destination = new URL(response.url);
    destination.hash = url.hash;
    if (!isSitePage(destination)) break;
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    if (page.querySelector('meta[name="graph-revision"]')?.content === revision &&
        ["doc", "diff", "console"].includes(page.body.dataset.kind)) {
      return { page, url: destination };
    }
    const redirect = page.querySelector('meta[http-equiv="refresh"]') &&
      page.querySelector('link[rel="canonical"]');
    if (!redirect) break;
    url = new URL(redirect.getAttribute("href"), destination);
    url.hash = destination.hash;
    if (!isSitePage(url)) break;
  }
  throw new Error("Destination requires a new document");
}

function showPage(page) {
  view.abort();
  view = new AbortController();
  document.title = page.title;
  document.querySelector('meta[name="docs-root"]').content =
    page.querySelector('meta[name="docs-root"]').content;
  document.querySelector('link[rel="canonical"]')?.remove();
  const canonical = page.querySelector('link[rel="canonical"]');
  if (canonical) document.head.append(canonical);
  document.body.replaceWith(page.body);
  return mount();
}

function position(url, restored) {
  const anchor = document.getElementById(decodeURIComponent(url.hash.slice(1)));
  const target = anchor ?? document.getElementById("content");
  target?.focus({ preventScroll: true });
  if (restored !== undefined) window.scrollTo(0, restored);
  else if (anchor) anchor.scrollIntoView();
  else window.scrollTo(0, 0);
}

async function navigate(url, { restore = false, version } = {}) {
  pending?.abort();
  pending = new AbortController();
  const { signal } = pending;
  const previousY = scrollY;
  try {
    let page;
    let switched = false;
    const sameRoute = url.pathname === current.pathname && url.search === current.search;
    if (!sameRoute) {
      if (version && switchVersion && readyDb()) {
        switched = await switchVersion(readyDb(), version, signal);
      }
      if (!switched) ({ page, url } = await fetchPage(url, signal));
    }
    signal.throwIfAborted();
    positions.set(entry, previousY);
    if (restore) {
      entry = history.state?.entry ?? nextEntry++;
    } else if (url.href !== current.href) {
      entry = nextEntry++;
      history.pushState({ entry }, "", url);
    }
    current = url;
    if (page) rendered = showPage(page);
    if (!switched) {
      const savedY = restore ? positions.get(entry) : undefined;
      // Tool results may contain the anchor or provide the height for scroll restoration.
      if (savedY || url.hash) await rendered;
      if (!signal.aborted) position(url, savedY);
    }
  } catch {
    if (signal.aborted) return;
    // A failed fetch or a newly published graph can still be opened normally.
    if (restore || location.href === url.href) location.replace(url);
    else location.assign(url);
  }
}

// Relative head URLs would otherwise resolve against each new history entry.
for (const link of document.querySelectorAll('link[rel="stylesheet"], link[rel="icon"]')) {
  link.href = link.href;
}
history.replaceState({ entry }, "");
history.scrollRestoration = "manual";
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[href]");
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || !link || link.hasAttribute("download") ||
      (link.target && link.target !== "_self")) return;
  const url = new URL(link.href);
  if (!isSitePage(url)) return;
  event.preventDefault();
  const version = link.dataset.version;
  if (switchVersion && version === document.body.dataset.version) {
    document.getElementById("version-picker").open = false;
    return;
  }
  if (version && switchVersion && url.pathname.endsWith(`/${document.body.dataset.page}/`)) {
    url.hash = current.hash;
    navigate(url, { version });
  } else {
    navigate(url);
  }
});
addEventListener("popstate", () => navigate(new URL(location.href), { restore: true }));

rendered = mount();
preload();
