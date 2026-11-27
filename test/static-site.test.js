import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const publicDirectory = root;
const html = readFileSync(path.join(publicDirectory, "index.html"), "utf8").replace(/\r\n?/g, "\n");
const headers = readFileSync(path.join(publicDirectory, "_headers"), "utf8");
const activeHtml = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<template\b[^>]*>[\s\S]*?<\/template>/g, "");

test("homepage stays static with only dependency-free EdgeOne APIs and no old server or ASCII data", () => {
  for (const file of [
    "server.js", "package-lock.json", ".env.example",
    "lib/ascii.js", "lib/fetch-public.js", "lib/security-headers.js",
    "scripts/convert-ascii.js", "data/ascii/badapple.json.gz"
  ]) assert.equal(existsSync(path.join(root, file)), false, file);
  assert.ok(existsSync(path.join(publicDirectory, ".nojekyll")));
  assert.equal(readFileSync(path.join(publicDirectory, "CNAME"), "utf8").trim(), "nxlabtw.com");
  const workflow = readFileSync(path.join(root, ".github/workflows/pages.yml"), "utf8");
  assert.match(workflow, /path: \./);
  assert.doesNotMatch(workflow, /path: public/);
  assert.equal(existsSync(path.join(root, "public", "index.html")), false);
  assert.doesNotMatch(workflow, /npm|server\.js|setup-node/);
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, "module");
  assert.deepEqual(manifest.dependencies || {}, {});
  assert.deepEqual(manifest.devDependencies || {}, {});
  assert.equal(manifest.scripts.start, undefined);
  const config = JSON.parse(readFileSync(path.join(root, "edgeone.json"), "utf8"));
  assert.equal(config.outputDirectory, ".");
  assert.equal(config.buildCommand, "");
  assert.equal(config.installCommand, "");
  assert.deepEqual(readdirSync(path.join(root, "edge-functions")).sort(), ["ip.js", "ipinfo", "ipinfo.js"]);
  assert.deepEqual(readdirSync(path.join(root, "edge-functions", "ipinfo")), ["[ip].js"]);
});

test("local homepage images, scripts and stylesheets exist in the publish directory", () => {
  const tags = html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"]+)"/gi);
  for (const [, url] of tags) {
    if (!url.startsWith("/") || url.startsWith("//")) continue;
    assert.ok(existsSync(path.join(publicDirectory, url.split(/[?#]/)[0])), url);
  }
  assert.doesNotMatch(html, /(?:fetch\(|href=|src=)[^\n]*(?:\/api\/|\/ascii\/|\/ipinfo)/);
  assert.equal((activeHtml.match(/class="project" /g) || []).length, 3);
});

test("EdgeOne preserves security headers and scopes Onion discovery to the homepage", () => {
  const config = JSON.parse(readFileSync(path.join(root, "edgeone.json"), "utf8"));
  const rule = config.headers.find(rule => rule.source === "/*");
  assert.ok(rule);
  const globalBlock = headers.split(/\r?\n\s*\r?\n/)[0];
  const expected = globalBlock.split(/\r?\n/).map(line => line.match(/^\s+([\w-]+):\s*(.+)$/))
    .filter(Boolean).map(([, key, value]) => ({ key, value }));
  assert.deepEqual(rule.headers, expected);
  assert.ok(rule.headers.every(header => header.value.length <= 1000));
  assert.ok(rule.headers.every(header => header.key !== "Onion-Location"));
  const onionUrl = "http://nxlabtwhcegzi5f65qb6ri4iv72rtdp5q7s4w457pahcohtmegjregqd.onion/";
  const discoveryRules = config.headers.filter(rule => rule.source !== "/*");
  assert.deepEqual(discoveryRules.map(rule => rule.source), ["/", "/index.html"]);
  for (const scoped of discoveryRules) {
    assert.deepEqual(scoped.headers, [{ key: "Onion-Location", value: onionUrl }]);
    assert.ok(headers.includes(scoped.source + "\n  Onion-Location: " + onionUrl) ||
      headers.includes(scoped.source + "\r\n  Onion-Location: " + onionUrl));
  }
  assert.doesNotMatch(rule.headers.find(header => header.key === "Content-Security-Policy").value,
    /unsafe-inline|unsafe-eval|upgrade-insecure-requests|connect-src[^;]*http:/);
});

test("meta CSP and static host headers authorize the exact unchanged inline blocks", () => {
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(policy);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|upgrade-insecure-requests|frame-ancestors/);
  for (const file of readdirSync(publicDirectory).filter(name => name.endsWith(".html"))) {
    const source = readFileSync(path.join(publicDirectory, file), "utf8").replace(/\r\n?/g, "\n");
    for (const tag of ["script", "style"]) {
      const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "gi");
      for (const [, body] of source.matchAll(pattern)) {
        if (!body.trim()) continue;
        const hash = "'sha256-" + createHash("sha256").update(body).digest("base64") + "'";
        assert.ok(policy.includes(hash), file + " " + tag);
        assert.ok(headers.includes(hash), "host header " + file + " " + tag);
      }
    }
  }
  assert.match(headers, /frame-ancestors 'none'/);
  for (const name of ["Strict-Transport-Security", "X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy"]) {
    assert.ok(headers.includes(name + ":"), name);
  }
});

test("AtlasNote leads the visible project list with its real URL and three localized descriptions", () => {
  const cards = [...activeHtml.matchAll(/<a class="project"[^>]*>[\s\S]*?<\/a>/g)].map(match => match[0]);
  assert.deepEqual(cards.map(card => card.match(/<h3>([^<]+)<\/h3>/)[1]), ["AtlasNote", "Neutron — ACMTN", "Browzen"]);
  assert.deepEqual(cards.map(card => card.match(/class="number">([^<]+)/)[1]), ["01", "02", "03"]);
  assert.match(cards[0], /href="https:\/\/atlasnote\.nxlabtw\.com"/);
  assert.doesNotMatch(cards[0], /localhost/);
  const descriptions = [...html.matchAll(/projectAtlasNote: "([^"]+)"/g)].map(match => match[1]);
  assert.equal(descriptions.length, 3);
  for (const copy of descriptions) {
    assert.match(copy, /images|圖片|画像/);
    assert.match(copy, /encrypt|加密|暗号化/i);
    assert.match(copy, /cross-device|跨裝置|複数の端末/i);
  }
});

test("homepage leads with website development and displays genuine project previews", () => {
  assert.match(activeHtml, /Web Design & Development/);
  assert.match(activeHtml, /class="hero-action primary" href="mailto:mail@nxlabtw.com"/);
  assert.match(activeHtml, /class="hero-action" href="#projects"/);
  assert.match(activeHtml, /class="service-email" href="mailto:mail@nxlabtw.com"/);
  assert.doesNotMatch(html, /service@nxlabtw\.com/);
  assert.match(activeHtml, /Security from the start/);
  assert.match(activeHtml, /Selected work/);
  assert.match(activeHtml, /atlasnote-work\.jpg/);
  assert.match(activeHtml, /neutron-work\.jpg/);
  assert.match(activeHtml, /Windows app/);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  assert.deepEqual(graph.filter(entry => entry["@type"] === "Service").map(entry => entry.serviceType), ["Website design and development"]);
  assert.equal(graph.find(entry => entry["@type"] === "Organization").contactPoint[0].email, "mail@nxlabtw.com");
  const stylesheet = readFileSync(path.join(root, "assets/home-studio.css"), "utf8");
  assert.match(stylesheet, /galaxy-hero\.webp/);
  assert.ok(existsSync(path.join(root, "assets/galaxy-hero.webp")));
  assert.doesNotMatch(stylesheet, /grayscale|black-hole/);
  assert.match(stylesheet, /prefers-reduced-motion: reduce/);
});

test("Onion entry is restored while paused projects stay inert", () => {
  for (const id of ["paused-astranote", "paused-nexacaptcha"]) {
    assert.ok(html.includes(`<template id="${id}">`));
  }
  const activeLinks = [...activeHtml.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)].map(([, href]) => href);
  assert.ok(activeLinks.every(href => !/(?:astranote\.|nexacaptcha\.)/.test(href)));
  assert.match(activeHtml, /<meta\b[^>]*http-equiv="onion-location"/);
  assert.doesNotMatch(activeHtml, /paused-onion-navigation/);
  const onionUrl = "http://nxlabtwhcegzi5f65qb6ri4iv72rtdp5q7s4w457pahcohtmegjregqd.onion/";
  assert.ok(activeLinks.includes(onionUrl));
  assert.match(activeHtml, /class="nav-onion"[^>]*rel="noopener noreferrer"/);
  const llms = readFileSync(path.join(root, "llms.txt"), "utf8");
  assert.doesNotMatch(llms, /astranote|nexacaptcha/i);
  assert.ok(llms.includes(onionUrl));
  assert.match(llms, /neutron\.nxlabtw\.com/);
  assert.match(llms, /atlasnote\.nxlabtw\.com/);
  assert.match(llms, /NeuralNexusLab-nh\/Browzen/);
});

test("Onion hostname enables the Dark Web badge and only existing project Onion links", () => {
  const source = html.match(/const onionEnabled = true;[\s\S]*?(?=\s*function normalizeLanguage)/)?.[0];
  assert.ok(source);
  const onionHostname = "nxlabtwhcegzi5f65qb6ri4iv72rtdp5q7s4w457pahcohtmegjregqd.onion";
  for (const hostname of ["nxlabtw.com", onionHostname, onionHostname.toUpperCase(), onionHostname + ".evil.example", "evil" + onionHostname]) {
    const classes = new Map();
    const link = { dataset: { clearnetHref: "https://neutron.nxlabtw.com", onionHref: "http://neutron.example.onion/" } };
    vm.runInNewContext(source, {
      location: { hostname },
      document: {
        documentElement: { classList: { toggle(name, value) { classes.set(name, value); } } },
        querySelectorAll: () => [link]
      }
    });
    const isOnion = hostname.toLowerCase() === onionHostname;
    assert.equal(classes.get("is-onion"), isOnion);
    assert.equal(link.href, isOnion ? "http://neutron.example.onion/" : "https://neutron.nxlabtw.com");
  }
});

test("SEO and both donation assets remain available without a backend", () => {
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin">/);
  assert.ok(html.includes('data-onion-href="http://astranote.'));
  assert.ok(html.includes('data-onion-href="http://neutron.'));
  assert.ok(html.includes('data-onion-href="http://nexacaptcha.'));
  assert.ok(html.includes('id="bitcoin-qr"'));
  assert.ok(html.includes('id="monero-qr"'));
  assert.ok(html.includes('data-i18n="donateMoneroOpenUri"'));
  for (const file of ["robots.txt", "sitemap.xml", "llms.txt"]) {
    assert.ok(readFileSync(path.join(publicDirectory, file), "utf8").includes("nxlabtw.com"));
  }
});
