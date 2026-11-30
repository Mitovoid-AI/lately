// Builds the public web pages Google Play needs (privacy policy, terms, account deletion) from the
// same legal/*.md the app bundles, plus the product landing page with the test-APK download, into
// ../docs/site/. Plain HTML + CSS and two tiny scripts for the landing page (theme.js, its
// light/dark switch; landing.js, its search demo): no trackers, no third-party requests (its fonts and images are
// self-hosted in docs/site/assets/). GitHub Pages and Vercel (docs/vercel.json) serve the folder
// (.github/workflows/pages.yml); it can also be uploaded as-is to any static host
// (docs/play-store/hosting.md).
//
//   node scripts/build-public-site.js            build (scripts/build-legal.js also runs this)
//   node scripts/build-public-site.js --strict   build, then fail if a [PLACEHOLDER] is left
//
// Before publishing, set the two values below (or pass them as environment variables):
//   LATELY_SUPPORT_EMAIL   the support email on the Play listing
//   LATELY_DELETION_DAYS   how many days an emailed deletion request may take (a number)
// The Pages workflow also passes the latest GitHub release, so the button names its build:
//   LATELY_RELEASE_TAG (apk-12), LATELY_RELEASE_DATE (ISO time), LATELY_RELEASE_BYTES
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const OUT = path.join(root, "..", "docs", "site");

const SITE = {
  appName: "Lately",
  // Must match the app name on the Play listing (docs/play-store/listing.md).
  listingTitle: "Lately: Find Saved Reels",
  playUrl: "https://play.google.com/store/apps/details?id=app.lately.android",
  supportEmail: process.env.LATELY_SUPPORT_EMAIL || "[SUPPORT EMAIL]",
  deletionDays: process.env.LATELY_DELETION_DAYS || "[DAYS]",
};

const REPO = "Mitovoid-AI/lately";
// Vercel Web Analytics (cookieless page-view counts) for the copy Vercel serves, which is the
// committed docs/site. The script only exists on Vercel, so the GitHub Pages build turns it off
// (LATELY_VERCEL_ANALYTICS=off in .github/workflows/pages.yml).
const ANALYTICS =
  process.env.LATELY_VERCEL_ANALYTICS === "off" ? "" : `<script defer src="/_vercel/insights/script.js"></script>\n`;
const RELEASE = {
  tag: process.env.LATELY_RELEASE_TAG || "",
  date: process.env.LATELY_RELEASE_DATE || "",
  bytes: Number(process.env.LATELY_RELEASE_BYTES) || 0,
};

// ------------------------------------------------------------------ markdown --
// The same subset, parsed the same way, as src/legal/markdown.ts (keep the two in step):
// "# " and "## " headings, paragraphs (lines joined with a space), "- " bullets, **bold** runs.

function runs(line) {
  return line
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**") ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false },
    );
}

function parseMarkdown(md) {
  const blocks = [];
  let para = [];
  const endPara = () => {
    if (para.length) blocks.push({ kind: "p", text: runs(para.join(" ")) });
    para = [];
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      endPara();
    } else if (line.startsWith("## ")) {
      endPara();
      blocks.push({ kind: "h2", text: runs(line.slice(3)) });
    } else if (line.startsWith("# ")) {
      endPara();
      blocks.push({ kind: "h1", text: runs(line.slice(2)) });
    } else if (line.startsWith("- ")) {
      endPara();
      blocks.push({ kind: "li", text: runs(line.slice(2)) });
    } else {
      para.push(line);
    }
  }
  endPara();
  return blocks;
}

// ---------------------------------------------------------------------- html --

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const plain = (text) => text.map((r) => r.text).join("");
const inline = (text) => text.map((r) => (r.bold ? `<strong>${escapeHtml(r.text)}</strong>` : escapeHtml(r.text))).join("");

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Markdown blocks as HTML; h2s get ids so a section can be linked (Play asks for that). */
function blocksToHtml(blocks) {
  const out = [];
  let inList = false;
  for (const b of blocks) {
    if (b.kind !== "li" && inList) {
      out.push("</ul>");
      inList = false;
    }
    if (b.kind === "h1") out.push(`<h1>${inline(b.text)}</h1>`);
    else if (b.kind === "h2") out.push(`<h2 id="${slug(plain(b.text))}">${inline(b.text)}</h2>`);
    else if (b.kind === "p") {
      const cls = plain(b.text).startsWith("Last updated") ? ' class="updated"' : "";
      out.push(`<p${cls}>${inline(b.text)}</p>`);
    } else {
      if (!inList) out.push("<ul>");
      inList = true;
      out.push(`<li>${inline(b.text)}</li>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("\n");
}

const isPlaceholder = (v) => /^\[.*\]$/.test(v);

/** The support email as a mailto link, or as plain text while it is still a placeholder. */
function emailHtml() {
  const e = SITE.supportEmail;
  return isPlaceholder(e) ? escapeHtml(e) : `<a href="mailto:${escapeHtml(e)}">${escapeHtml(e)}</a>`;
}

/** The test-APK link and its one-line description: the release the workflow passed in, else
 * GitHub's always-latest link. */
function download() {
  const href = RELEASE.tag
    ? `https://github.com/${REPO}/releases/download/${encodeURIComponent(RELEASE.tag)}/lately.apk`
    : `https://github.com/${REPO}/releases/latest/download/lately.apk`;
  const build = /^apk-\d+$/.test(RELEASE.tag) ? `Test build ${RELEASE.tag.slice(4)}` : `Test build ${RELEASE.tag}`.trim();
  const day = RELEASE.date
    ? new Date(RELEASE.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : "";
  const size = RELEASE.bytes ? `${Math.round(RELEASE.bytes / 1e6)} MB` : "";
  return { href: escapeHtml(href), facts: escapeHtml([build, day, size].filter(Boolean).join(" · ")) };
}

const NAV = [
  { href: "index.html", label: "Home" },
  { href: "privacy.html", label: "Privacy" },
  { href: "terms.html", label: "Terms" },
  { href: "delete-account.html", label: "Delete account" },
];

function page({ file, title, description, body }) {
  const nav = NAV.map(
    (n) => `<li><a href="${n.href}"${n.href === file ? ' aria-current="page"' : ""}>${escapeHtml(n.label)}</a></li>`,
  ).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${ANALYTICS}<link rel="stylesheet" href="style.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site">
<div class="wrap">
<a class="brand" href="index.html">${escapeHtml(SITE.appName)}</a>
<nav aria-label="Pages"><ul>${nav}</ul></nav>
</div>
</header>
<main id="main" class="wrap">
${body}
</main>
<footer class="site">
<div class="wrap">
<p>Questions or requests about your data: ${emailHtml()}</p>
<p>${escapeHtml(SITE.appName)} is not affiliated with Instagram or Meta.</p>
</div>
</footer>
</body>
</html>
`;
}

// --------------------------------------------------------------------- pages --

function legalPage(doc, title, description, intro) {
  const md = fs.readFileSync(path.join(root, "legal", `${doc}.md`), "utf8").replace(/\r\n/g, "\n");
  const blocks = parseMarkdown(md);
  const sections = blocks.filter((b) => b.kind === "h2");
  const toc = `<nav class="toc" aria-label="On this page"><p>On this page</p><ul>${sections
    .map((s) => `<li><a href="#${slug(plain(s.text))}">${inline(s.text)}</a></li>`)
    .join("")}</ul></nav>`;
  // Heading, "Last updated", then the deletion pointer and the table of contents.
  const head = blocks.slice(0, 2);
  const rest = blocks.slice(2);
  const body = [blocksToHtml(head), intro || "", toc, blocksToHtml(rest)].filter(Boolean).join("\n");
  return page({ file: `${doc}.html`, title: `${title} | ${SITE.appName}`, description, body });
}

// The search demo's sample saves: the demo account's own saves and photos (frontend/assets/stitch,
// resized into docs/site/assets/saves). "why" mirrors the app's match chips (what the query hit).
const SEARCH_DEMO = [
  {
    q: "reading room cafe",
    img: "espresso-bar",
    title: "The espresso bar with a 20-seat reading room",
    tag: "Food & Places",
    tint: "food",
    meta: "@sample.cafe · 2w",
    why: ["Your note: “work from cafe”", "Title: reading room"],
  },
  {
    q: "rainier on a budget",
    img: "rainier",
    title: "Mount Rainier in 3 days on $400",
    tag: "Food & Places",
    tint: "food",
    meta: "@sample.trails · 1w",
    why: ["Title: Rainier", "Price: $400"],
  },
  {
    q: "github search tricks",
    img: "github",
    title: "5 GitHub search tricks to find great repos",
    tag: "Dev & Tools",
    tint: "dev",
    meta: "@sample.dev · 2d",
    why: ["Your note: “job search tips”", "Title: GitHub"],
  },
  {
    q: "momo place cash only",
    img: "momos",
    title: "Hole-in-the-wall momo spot in Jackson Heights",
    tag: "Food & Places",
    tint: "food",
    meta: "@sample.foodie · 5d",
    why: ["Place: Momo Point", "Summary: cash only"],
  },
];

/** A phone frame around a real app screenshot (docs/site/assets/shots, from the store capture). */
function phone(cls, shot, alt, darkShot, height = 1559) {
  // With a dark screenshot both are in the page and CSS shows the one matching the theme (the
  // visitor's choice or the device's); lazy loading skips the hidden one.
  const img = (name, extra) =>
    `<img${extra} src="assets/shots/${name}.webp" alt="${escapeHtml(alt)}" width="720" height="${height}" loading="lazy">`;
  const imgs = darkShot ? img(shot, ' class="shot-light"') + img(darkShot, ' class="shot-dark"') : img(shot, "");
  return `<figure class="phone ${cls}">${imgs}</figure>`;
}

const THEME_ICONS = `<svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg><svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>`;

const ICON = {
  download: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>`,
  search: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>`,
  clear: `<svg class="clear" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>`,
  pin: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>`,
};

/** The product landing page. It has its own header, stylesheet (landing.css) and the search demo's
 * script (landing.js); the policy pages keep the plain layout from page(). */
function landingPage() {
  const app = escapeHtml(SITE.appName);
  const dl = download();
  const icon = `<img src="assets/icon.png" alt="" width="32" height="32">`;
  const queries = SEARCH_DEMO.map(
    (s, i) => `<button type="button" data-q="${i}" aria-pressed="${i === 0}">${escapeHtml(s.q)}</button>`,
  ).join("");
  const queriesStatic = SEARCH_DEMO.map((s) => `<li>${escapeHtml(s.q)}</li>`).join("");
  const hits = SEARCH_DEMO.map(
    (s, i) => `<article class="hit"${i ? " hidden" : ""}>
<img src="assets/saves/${s.img}.webp" alt="" width="560" height="420" loading="lazy">
<div class="hit-body"><p class="hit-title">${escapeHtml(s.title)}</p>
<p class="hit-meta"><span class="cat cat-${s.tint}">${escapeHtml(s.tag)}</span><span>${escapeHtml(s.meta)}</span></p>
<ul class="why" aria-label="Matched">${s.why.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>
</article>`,
  ).join("\n");
  const email = isPlaceholder(SITE.supportEmail) ? "" : `<p>Questions: ${emailHtml()}</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${app}: save Instagram reels, find them later</title>
<meta name="description" content="${app} turns the Instagram reels you save into cards with the places, prices and steps, so you can find them later by typing what you remember.">
<link rel="icon" href="assets/icon.png">
<link rel="preload" href="assets/fonts/bricolage-800.woff" as="font" type="font/woff" crossorigin>
<script src="theme.js"></script>
<script src="landing.js" defer></script>
${ANALYTICS}<link rel="stylesheet" href="landing.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top wrap">
<a class="logo" href="index.html">${icon}${app}</a>
<nav aria-label="Sections"><a href="#how">How it works</a><a href="#search">Search</a><a href="#agents">Agents</a><a href="#download">Plans</a></nav>
<div class="top-actions">
<button class="theme-toggle" type="button" aria-label="Switch between light and dark mode" hidden>${THEME_ICONS}</button>
<a class="btn btn-line" href="${dl.href}">Download</a>
</div>
</header>
<main id="main">
<section class="hero wrap">
<div class="hero-text">
<h1 class="display"><span class="bold">Save the reel</span><span class="thin">Find it later</span></h1>
<p class="lede">Share an Instagram reel to ${app} and it writes the reel down as a card: the places, the prices, the steps. Weeks later, type what you remember and it comes back.</p>
<div class="cta-row"><a class="btn btn-accent" href="${dl.href}">${ICON.download}Download for Android</a><a class="text-link" href="#how">See how it works</a></div>
<p class="meta">${dl.facts} · Android · Free plan: 20 saves a month</p>
</div>
<figure class="stage" role="img" aria-label="A reel about momos, shared to ${app}, becomes a card: Hole-in-the-wall momo spot in Jackson Heights. Momo Point, $15 for two, cash only, with a short summary and the note &ldquo;dinner to try&rdquo;.">
<div class="stage-back"></div>
<div class="reel"><img src="assets/saves/momo-reel.webp" alt="" width="336" height="448"><span class="reel-play">${ICON.play}</span><span class="reel-who">@sample.foodie</span></div>
<svg class="flow" viewBox="0 0 100 90" aria-hidden="true"><path pathLength="1" d="M8 4C8 50 40 74 90 76"/><path pathLength="1" d="M78 66l13 10-14 8"/></svg>
<span class="flow-label">Share to ${app}</span>
<div class="mock-card">
<img src="assets/saves/momos.webp" alt="" width="560" height="420">
<div class="mc">
<p class="mc-top"><span class="cat cat-food">Food &amp; Places</span><span>@sample.foodie</span></p>
<p class="mc-title">Hole-in-the-wall momo spot in Jackson Heights</p>
<ul class="mc-chips"><li>${ICON.pin}Momo Point</li><li>$15 for two</li><li>Cash only</li></ul>
<p class="mc-sum">Steamed Himalayan momos with tomato chutney. Cash only, about $15 for two.</p>
<p class="mc-note"><span>Your note</span>&ldquo;dinner to try&rdquo;</p>
</div>
</div>
</figure>
</section>
<section class="how wrap" id="how">
${phone("how-phone reveal", "pending-light", "A new save in progress: got the reel, listening to it, finding places and steps, card ready.")}
<div class="how-text">
<h2 class="display"><span class="bold">Share it.</span><span class="thin">${app} does the rest</span></h2>
<p class="lede">In Instagram, open the reel and tap</p>
<ol class="path" aria-label="Share, then Share to, then ${app}"><li>Share</li><li>Share to&hellip;</li><li>${icon}${app}</li></ol>
<p class="aside">Or copy the reel's link and paste it in the app. Add a line on why you saved it if you like: search reads that too. No need to wait, the card is written while you keep scrolling.</p>
<ol class="steps">
<li><strong>Got the reel</strong><span>The link and the caption arrive.</span></li>
<li><strong>Listening to it</strong><span>What is said in the reel is turned into text.</span></li>
<li><strong>Finding places and steps</strong><span>Names, addresses, prices and how-tos are picked out.</span></li>
<li><strong>Card ready</strong><span>A title, a short summary and tags, ready to search.</span></li>
</ol>
</div>
</section>
<section class="cards wrap" id="cards">
<h2 class="display"><span class="bold">Every reel</span><span class="thin">becomes a card</span></h2>
<p class="lede">${app} reads the reel's caption, listens to what is said in it and looks at the thumbnail. Then it writes the card.</p>
<div class="anatomy">
<ol class="notes notes-a">
<li><strong>Back to the reel</strong><span>One tap opens the original in Instagram.</span></li>
<li><strong>A title, a category, tags</strong><span>Named for what the reel is about.</span></li>
<li><strong>Places, prices, details</strong><span>Places open in your maps app.</span></li>
</ol>
<div class="anatomy-phone">${phone("cards-phone", "card-light", "A saved reel's card: Hole-in-the-wall momo spot in Jackson Heights, with the place, the price, a short summary, your note and a Directions button.")}<span class="mark m1" aria-hidden="true">1</span><span class="mark m2" aria-hidden="true">2</span><span class="mark m3" aria-hidden="true">3</span><span class="mark mark-r m4" aria-hidden="true">4</span><span class="mark mark-r m5" aria-hidden="true">5</span></div>
<ol class="notes notes-b">
<li><strong>A short summary</strong><span>The gist in a sentence or two. Recipes and how-tos get their steps.</span></li>
<li><strong>Your note</strong><span>Why you saved it, in your own words. Search reads it too.</span></li>
</ol>
</div>
</section>
<section class="search wrap" id="search">
<div class="search-text">
<h2 class="display"><span class="bold">Type what</span><span class="bold">you remember</span><span class="thin">It comes back</span></h2>
<p class="lede">Search reads the whole card and your note, not only the title, and copes with typos and different spellings. Try one:</p>
<div class="queries" hidden>${queries}</div>
<ul class="queries queries-static">${queriesStatic}</ul>
<p class="meta">A demo with sample saves from ${app}'s demo account.</p>
</div>
<div class="search-mock reveal" data-demo>
<div class="sfield">${ICON.search}<span class="sq">${escapeHtml(SEARCH_DEMO[0].q)}</span><span class="caret"></span>${ICON.clear}</div>
<p class="slabel">Best match</p>
<div class="hits" aria-live="polite">
${hits}
</div>
</div>
</section>
<section class="stacks wrap" id="stacks">
<div class="panel stacks-panel">
<div class="stacks-text">
<h2 class="display"><span class="bold">Stacks</span><span class="thin">for trips, food, workouts</span></h2>
<p class="lede">Group saves your way, like &ldquo;Cafes to try&rdquo; or &ldquo;Pacific Northwest trip&rdquo;.</p>
<ul class="perks">
<li><strong>Back for you.</strong> <span>Recent saves, saves without a note yet and older ones you forgot come back on Home.</span></li>
<li><strong>Light or dark.</strong> <span>Pick your reading font and text size too.</span></li>
<li><strong>Offline is fine.</strong> <span>Reels you share offline are saved when you're back online.</span></li>
<li><strong>Yours to keep.</strong> <span>Download your saves, notes and stacks as a file, or delete it all, anytime.</span></li>
<li><strong>No ads, no trackers.</strong> <span>${app} does not ask for your camera, photos, contacts or location.</span></li>
</ul>
</div>
<div class="duo reveal">
${phone("duo-home", "home-light", "Lately's Home screen: a search bar, saves to revisit and recently saved reels.", "home-dark")}
${phone("duo-stacks", "stacks-light", "Lately's Stacks screen: Food and coffee, Job hunt, Pacific Northwest trip and Mobility routine.", null, 1426)}
</div>
</div>
</section>
<section class="dm wrap" id="dm">
<div class="dm-text">
<p class="status">Early testers</p>
<h2 class="h2-plain">Or send the reel by DM to @latelyinsta02</h2>
<p>Connect your Instagram once with a one-time code from the app. After that, tap Share on any reel and send it to ${app}'s account: it's saved to your library and ${app} replies in the chat. A message sent right after becomes the save's note.</p>
<p class="meta">Open to early testers while Meta reviews ${app}'s Instagram access. Sharing to the app works for everyone.</p>
</div>
<figure class="dm-mock reveal" role="img" aria-label="A chat with latelyinsta02: you send a reel, ${app} replies &ldquo;Saved to ${app}. Your card will be ready in about 30 seconds.&rdquo;, and your next message, &ldquo;dinner to try&rdquo;, becomes the note.">
<p class="dm-head">${icon}latelyinsta02</p>
<div class="b b-out b-reel"><img src="assets/saves/momo-reel.webp" alt="" width="336" height="448" loading="lazy"><span>@sample.foodie</span></div>
<p class="b b-in">Saved to ${app}. Your card will be ready in about 30 seconds.</p>
<p class="b b-out">dinner to try</p>
<p class="dm-note">becomes the note on that save</p>
</figure>
</section>
<section class="agents wrap" id="agents">
<div class="band">
<div class="agents-text">
<p class="status status-live">New in ${app} Pro</p>
<h2 class="display"><span class="bold">Ask your AI</span><span class="thin">about your saves</span></h2>
<p class="lede">&ldquo;Plan my Goa trip from my saved reels.&rdquo; Make a read-only key in the app and connect Claude, or any agent that speaks MCP. It searches your saves and builds on them.</p>
<ul class="perks">
<li><strong>Read-only.</strong> <span>An agent can read your cards and notes. It can never change or delete anything.</span></li>
<li><strong>Your key, your call.</strong> <span>Revoke it in the app and it stops working at once.</span></li>
<li><strong>Set up in a minute.</strong> <span>In the app: Account and settings, then API keys under Developer, then Create key. Add ${app} to Claude as an MCP server with that key: one command in Claude Code, or a short config entry in Claude Desktop. Scripts can use the same key with the read-only API.</span></li>
</ul>
</div>
<figure class="chat reveal" role="img" aria-label="Example: you ask an agent to plan a Goa trip from your saved reels; it searches your ${app} saves and answers with a three-day plan built from them.">
<p class="chat-label">Example conversation</p>
<p class="c c-you">Plan my Goa trip from my saved reels.</p>
<p class="c-tool"><code>search_saves("goa")</code><span>6 saves</span></p>
<div class="c c-ai"><p>You saved 6 reels about Goa. Here's a 3-day plan around them:</p><ol><li><strong>Day 1.</strong> Chapora Fort at sunset, then the fish thali place you saved.</li><li><strong>Day 2.</strong> The garden caf&eacute; in Assagao. Rent a scooter: your note says ask for the weekly rate.</li><li><strong>Day 3.</strong> The two beach shacks in Palolem. Both are cash only.</li></ol></div>
</figure>
</div>
</section>
<section class="final wrap" id="download">
<div class="panel final-panel">
<h2 class="display"><span class="bold">Stop losing</span><span class="thin">good reels</span></h2>
<a class="btn btn-accent btn-lg" href="${dl.href}">${ICON.download}Download for Android</a>
<p class="meta">${dl.facts}</p>
<div class="plans">
<div class="plan">
<h3>Free</h3>
<p class="price">$0</p>
<ul>
<li>20 saves a month</li>
<li>Cards, search, stacks and dark mode: all of it</li>
</ul>
</div>
<div class="plan plan-pro">
<h3>${app} Pro</h3>
<p class="price">$4.99<span> a month</span></p>
<p class="price-alt">or $39.99 a year. In India: &#8377;149 a month or &#8377;999 a year.</p>
<ul>
<li>500 saves a month</li>
<li>Read-only keys so Claude and other agents can use your saves</li>
</ul>
</div>
<div class="plan">
<h3>${app} Pro Max</h3>
<p class="status">Coming with Ask ${app}</p>
<p class="price">$9.99<span> a month</span></p>
<p class="price-alt">or $79.99 a year. In India: &#8377;399 a month or &#8377;2,999 a year.</p>
<ul>
<li>2,000 saves a month</li>
<li>Everything in Pro</li>
<li>Ask ${app}: ask about your saves and get plans made from them</li>
</ul>
</div>
</div>
<p class="fine">Android only for now. This is the test build from GitHub; a Google Play listing is on the way. The first time, Android asks you to allow installs from your browser.</p>
</div>
</section>
</main>
<footer class="bottom wrap">
<a class="logo" href="index.html">${icon}${app}</a>
<nav aria-label="Policies"><a href="privacy.html">Privacy</a><a href="terms.html">Terms</a><a href="delete-account.html">Delete account</a></nav>
<div>${email}<p>${app} is not affiliated with Instagram or Meta.</p></div>
</footer>
</body>
</html>
`;
}

function deletePage() {
  const app = escapeHtml(SITE.appName);
  const days = escapeHtml(SITE.deletionDays);
  const body = `<h1>Delete your ${app} account</h1>
<p class="lead">This page is for ${app}, the Android app listed on Google Play as &ldquo;${escapeHtml(SITE.listingTitle)}&rdquo;. You can delete your account and everything in it from the app, or by email without the app.</p>
<div class="note">
<p><strong>Subscribed to ${app} Pro?</strong> Deleting your account does not cancel a Google Play subscription, and neither does uninstalling the app. Cancel it first in <a href="https://play.google.com/store/account/subscriptions">Google Play subscriptions</a> (or Manage subscription in the app), signed in to the Google account you subscribed with.</p>
</div>
<h2 id="in-the-app">Delete it in the app</h2>
<ol>
<li>Open ${app} and tap your profile picture or initial at the top of the Home screen. This opens Account and settings.</li>
<li>Scroll to the bottom and tap <strong>Delete account</strong>.</li>
<li>Tap <strong>Continue</strong>, then <strong>Delete forever</strong>.</li>
</ol>
<p>Your account and its data are deleted right away, and you are signed out. Want a copy first? Download your archive (a JSON file of your saves, notes, cards and stacks) in Account and settings before you delete.</p>
<h2 id="by-email">Delete it without the app</h2>
<p>Email ${emailHtml()} from the address you sign in to ${app} with (for Google sign-in, your Google account's address), with the subject &ldquo;Delete my account&rdquo;. We only act on requests sent from the account's own address. We delete the account and its data within ${days} days and reply when it is done.</p>
<h2 id="what-is-deleted">What is deleted</h2>
<ul>
<li>Your account: your email address, and the name and profile photo Google shared if you signed in with Google.</li>
<li>Your saves (the reel links), your notes, and the search data made from them.</li>
<li>Your stacks, reading settings, monthly save count and plan details, including the subscription updates ${app} received from RevenueCat.</li>
<li>Your latest data archive and any work still queued for your saves.</li>
</ul>
<h2 id="what-is-kept">What is kept</h2>
<ul>
<li>Cards made from a reel's public content are shared by everyone who saved that reel and hold none of your data, so they stay.</li>
<li>Google keeps its own record of any Google Play purchase, under Google's privacy policy.</li>
<li>RevenueCat keeps its purchase record under your account ID (a random identifier, not your name or email) until we delete it. Ask for this in your email, or email us after deleting in the app, and we delete it too.</li>
<li>Copies may remain in our providers' backups for a limited period before they are overwritten.</li>
</ul>
<h2 id="some-data">Delete some data, keep the account</h2>
<ul>
<li><strong>One save:</strong> open its card, tap the &#8942; menu, then Delete. Its link, your note and your copy of the save are deleted.</li>
<li><strong>A note:</strong> open the card and edit the note, or clear it.</li>
<li><strong>A stack:</strong> open the stack and delete it. The saves in it stay in your library.</li>
</ul>
<p>The <a href="privacy.html">privacy policy</a> has the full list of what ${app} stores and <a href="privacy.html#how-long-data-is-kept">how long it is kept</a>.</p>`;
  return page({
    file: "delete-account.html",
    title: `Delete your account | ${SITE.appName}`,
    description: `How to delete your ${SITE.appName} account and its data, in the app or by email.`,
    body,
  });
}

function notFoundPage() {
  return page({
    file: "404.html",
    title: `Page not found | ${SITE.appName}`,
    description: "This page does not exist.",
    body: `<h1>Page not found</h1>\n<p>That page does not exist. Try the <a href="index.html">home page</a>.</p>`,
  });
}

// ----------------------------------------------------------------------- css --

const CSS = `/* Generated by frontend/scripts/build-public-site.js. Colours: the app's Daylight and Espresso tokens. */
:root {
  color-scheme: light dark;
  --canvas: #FFFFFF;
  --raised: #F4F2EE;
  --hairline: #E2DED6;
  --ink: #15130F;
  --ink-2: #5C554A;
  --accent: #E39A1E;
  --accent-text: #8F5700;
  --warm: #FCEFD9;
}
@media (prefers-color-scheme: dark) {
  :root {
    --canvas: #15120F;
    --raised: #29241E;
    --hairline: #3A332B;
    --ink: #F2ECE3;
    --ink-2: #B0A597;
    --accent: #E0961F;
    --accent-text: #F0AE4A;
    --warm: #3A2D1C;
  }
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--canvas);
  color: var(--ink);
  font: 17px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  overflow-wrap: break-word;
}
.wrap { max-width: 42rem; margin: 0 auto; padding-left: 16px; padding-right: 16px; }
.skip { position: absolute; left: -9999px; }
.skip:focus { left: 16px; top: 8px; background: var(--canvas); padding: 8px 12px; z-index: 1; }
header.site { border-bottom: 1px solid var(--hairline); }
header.site .wrap {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px 20px; padding-top: 14px; padding-bottom: 14px;
}
.brand {
  display: inline-flex; align-items: center; gap: 8px;
  color: var(--ink); font-weight: 700; font-size: 1.25rem; text-decoration: none;
}
.brand::before { content: ""; width: 12px; height: 12px; border-radius: 50%; background: var(--accent); }
header nav ul { list-style: none; display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; padding: 0; }
header nav a { color: var(--ink-2); font-size: 0.9375rem; text-decoration: none; padding: 6px 0; display: inline-block; }
header nav a:hover { color: var(--ink); text-decoration: underline; }
header nav a[aria-current="page"] { color: var(--ink); font-weight: 600; }
main { padding-top: 32px; padding-bottom: 48px; }
h1 { font-size: clamp(1.75rem, 7vw, 2.25rem); line-height: 1.2; letter-spacing: -0.01em; margin: 0 0 8px; }
h2 { font-size: 1.25rem; line-height: 1.3; margin: 40px 0 8px; scroll-margin-top: 16px; }
p, ul, ol { margin: 0 0 16px; }
ul, ol { padding-left: 1.25rem; }
li { margin: 0 0 8px; }
li::marker { color: var(--ink-2); }
a { color: var(--accent-text); text-underline-offset: 2px; }
a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 2px; }
strong { font-weight: 650; }
.updated { color: var(--ink-2); font-size: 0.9375rem; }
.lead { font-size: 1.125rem; }
.note { background: var(--warm); border-radius: 12px; padding: 14px 16px 2px; margin: 0 0 24px; }
.toc { background: var(--raised); border-radius: 12px; padding: 14px 16px 6px; margin: 24px 0 8px; }
.toc p { margin: 0 0 8px; font-weight: 600; }
.toc ul { list-style: none; padding: 0; }
.toc li { margin: 0 0 6px; }
.links { list-style: none; padding: 0; }
.links a { display: inline-block; padding: 6px 0; font-weight: 600; }
footer.site { border-top: 1px solid var(--hairline); color: var(--ink-2); font-size: 0.9375rem; }
footer.site .wrap { padding-top: 24px; padding-bottom: 32px; }
footer.site p { margin: 0 0 8px; }
`;

// The landing page keeps the founder's chosen headline style (huge two-line headlines: bold, then
// light italic) and tells the product's story with real app visuals: a reel turning into a card,
// screenshots in phone frames, an annotated card, a working search demo. Marigold (the app's one
// accent) marks the download button, the share arrow and the card's callouts. Colours are the
// app's Daylight and Espresso tokens; fonts are the app's own.
// Espresso applies when the visitor picked dark, or the device is dark and they did not pick light.
const LANDING_DARK = `
  --page: #15120F;
  --panel: #2A2219;
  --ink: #F2ECE3;
  --ink-2: #B0A597;
  --hairline: #3A332B;
  --surface: #1E1A16;
  --chip: #29241E;
  --accent: #E0961F;
  --accent-pressed: #C98516;
  --cat-food: #3B2418;
  --cat-food-ink: #F2A27A;
  --cat-dev: #1F2938;
  --cat-dev-ink: #9DBBF0;
  --bezel: #050403;
  --ring: #3A332B;
  --band: #1E1A16;
  --band-2: #29241E;
  --band-edge: #3A332B;
  --lift: 0 0 0 1px #3A332B, 0 28px 56px -24px rgba(0, 0, 0, 0.75);
`;
const LANDING_CSS = `/* Generated by frontend/scripts/build-public-site.js. Fonts: Bricolage Grotesque and Inter (SIL OFL, assets/fonts). */
@font-face { font-family: "Bricolage Grotesque"; font-weight: 800; font-display: swap; src: url(assets/fonts/bricolage-800.woff) format("woff"); }
@font-face { font-family: "Inter"; font-weight: 300; font-style: italic; font-display: swap; src: url(assets/fonts/inter-300-italic.woff) format("woff"); }
@font-face { font-family: "Inter"; font-weight: 400; font-display: swap; src: url(assets/fonts/inter-400.woff) format("woff"); }
@font-face { font-family: "Inter"; font-weight: 600; font-display: swap; src: url(assets/fonts/inter-600.woff) format("woff"); }
:root {
  color-scheme: light dark;
  --page: #F6F4F0;
  --panel: #FCEFD9;
  --ink: #15130F;
  --ink-2: #5C554A;
  --hairline: #E2DED6;
  --surface: #FFFFFF;
  --chip: #F1EEE8;
  --accent: #E39A1E;
  --accent-pressed: #CC8612;
  --on-accent: #1A1208;
  --cat-food: #FDE3D6;
  --cat-food-ink: #9C3D12;
  --cat-dev: #E4ECF8;
  --cat-dev-ink: #1F4E9C;
  --bezel: #15130F;
  --ring: transparent;
  --band: #15120F;
  --band-2: #1E1A16;
  --band-edge: transparent;
  --band-ink: #F2ECE3;
  --band-ink-2: #B0A597;
  --band-line: #3A332B;
  --lift: 0 1px 2px rgba(21, 19, 15, 0.06), 0 28px 56px -24px rgba(21, 19, 15, 0.38);
  --out: cubic-bezier(0.16, 1, 0.3, 1);
}
.shot-dark, .theme-toggle .sun { display: none; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {${LANDING_DARK}}
  :root:not([data-theme="light"]) .shot-light, :root:not([data-theme="light"]) .theme-toggle .moon { display: none; }
  :root:not([data-theme="light"]) .shot-dark, :root:not([data-theme="light"]) .theme-toggle .sun { display: block; }
}
:root[data-theme="dark"] {${LANDING_DARK}}
:root[data-theme="dark"] .shot-light, :root[data-theme="dark"] .theme-toggle .moon { display: none; }
:root[data-theme="dark"] .shot-dark, :root[data-theme="dark"] .theme-toggle .sun { display: block; }
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"] { color-scheme: dark; }
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body {
  margin: 0; background: var(--page); color: var(--ink); overflow-x: hidden;
  font: 400 17px/1.55 Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
img { display: block; max-width: 100%; height: auto; }
a { color: inherit; }
:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; border-radius: 6px; }
p { margin: 0 0 16px; }
h1, h2 { text-wrap: balance; }
.skip { position: absolute; left: -9999px; }
.skip:focus { left: 16px; top: 8px; background: var(--page); padding: 8px 12px; z-index: 10; }
.wrap { max-width: 1200px; margin-left: auto; margin-right: auto; padding-left: 16px; padding-right: 16px; }
section[id] { scroll-margin-top: 12px; }

/* Header */
.top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 14px; padding-bottom: 14px; }
.logo {
  display: inline-flex; align-items: center; gap: 10px; text-decoration: none;
  font: 800 1.375rem/1 "Bricolage Grotesque", system-ui, sans-serif; letter-spacing: -0.01em;
}
.logo img { width: 32px; height: 32px; border-radius: 8px; }
.top nav { display: none; gap: 32px; }
.top nav a, .bottom nav a { text-decoration: none; font-size: 0.9375rem; padding: 8px 0; }
.top nav a:hover, .bottom nav a:hover { text-decoration: underline; text-underline-offset: 4px; }
.top-actions { display: flex; align-items: center; gap: 8px; }

/* Buttons and links */
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-height: 52px; padding: 14px 26px;
  border-radius: 999px; font: 600 1.0625rem/1 Inter, system-ui, sans-serif; text-decoration: none; white-space: nowrap;
  transition: background-color 0.15s ease-out, color 0.15s ease-out, transform 0.15s var(--out);
}
.btn svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.btn:active { transform: scale(0.97); }
.btn-accent { background: var(--accent); color: var(--on-accent); }
.btn-accent:hover { background: var(--accent-pressed); }
.btn-line { min-height: 44px; padding: 10px 18px; font-size: 0.9375rem; border: 1.5px solid var(--ink); }
.btn-line:hover { background: var(--ink); color: var(--page); }
.btn-lg { min-height: 60px; padding: 18px 34px; font-size: 1.125rem; }
.text-link {
  display: inline-block; padding: 12px 0; font-weight: 600;
  text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 6px;
}
.text-link:hover { text-decoration-color: var(--accent); }
.theme-toggle {
  display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; padding: 0;
  border: 1.5px solid var(--ink); border-radius: 50%; background: transparent; color: var(--ink); cursor: pointer;
}
.theme-toggle[hidden] { display: none; }
.theme-toggle svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }

/* Type */
.display { margin: 0; font-weight: 400; line-height: 0.95; text-transform: uppercase; }
.display .bold { display: block; font-family: "Bricolage Grotesque", system-ui, sans-serif; font-weight: 800; letter-spacing: -0.025em; }
.display .thin { display: block; font-family: Inter, system-ui, sans-serif; font-weight: 300; font-style: italic; letter-spacing: -0.035em; }
.lede { font-size: 1.125rem; color: var(--ink-2); max-width: 34rem; margin: 20px 0 28px; }
.meta { color: var(--ink-2); font-size: 0.875rem; margin: 14px 0 0; }
.status {
  display: inline-block; margin: 0 0 18px; padding: 6px 12px; border-radius: 8px;
  background: var(--chip); font-size: 0.8125rem; font-weight: 600; line-height: 1.3;
}
.h2-plain {
  margin: 0 0 16px; font: 800 clamp(1.75rem, 6.4vw, 2.75rem)/1.08 "Bricolage Grotesque", system-ui, sans-serif;
  letter-spacing: -0.02em;
}
.perks { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; max-width: 36rem; }
.perks strong { font-weight: 600; }
.perks span { color: var(--ink-2); }
.cat { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 0.8125rem; font-weight: 600; line-height: 1.3; }
.cat-food { background: var(--cat-food); color: var(--cat-food-ink); }
.cat-dev { background: var(--cat-dev); color: var(--cat-dev-ink); }
.panel { background: var(--panel); border-radius: 28px; }

/* Phone frame around a screenshot */
.phone {
  margin: 0; position: relative; padding: 8px; border-radius: 15% / 7%; background: var(--bezel);
  box-shadow: 0 0 0 1px var(--ring), 0 40px 60px -36px rgba(21, 19, 15, 0.55);
}
.phone::before {
  content: ""; position: absolute; top: 2.8%; left: 50%; width: 3.4%; aspect-ratio: 1; margin-left: -1.7%;
  border-radius: 50%; background: #000; z-index: 1;
}
/* Radii and the camera dot are relative, so small phones keep the same proportions as big ones. */
.phone img { width: 100%; border-radius: 12.5% / 5.8%; }

/* Hero: a reel turning into a card */
.hero { display: grid; gap: 40px; padding-top: 16px; padding-bottom: 72px; }
.hero h1 { font-size: clamp(2.4rem, 10.4vw, 6rem); }
.hero .lede { color: var(--ink); font-size: 1.1875rem; margin-top: 22px; }
.cta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 24px; }
.stage { position: relative; margin: 0; width: 100%; max-width: 560px; justify-self: center; padding: 12px 0 8px; }
.stage-back { position: absolute; top: 72px; right: -8px; bottom: -16px; left: 24px; border-radius: 28px; background: var(--panel); }
.reel {
  position: absolute; left: 0; top: 18px; z-index: 1; width: 100px; border-radius: 14px; overflow: hidden;
  transform: rotate(-6deg); box-shadow: var(--lift);
}
.reel img { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; }
.reel-play {
  position: absolute; top: 7px; right: 7px; width: 24px; height: 24px; display: grid; place-items: center;
  border-radius: 50%; background: rgba(21, 19, 15, 0.55);
}
.reel-play svg { width: 12px; height: 12px; fill: #FFFFFF; }
.reel-who {
  position: absolute; left: 8px; right: 6px; bottom: 7px; color: #FFFFFF; font-size: 0.6875rem; font-weight: 600;
  line-height: 1.2; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.flow { position: absolute; left: 42px; top: 168px; width: 64px; height: 58px; overflow: visible; z-index: 2; }
.flow path { fill: none; stroke: var(--accent); stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }
.flow-label { display: none; }
.mock-card {
  position: relative; z-index: 3; margin-left: auto; width: calc(100% - 112px); max-width: 340px;
  background: var(--surface); border-radius: 22px; overflow: hidden; box-shadow: var(--lift);
}
.mock-card > img { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; }
.mc { padding: 14px 16px 16px; }
.mc > * { margin: 0 0 10px; }
.mc > :last-child { margin-bottom: 0; }
.mc-top { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; color: var(--ink-2); font-size: 0.8125rem; }
.mc-title { font: 800 1.125rem/1.2 "Bricolage Grotesque", system-ui, sans-serif; letter-spacing: -0.01em; }
.mc-chips { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.mc-chips li { display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 999px; background: var(--chip); font-size: 0.8125rem; line-height: 1.3; }
.mc-chips svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; }
.mc-sum { font-size: 0.875rem; line-height: 1.45; color: var(--ink-2); }
.mc-note { border: 1px solid var(--hairline); border-radius: 14px; padding: 9px 12px; font-size: 0.875rem; font-style: italic; }
.mc-note span { display: block; font-style: normal; font-weight: 600; font-size: 0.75rem; margin-bottom: 2px; }

/* How it works */
.how { display: grid; gap: 48px; padding-top: 56px; padding-bottom: 72px; }
.how h2 { font-size: clamp(2.2rem, 9.2vw, 4rem); }
.how .lede { margin-bottom: 14px; }
.how-phone { order: 2; justify-self: center; width: min(280px, 74vw); }
.path { list-style: none; margin: 0 0 20px; padding: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 30px; }
.path li {
  position: relative; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 14px;
  border-radius: 12px; background: var(--surface); border: 1px solid var(--hairline); font-weight: 600; font-size: 0.9375rem;
}
.path li + li::before { content: "\\2192"; position: absolute; left: -22px; color: var(--ink-2); font-weight: 400; }
.path img { width: 22px; height: 22px; border-radius: 6px; }
.aside { color: var(--ink-2); max-width: 34rem; }
.steps { list-style: none; margin: 28px 0 0; padding: 0; max-width: 34rem; counter-reset: step; }
.steps li { position: relative; counter-increment: step; padding: 0 0 22px 48px; }
.steps li::before {
  content: counter(step); position: absolute; left: 0; top: -2px; width: 30px; height: 30px; border-radius: 50%;
  display: grid; place-items: center; background: var(--ink); color: var(--page);
  font: 800 0.875rem/1 "Bricolage Grotesque", system-ui, sans-serif;
}
.steps li::after { content: ""; position: absolute; left: 14px; top: 34px; bottom: 2px; width: 2px; border-radius: 1px; background: var(--hairline); }
.steps li:last-child { padding-bottom: 0; }
.steps li:last-child::after { display: none; }
.steps li:last-child::before { background: var(--accent); color: var(--on-accent); }
.steps strong { display: block; font-weight: 600; }
.steps span { color: var(--ink-2); }

/* The card, annotated */
.cards { padding-top: 56px; padding-bottom: 72px; }
.cards h2 { font-size: clamp(2.2rem, 9.2vw, 4.4rem); text-align: center; }
.cards .lede { text-align: center; margin-left: auto; margin-right: auto; margin-bottom: 40px; }
.anatomy { counter-reset: note; display: grid; gap: 36px; justify-items: center; }
.anatomy-phone { position: relative; order: -1; width: min(280px, 72vw); }
.notes { list-style: none; margin: 0; padding: 0; display: grid; gap: 18px; width: 100%; max-width: 30rem; }
.notes li { position: relative; counter-increment: note; padding-left: 44px; }
.notes li::before { content: counter(note); position: absolute; left: 0; top: -1px; }
.notes li::before, .mark {
  width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center;
  background: var(--accent); color: var(--on-accent); font: 800 0.875rem/1 "Bricolage Grotesque", system-ui, sans-serif;
}
.notes strong { display: block; font-weight: 600; }
.notes span { color: var(--ink-2); }
.mark { position: absolute; left: -14px; margin-top: -14px; box-shadow: 0 0 0 4px var(--page); }
.mark-r { left: auto; right: -14px; }
.m1 { top: 45%; }
.m2 { top: 58.5%; }
.m3 { top: 70%; }
.m4 { top: 76.5%; }
.m5 { top: 88%; }

/* Search demo */
.search { display: grid; gap: 40px; padding-top: 56px; padding-bottom: 72px; }
.search h2 { font-size: clamp(2.2rem, 9.2vw, 4rem); }
.queries { list-style: none; margin: 0 0 4px; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
.queries[hidden] { display: none; }
.queries button, .queries li {
  min-height: 44px; padding: 11px 14px; border: 1px solid var(--hairline); border-radius: 999px;
  background: var(--surface); color: var(--ink); font: 400 0.875rem/1.3 Inter, system-ui, sans-serif;
}
.queries button { cursor: pointer; transition: background-color 0.15s ease-out, border-color 0.15s ease-out; }
.queries button:hover { border-color: var(--ink); }
.queries button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--page); }
.queries button::before, .queries li::before { content: "\\201C"; }
.queries button::after, .queries li::after { content: "\\201D"; }
.search-mock {
  width: 100%; max-width: 440px; justify-self: center; padding: 16px; border-radius: 28px;
  background: var(--surface); box-shadow: var(--lift);
}
.sfield {
  display: flex; align-items: center; gap: 10px; min-height: 54px; padding: 12px 14px; border-radius: 16px;
  border: 1.5px solid var(--hairline); background: var(--chip); font-size: 1.0625rem;
}
.sfield svg { flex: none; width: 20px; height: 20px; fill: none; stroke: var(--ink-2); stroke-width: 2; stroke-linecap: round; }
.sfield .clear { margin-left: auto; }
.sq { min-width: 0; overflow: hidden; white-space: nowrap; }
.caret { flex: none; width: 2px; height: 1.25em; margin-left: -8px; background: var(--accent); visibility: hidden; }
.typing .caret { visibility: visible; }
.slabel { margin: 16px 4px 10px; color: var(--ink-2); font-size: 0.9375rem; font-weight: 600; }
.hits { transition: opacity 0.15s ease-out; }
.typing .hits { opacity: 0.3; }
.hit { border: 1px solid var(--hairline); border-radius: 18px; overflow: hidden; }
.hit[hidden] { display: none; }
.hit img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; }
.hit-body { padding: 14px 16px 16px; }
.hit-title { margin: 0 0 10px; font: 800 1.25rem/1.2 "Bricolage Grotesque", system-ui, sans-serif; letter-spacing: -0.01em; }
.hit-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 0 0 12px; color: var(--ink-2); font-size: 0.875rem; }
.why { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.why li { padding: 5px 11px; border-radius: 999px; background: var(--chip); font-size: 0.8125rem; line-height: 1.3; }

/* Stacks and the rest */
.stacks { padding-top: 24px; padding-bottom: 24px; }
.stacks-panel { overflow: hidden; display: grid; gap: 40px; padding: 44px 20px 0; }
.stacks h2 { font-size: clamp(2.1rem, 8.6vw, 3.8rem); }
/* The two phones rise from the panel's bottom edge, which cuts them off. */
.duo { display: flex; justify-content: center; gap: 14px; height: min(calc((100vw - 72px) * 0.8), 470px); overflow: hidden; }
.duo .phone { flex: none; align-self: flex-start; width: min(47%, 250px); box-shadow: 0 0 0 1px var(--ring); }
.duo .duo-home { margin-top: 72px; }
.duo .duo-stacks { margin-top: 20px; }

/* Save by DM */
.dm { display: grid; gap: 40px; padding-top: 88px; padding-bottom: 88px; }
.dm-text > p:not(.status):not(.meta) { max-width: 34rem; }
.dm-mock {
  margin: 0; width: 100%; max-width: 380px; justify-self: center; display: flex; flex-direction: column; gap: 10px;
  padding: 14px 16px 18px; border-radius: 28px; background: var(--surface); box-shadow: var(--lift);
}
.dm-head { display: flex; align-items: center; gap: 10px; margin: 0 0 6px; padding: 2px 2px 12px; border-bottom: 1px solid var(--hairline); font-weight: 600; }
.dm-head img { width: 32px; height: 32px; border-radius: 50%; }
.b { margin: 0; max-width: 80%; padding: 10px 14px; border-radius: 20px; font-size: 0.9375rem; line-height: 1.4; }
.b-in { align-self: flex-start; background: var(--chip); border-bottom-left-radius: 6px; }
.b-out { align-self: flex-end; background: var(--ink); color: var(--page); border-bottom-right-radius: 6px; }
.b-reel { width: 156px; padding: 6px; }
.b-reel img { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border-radius: 15px; }
.b-reel span { display: block; padding: 8px 6px 3px; font-size: 0.8125rem; }
.dm-note { align-self: flex-end; margin: -4px 6px 0; color: var(--ink-2); font-size: 0.75rem; }

/* Agents (Lately Pro: API keys and the MCP server) */
.agents { padding-top: 24px; padding-bottom: 24px; }
.band {
  display: grid; gap: 40px; padding: 44px 20px; border-radius: 28px; border: 1px solid var(--band-edge);
  background: var(--band); color: var(--band-ink);
}
.band h2 { font-size: clamp(2.2rem, 9.2vw, 4rem); }
.band .lede, .band .perks span { color: var(--band-ink-2); }
.band :focus-visible { outline-color: var(--band-ink); }
.status-live { background: var(--accent); color: var(--on-accent); }
.chat {
  margin: 0; display: flex; flex-direction: column; gap: 12px; padding: 18px; border-radius: 22px;
  border: 1px solid var(--band-line); background: var(--band-2); font-size: 0.9375rem; line-height: 1.5;
}
.chat-label { margin: 0; color: var(--band-ink-2); font-size: 0.75rem; }
.c { margin: 0; padding: 12px 14px; border-radius: 16px; }
.c-you { align-self: flex-end; max-width: 88%; background: var(--band-ink); color: var(--band); border-bottom-right-radius: 6px; }
.c-tool {
  margin: 0; display: flex; justify-content: space-between; gap: 12px; padding: 9px 12px;
  border: 1px dashed var(--band-line); border-radius: 12px; color: var(--band-ink-2); font-size: 0.8125rem;
}
.c-tool code { color: var(--band-ink); font: 0.8125rem/1.4 ui-monospace, "Cascadia Mono", Consolas, monospace; }
.c-tool span { white-space: nowrap; }
.c-ai { padding: 0 2px; }
.c-ai p { margin: 0; }
.c-ai ol { margin: 10px 0 0; padding-left: 1.25rem; display: grid; gap: 8px; }
.c-ai strong { font-weight: 600; }

/* Download and the plans: Free, Pro, Pro Max (#60) */
.final { padding-top: 24px; padding-bottom: 24px; }
.final-panel { padding: 64px 20px 44px; text-align: center; }
.final h2 { font-size: clamp(2.4rem, 11vw, 6rem); margin-bottom: 36px; }
.plans { display: grid; gap: 12px; max-width: 1000px; margin: 40px auto 0; text-align: left; }
.plan { padding: 20px; border-radius: 20px; background: var(--surface); }
.plan-pro { box-shadow: inset 0 0 0 2px var(--accent); }
.plan h3 { margin: 0 0 8px; font: 800 1.25rem/1.2 "Bricolage Grotesque", system-ui, sans-serif; }
.plan .status { margin: 0 0 10px; }
.price { margin: 0; font: 800 1.75rem/1.1 "Bricolage Grotesque", system-ui, sans-serif; letter-spacing: -0.02em; }
.price span { font: 400 0.9375rem/1 Inter, system-ui, sans-serif; color: var(--ink-2); letter-spacing: 0; }
.price-alt { margin: 6px 0 0; color: var(--ink-2); font-size: 0.875rem; }
.plan ul { margin: 14px 0 0; padding-left: 1.1rem; display: grid; gap: 6px; color: var(--ink-2); }
@media (min-width: 900px) { .plans { grid-template-columns: repeat(3, 1fr); } }
.fine { max-width: 40rem; margin: 28px auto 0; color: var(--ink-2); font-size: 0.875rem; }

.bottom {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 40px;
  padding-top: 40px; padding-bottom: 48px; color: var(--ink-2); font-size: 0.9375rem;
}
.bottom .logo { color: var(--ink); }
.bottom nav { display: flex; flex-wrap: wrap; gap: 4px 28px; }
.bottom p { margin: 0; }

@media (min-width: 600px) {
  .wrap { padding-left: 24px; padding-right: 24px; }
  .final-panel { padding: 96px 40px 64px; }
}
/* From tablet up the hero stage has room for the full layout: the reel on the left, the card on
   the right, the arrow and its label between them. */
@media (min-width: 640px) {
  .stage { height: 560px; padding: 0; }
  .stage-back { top: 64px; right: 0; bottom: 24px; left: 72px; border-radius: 32px; }
  .reel { left: 4px; top: 56px; width: 168px; border-radius: 18px; }
  .reel-play { width: 30px; height: 30px; top: 10px; right: 10px; }
  .reel-play svg { width: 14px; height: 14px; }
  .reel-who { font-size: 0.8125rem; left: 12px; bottom: 10px; }
  .flow { left: 78px; top: 300px; width: 104px; height: 92px; }
  .flow-label {
    display: block; position: absolute; left: 0; top: 410px; z-index: 2; padding: 6px 12px; border-radius: 8px;
    background: var(--surface); box-shadow: var(--lift); font-size: 0.8125rem; font-weight: 600;
  }
  .mock-card { position: absolute; right: 20px; top: 16px; width: 340px; margin: 0; }
  .mc { padding: 16px 18px 18px; }
  .mc-title { font-size: 1.3125rem; }
}
@media (min-width: 1000px) {
  .wrap { padding-left: 24px; padding-right: 24px; }
  .top { padding-top: 18px; padding-bottom: 18px; }
  .top nav { display: flex; }
  .hero { grid-template-columns: minmax(0, 1fr) 540px; align-items: center; gap: 40px; padding-top: 32px; padding-bottom: 96px; }
  .hero h1 { font-size: clamp(2.4rem, calc((100vw - 640px) / 7.4), 5rem); }
  .how { grid-template-columns: 300px minmax(0, 1fr); gap: 96px; align-items: center; padding-top: 64px; padding-bottom: 120px; }
  .how-phone { order: 0; width: 100%; }
  .cards { padding-top: 96px; padding-bottom: 120px; }
  .anatomy { grid-template-columns: minmax(0, 1fr) 300px minmax(0, 1fr); align-items: center; gap: 64px; }
  .anatomy-phone { order: 0; width: 100%; }
  .notes { gap: 44px; }
  .notes-a { text-align: right; }
  .notes-a li { padding: 0 44px 0 0; }
  .notes-a li::before { left: auto; right: 0; }
  .search { grid-template-columns: minmax(0, 1fr) 440px; gap: 96px; align-items: center; padding-top: 120px; padding-bottom: 120px; }
  .stacks-panel { grid-template-columns: minmax(0, 1fr) 520px; gap: 48px; padding: 72px 0 0 64px; }
  .stacks-text { padding-bottom: 72px; }
  .duo { height: 470px; align-self: end; }
  .dm { grid-template-columns: 400px minmax(0, 1fr); gap: 96px; align-items: center; padding-top: 120px; padding-bottom: 120px; }
  .dm-mock { order: -1; }
  .band { grid-template-columns: minmax(0, 1fr) 460px; gap: 72px; align-items: center; padding: 80px 64px; }
}

/* Motion: the hero plays once (reel in, arrow drawn, card written), sections rise in as they
   scroll into view where the browser supports scroll-driven animations. Nothing loops. */
@media (prefers-reduced-motion: no-preference) {
  .stage-back { animation: fade 0.8s var(--out) both; }
  .reel { animation: reel-in 0.7s var(--out) 0.15s both; }
  .flow path { stroke-dasharray: 1; stroke-dashoffset: 1; animation: draw 0.45s cubic-bezier(0.65, 0, 0.35, 1) 0.6s forwards; }
  .flow path + path { animation-delay: 1s; animation-duration: 0.2s; }
  .flow-label { animation: fade 0.4s ease-out 1.05s both; }
  .mock-card { animation: card-in 0.8s var(--out) 0.85s both; }
  .mc > * { animation: rise 0.5s var(--out) both; }
  .mc > :nth-child(1) { animation-delay: 1.15s; }
  .mc > :nth-child(2) { animation-delay: 1.25s; }
  .mc > :nth-child(3) { animation-delay: 1.35s; }
  .mc > :nth-child(4) { animation-delay: 1.45s; }
  .mc > :nth-child(5) { animation-delay: 1.55s; }
  .typing .caret { animation: blink 0.9s steps(1) infinite; }
  .hit:not([hidden]) { animation: rise 0.4s var(--out) both; }
  @supports (animation-timeline: view()) {
    .reveal { animation: rise linear both; animation-timeline: view(); animation-range: entry 0% entry 55%; }
  }
}
@keyframes fade { from { opacity: 0; } }
@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
@keyframes reel-in { from { opacity: 0; transform: translateX(-20px) rotate(-12deg); } }
@keyframes card-in { from { opacity: 0; transform: translateY(28px) scale(0.96); } }
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes blink { 50% { opacity: 0; } }
`;

// The landing page's light/dark switch. Loaded in <head> so a saved choice applies before the first
// paint; the button stays hidden when scripts don't run, and the page then follows the device.
const THEME_JS = `// Generated by frontend/scripts/build-public-site.js: the landing page's light/dark switch.
(function () {
  var root = document.documentElement;
  var KEY = "lately-theme";
  var dark = window.matchMedia("(prefers-color-scheme: dark)");
  try {
    var saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") root.setAttribute("data-theme", saved);
  } catch (e) {}
  function current() {
    return root.getAttribute("data-theme") || (dark.matches ? "dark" : "light");
  }
  document.addEventListener("DOMContentLoaded", function () {
    var button = document.querySelector(".theme-toggle");
    if (!button) return;
    function label() {
      button.setAttribute("aria-label", current() === "dark" ? "Switch to light mode" : "Switch to dark mode");
    }
    button.addEventListener("click", function () {
      var next = current() === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem(KEY, next); } catch (e) {}
      label();
    });
    if (dark.addEventListener) dark.addEventListener("change", label);
    label();
    button.hidden = false;
  });
})();
`;

// The landing page's search demo: a query button types its query into the mock search field, then
// shows that query's sample card. The first query types itself once when the demo scrolls into
// view. Without scripts the buttons stay hidden and the first card shows with the queries as text.
const LANDING_JS = `// Generated by frontend/scripts/build-public-site.js: the landing page's search demo.
(function () {
  var demo = document.querySelector("[data-demo]");
  if (!demo) return;
  var field = demo.querySelector(".sq");
  var hits = demo.querySelectorAll(".hit");
  var buttons = document.querySelectorAll("[data-q]");
  var group = document.querySelector(".queries[hidden]");
  var plain = document.querySelector(".queries-static");
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var timer = null;
  function show(i) {
    for (var n = 0; n < hits.length; n++) hits[n].hidden = n !== i;
    for (var b = 0; b < buttons.length; b++) buttons[b].setAttribute("aria-pressed", String(b === i));
  }
  function run(i) {
    var text = buttons[i].textContent;
    clearInterval(timer);
    show(i);
    if (reduce) { field.textContent = text; return; }
    var k = 0;
    field.textContent = "";
    demo.classList.add("typing");
    timer = setInterval(function () {
      k += 1;
      field.textContent = text.slice(0, k);
      if (k >= text.length) {
        clearInterval(timer);
        demo.classList.remove("typing");
      }
    }, 45);
  }
  for (var b = 0; b < buttons.length; b++) {
    buttons[b].addEventListener("click", run.bind(null, b));
  }
  if (group) group.hidden = false;
  if (plain) plain.hidden = true;
  if (!reduce && "IntersectionObserver" in window) {
    var seen = new IntersectionObserver(function (entries) {
      if (!entries[0].isIntersecting) return;
      seen.disconnect();
      run(0);
    }, { threshold: 0.6 });
    seen.observe(demo);
  }
})();
`;

// Hosts that read it (Netlify, Cloudflare Pages) add these headers; elsewhere it is ignored.
const HEADERS = `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
`;

// ---------------------------------------------------------------------- main --

function buildPublicSite({ strict = false } = {}) {
  const files = {
    "index.html": landingPage(),
    "privacy.html": legalPage(
      "privacy",
      "Privacy Policy",
      `What ${SITE.appName} stores, who helps process it, and how to delete it.`,
      `<div class="note"><p>To delete your account and its data, in the app or without it, see <a href="delete-account.html">Delete your account</a>.</p></div>`,
    ),
    "terms.html": legalPage("terms", "Terms of Service", `The terms for using ${SITE.appName} and ${SITE.appName} Pro.`),
    "delete-account.html": deletePage(),
    "404.html": notFoundPage(),
    "style.css": CSS,
    "landing.css": LANDING_CSS,
    "theme.js": THEME_JS,
    "landing.js": LANDING_JS,
    _headers: HEADERS,
  };
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(OUT, name), content);
  console.log(`wrote docs/site/ (${Object.keys(files).join(", ")})`);

  const left = Object.entries(SITE)
    .filter(([, v]) => isPlaceholder(v))
    .map(([k, v]) => `${k} ${v}`);
  if (left.length) {
    const msg = `docs/site still has placeholders: ${left.join(", ")} (set LATELY_SUPPORT_EMAIL / LATELY_DELETION_DAYS)`;
    if (strict) throw new Error(msg);
    console.warn(`warning: ${msg}`);
  }
}

module.exports = { buildPublicSite, parseMarkdown, blocksToHtml };

if (require.main === module) {
  try {
    buildPublicSite({ strict: process.argv.includes("--strict") });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
