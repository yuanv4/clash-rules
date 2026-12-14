import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { renderFlClashScript } from "./render-flclash-script.mjs";

const source = JSON.parse(await readFile(new URL("../sources.json", import.meta.url), "utf8"));
const legacyPrefix = "[clash-rules] ";
const qureBase = "https://raw.githubusercontent.com/Koolson/Qure/b16b260625f873266f6a6a9b88710132774997b8/IconSet/Color";
const dashboardBase = "https://raw.githubusercontent.com/homarr-labs/dashboard-icons/23fc02e7710a66e0c774989f6e78372e9b6c2e15/png";
const icons = {
  "非港澳自动": `${qureBase}/World_Map.png`, "美区故障转移": `${qureBase}/United_States.png`, "节点选择": `${qureBase}/Proxy.png`,
  "自动选择": `${qureBase}/Auto.png`, "广告过滤": `${qureBase}/Advertising.png`, "成人内容": `${qureBase}/Reject.png`,
  "Google": `${dashboardBase}/google.png`, "OpenAI": `${dashboardBase}/chatgpt.png`, "Anthropic": `${dashboardBase}/anthropic.png`,
  "通用 AI": `${qureBase}/AI.png`, "流媒体服务": `${qureBase}/Streaming.png`, "Steam": `${dashboardBase}/steam.png`,
  "国外服务": `${qureBase}/Global.png`, "漏网之鱼": `${qureBase}/Final.png`, Tailscale: "https://tailscale.com/favicon.png",
};
const files = { "flclash.js": "off", "flclash-desktop.js": "interface", "flclash-android.js": "tsnet", "flclash-both.js": "both" };
const run = (script, config) => JSON.parse(JSON.stringify(vm.runInNewContext(`${script}; main`)(config)));
const sample = () => ({ dns: { enable: true, listen: "127.0.0.1:7874", "proxy-server-nameserver": ["127.0.0.1:7874"] }, hosts: { "example.test": "192.0.2.1" }, tun: { enable: true }, ipv6: true, sniffer: { enable: true }, "mixed-port": 7890, profile: { "store-selected": true }, unknown: { future: [1, 2] }, "proxy-providers": { airport: { type: "http", url: "https://example.test/sub" } }, proxies: [{ name: "JP01", type: "socks5", server: "example.test", port: 1080 }, { name: "AIRPORT-TAILSCALE", type: "direct" }], "rule-providers": { airport: { type: "file", path: "airport.yaml" } }, "proxy-groups": [{ name: "airport", type: "select", proxies: ["JP01"] }], rules: ["DOMAIN,example.test,airport", "MATCH,airport"] });

for (const [filename, mode] of Object.entries(files)) {
  test(`${filename} replaces routing while preserving airport settings`, () => {
    const script = renderFlClashScript({ source, tailscaleMode: mode });
    const input = sample();
    const original = structuredClone(input);
    const result = run(script, input);
    const groupNames = new Set(result["proxy-groups"].map(({ name }) => name));
    const expectedIcons = Object.entries(icons).filter(([name]) => name !== "Tailscale" || mode !== "off");
    assert.deepEqual([...groupNames].sort(), expectedIcons.map(([name]) => name).sort());
    for (const [name, url] of expectedIcons) {
      assert.equal(result["proxy-groups"].find((group) => group.name === name).icon, url, name);
    }
    assert.ok([...groupNames].every((name) => !name.startsWith(legacyPrefix)));
    assert.ok(!groupNames.has("国内 AI"));
    assert.ok(!groupNames.has("国内服务"));
    assert.deepEqual(Object.keys(result["rule-providers"]), source.providers.map(({ name }) => name));
    assert.ok(Object.keys(result["rule-providers"]).every((name) => !name.startsWith(legacyPrefix)));
    const outboundNames = new Set([...groupNames, ...result.proxies.map(({ name }) => name), "DIRECT", "REJECT"]);
    for (const group of result["proxy-groups"]) {
      for (const name of group.proxies ?? []) assert.ok(outboundNames.has(name), name);
      if (group.type === "select" && group.proxies) assert.equal(group.proxies[0], group["default-selected"], group.name);
    }
    for (const rule of result.rules) {
      const parts = rule.split(",");
      if (parts[0] === "RULE-SET") assert.ok(Object.hasOwn(result["rule-providers"], parts[1]), rule);
      assert.ok(!rule.includes(legacyPrefix), rule);
      assert.ok(outboundNames.has(parts[0] === "MATCH" ? parts[1] : parts[2]), rule);
    }
    assert.ok(result.rules.includes("RULE-SET,cn_ai,DIRECT,no-resolve"));
    assert.ok(result.rules.includes("RULE-SET,cn_services,DIRECT,no-resolve"));
    assert.deepEqual(result.rules.filter((rule) => rule.startsWith("RULE-SET,")), source.providers.map(({ name, target, no_resolve }) => `RULE-SET,${name},${target}${no_resolve ? ",no-resolve" : ""}`));
    assert.ok(result.rules.includes("RULE-SET,steam_cn,DIRECT,no-resolve"));
    assert.ok(result.rules.includes("RULE-SET,steam,Steam,no-resolve"));
    const providerOrder = ["steam_cn", "steam", "cn_services", "foreign_services"].map((name) => result.rules.findIndex((rule) => rule.startsWith("RULE-SET," + name + ",")));
    assert.ok(providerOrder.every((index) => index >= 0));
    assert.ok(providerOrder.every((index, position) => position === 0 || providerOrder[position - 1] < index));
    const steamGroup = result["proxy-groups"].find(({ name }) => name === "Steam");
    assert.equal(steamGroup.type, "select");
    assert.deepEqual(steamGroup.proxies, [source.proxy_group, "非港澳自动", "节点选择", "DIRECT"]);
    assert.equal(steamGroup["default-selected"], source.proxy_group);
    assert.equal(steamGroup["include-all"], undefined);
    assert.equal(steamGroup.filter, undefined);
    assert.equal(steamGroup["exclude-filter"], undefined);
    assert.deepEqual(input, original);
    for (const key of Object.keys(original).filter((key) => !["rule-providers", "proxy-groups", "rules", "proxies"].includes(key))) assert.deepEqual(result[key], original[key]);
    assert.deepEqual(result.proxies.slice(0, 2), original.proxies);
    assert.ok(!Object.hasOwn(result["rule-providers"], "airport"));
    assert.ok(!result["proxy-groups"].some(({ name }) => name === "airport"));
    assert.ok(!result.rules.includes("MATCH,airport"));
    assert.deepEqual(result.rules.filter((rule) => /^(MATCH|FINAL),/.test(rule)), ["MATCH,漏网之鱼"]);
    assert.equal(result.rules.at(-1), "MATCH,漏网之鱼");
    assert.equal(result["proxy-groups"].find(({ name }) => name === "漏网之鱼")["default-selected"], "DIRECT");
    assert.deepEqual(run(script, result), result);
    const names = result.proxies.slice(2).map(({ name }) => name);
    assert.deepEqual(names, mode === "off" ? [] : mode === "interface" ? ["TAILSCALE-DIRECT"] : mode === "tsnet" ? ["TAILSCALE"] : ["TAILSCALE-DIRECT", "TAILSCALE"]);
    const ts = result.proxies.find(({ name }) => name === "TAILSCALE");
    if (ts) assert.deepEqual(ts, { name: "TAILSCALE", type: "tailscale", "state-dir": "./tailscale", udp: true, "accept-routes": true, "ip-version": "ipv4-prefer" });
    const direct = result.proxies.find(({ name }) => name === "TAILSCALE-DIRECT");
    if (direct) assert.equal(direct["interface-name"], "Tailscale");
    assert.equal(result.rules.some((rule) => rule.includes(",Tailscale")), mode !== "off");
  });
}

test("custom provider targets receive a fallback icon", () => {
  const custom = structuredClone(source);
  custom.providers.push({ name: "custom", target: "custom target" });
  const result = run(renderFlClashScript({ source: custom }), sample());
  const group = result["proxy-groups"].find(({ name }) => name === "custom target");
  assert.equal(group.icon, `${qureBase}/Global.png`);
  assert.deepEqual(group.proxies, [source.proxy_group, "非港澳自动", "节点选择", "DIRECT"]);
  assert.equal(group["default-selected"], source.proxy_group);
  assert.ok(result.rules.includes("RULE-SET,custom,custom target"));
});

test("fake-ip DNS gains only the control-plane exception for embedded modes", () => {
  for (const mode of Object.values(files)) {
    const script = renderFlClashScript({ source, tailscaleMode: mode });
    const input = sample();
    input.dns = { ...input.dns, "enhanced-mode": "fake-ip", "fake-ip-filter-mode": "blacklist", "fake-ip-filter": ["duplicate.test", "duplicate.test"] };
    const original = structuredClone(input);
    const result = run(script, input);
    const embedded = mode === "tsnet" || mode === "both";
    assert.deepEqual(result.dns, { ...original.dns, "fake-ip-filter": embedded ? ["duplicate.test", "duplicate.test", "controlplane.tailscale.com"] : original.dns["fake-ip-filter"] });
    assert.deepEqual(input, original);
    assert.deepEqual(run(script, result), result);
    const node = result.proxies.find(({ name }) => name === "TAILSCALE");
    if (node) { assert.equal(Object.hasOwn(node, "auth-key"), false); assert.equal(Object.hasOwn(node, "dialer-proxy"), false); }
  }
});

test("embedded modes preserve existing and unsupported DNS shapes", () => {
  for (const mode of ["tsnet", "both"]) {
    const script = renderFlClashScript({ source, tailscaleMode: mode });
    const existing = { "enhanced-mode": "fake-ip", "fake-ip-filter": ["controlplane.tailscale.com", "repeat", "repeat"] };
    const main = vm.runInNewContext(`${script}; main`);
    assert.equal(main({ dns: existing }).dns, existing);
    for (const dns of [existing, null, [], "dns", { "enhanced-mode": "redir-host", "fake-ip-filter": ["example.test"] }, { "enhanced-mode": "fake-ip", "fake-ip-filter-mode": "whitelist", "fake-ip-filter": [] }, { "enhanced-mode": "fake-ip", "fake-ip-filter": "invalid" }, { "enhanced-mode": "fake-ip", "fake-ip-filter": null }]) {
      const input = { ...sample(), dns };
      const original = structuredClone(input);
      assert.deepEqual(run(script, input).dns, dns);
      assert.deepEqual(input, original);
    }
    const input = sample();
    delete input.dns;
    assert.equal(Object.hasOwn(run(script, input), "dns"), false);
    input.dns = { "enhanced-mode": "fake-ip", "proxy-server-nameserver": ["127.0.0.1:7874"] };
    assert.deepEqual(run(script, input).dns, { ...input.dns, "fake-ip-filter": ["controlplane.tailscale.com"] });
  }
});

test("mode switches replace project nodes and preserve absent proxies in off mode", () => {
  const scripts = Object.fromEntries(Object.values(files).map((mode) => [mode, renderFlClashScript({ source, tailscaleMode: mode })]));
  const bare = run(scripts.off, {});
  assert.equal(Object.hasOwn(bare, "proxies"), false);
  for (const first of Object.keys(scripts)) for (const second of Object.keys(scripts)) {
    const input = sample();
    assert.deepEqual(run(scripts[second], run(scripts[first], input)), run(scripts[second], input));
  }
});

test("legacy project nodes migrate without removing unrelated nodes", () => {
  for (const mode of Object.values(files)) {
    const input = sample();
    input.proxies.push({ name: `${legacyPrefix}TAILSCALE`, type: "old" }, { name: `${legacyPrefix}TAILSCALE-DIRECT`, type: "old" }, { name: `${legacyPrefix}OTHER`, type: "direct" });
    const result = run(renderFlClashScript({ source, tailscaleMode: mode }), input);
    assert.ok(!result.proxies.some(({ name }) => name === `${legacyPrefix}TAILSCALE` || name === `${legacyPrefix}TAILSCALE-DIRECT`));
    assert.ok(result.proxies.some(({ name }) => name === `${legacyPrefix}OTHER`));
  }
});

test("project node ownership does not depend on property order", () => {
  const input = { proxies: [
    { "interface-name": "Tailscale", type: "direct", name: "TAILSCALE-DIRECT" },
    { udp: true, "ip-version": "ipv4-prefer", name: "TAILSCALE", "accept-routes": true, type: "tailscale", "state-dir": "./tailscale" },
  ] };
  assert.deepEqual(run(renderFlClashScript({ source }), input).proxies, []);
});

test("different same-name nodes survive off mode and cause safe conflicts when wanted", () => {
  for (const [name, mode, variants] of [
    ["TAILSCALE", "tsnet", [{ type: "direct" }, { type: "tailscale", "state-dir": "./tailscale", udp: true, "accept-routes": true, "ip-version": "ipv4-prefer", secret: "private-credential" }]],
    ["TAILSCALE-DIRECT", "interface", [{ type: "direct", "interface-name": "other", secret: "private-credential" }, { type: "direct", "interface-name": "Tailscale", secret: "private-credential" }]],
  ]) for (const variant of variants) {
    const input = { proxies: [{ name, ...variant }] };
    const original = structuredClone(input);
    assert.deepEqual(run(renderFlClashScript({ source }), input).proxies, input.proxies);
    const main = vm.runInNewContext(`${renderFlClashScript({ source, tailscaleMode: mode })}; main`);
    assert.throws(() => main(input), (error) => error.message.includes(name) && !error.message.includes("private-credential"));
    assert.deepEqual(input, original);
  }
});

test("old routing values are replaced while nodes and DNS remain intact", () => {
  const script = renderFlClashScript({ source });
  const expected = run(script, sample());
  for (const old of [null, "old", 42, [{ invalid: true }], { arbitrary: true }]) {
    const input = { ...sample(), rules: old, "proxy-groups": old, "rule-providers": old };
    const result = run(script, input);
    for (const key of ["rules", "proxy-groups", "rule-providers"]) assert.deepEqual(result[key], expected[key]);
    assert.deepEqual(result.proxies, input.proxies);
    assert.deepEqual(result.dns, input.dns);
    assert.deepEqual(result.hosts, input.hosts);
  }
});

test("invalid configuration shapes fail without revealing values", () => {
  const main = vm.runInNewContext(`${renderFlClashScript({ source })}; main`);
  for (const value of [null, [], { proxies: null }, { proxies: "secret-value" }, { proxies: [{ secret: "secret-value" }] }]) {
    assert.throws(() => main(value), (error) => !error.message.includes("secret-value"));
  }
});

test("exit pools and business policies follow routing requirements", () => {
  const result = run(renderFlClashScript({ source, tailscaleMode: "both" }), sample());
  const group = (name) => result["proxy-groups"].find((g) => g.name === name);
  const selected = (g, name) => (!g.filter || new RegExp(g.filter.replace(/^\(\?i\)/, ""), "i").test(name)) && !new RegExp(g["exclude-filter"].replace(/^\(\?i\)/, ""), "i").test(name);
  const mainland = ["CN01", "CHN 02", "中国 03", "中國 04", "大陆 05", "大陸 06", "回国 07", "回國 08", "China 09", "Mainland 10", "🇨🇳 11"];
  const hkMo = ["HK01", "HKG 02", "MO01", "MAC 02", "香港 03", "澳门 04", "澳門 05", "Hong Kong 06", "Macao 07", "Macau 08", "🇭🇰 09", "🇲🇴 10", "香港中转-美国01"];
  const fakeAndTailscale = ["剩余流量", "到期时间 2027", "TAILSCALE", "TAILSCALE-DIRECT"];
  for (const [name, url] of [["Google", "https://gemini.google.com/app"], ["OpenAI", "https://chatgpt.com/"], ["Anthropic", "https://claude.ai/"]]) {
    const g = group(name);
    assert.equal(g.type, "select");
    assert.equal(g.url, url);
    assert.equal(g["empty-fallback"], "REJECT");
    assert.equal(g["include-all"], true);
    assert.deepEqual(g.proxies, ["美区故障转移"]);
    assert.equal(g["default-selected"], "美区故障转移");
    for (const node of ["US01", "USA 02", "美国 03", "🇺🇸 04", "United States 05", "洛杉矶 06"]) assert.ok(selected(g, node), name + ": " + node);
    for (const node of [...mainland, ...hkMo, ...fakeAndTailscale, "CN01-US01", "HK01-US", "MO01-US01", "美国 剩余流量", "TW01", "JP01", "SG01", "DE01", "无地区标签"]) assert.ok(!selected(g, node), name + ": " + node);
  }
  assert.equal(result["rule-providers"].google.url, `${source.release_base_url}/rules/google.yaml`);
  assert.ok(result.rules.includes("RULE-SET,cn_ai,DIRECT,no-resolve"));
  const usFallback = group("美区故障转移");
  assert.equal(usFallback.type, "fallback");
  assert.equal(usFallback.url, "https://cp.cloudflare.com/generate_204");
  assert.equal(usFallback.interval, 120);
  assert.equal(usFallback.timeout, 5000);
  assert.equal(usFallback["max-failed-times"], 3);
  assert.equal(usFallback.lazy, true);
  for (const node of ["US01", "USA 02", "美国 03", "🇺🇸 04", "United States 05", "洛杉矶 06"]) assert.ok(selected(usFallback, node), node);
  for (const node of [...mainland, ...hkMo, ...fakeAndTailscale, "CN01-US01", "HK01-US", "MO01-US01", "美国 剩余流量", "TW01", "JP01", "SG01", "DE01", "无地区标签"]) assert.ok(!selected(usFallback, node), node);
  const nonHkMo = group("非港澳自动");
  assert.equal(nonHkMo.type, "url-test");
  assert.equal(nonHkMo.lazy, true);
  for (const node of ["TW01", "JP01", "SG01", "US01", "DE01", "无地区标签", "沪日01"]) assert.ok(selected(nonHkMo, node), node);
  for (const node of [...mainland, ...hkMo, ...fakeAndTailscale]) assert.ok(!selected(nonHkMo, node), node);
  const auto = group(source.proxy_group);
  assert.equal(auto.type, "url-test");
  for (const node of [...hkMo, "TW01", "JP01", "SG01", "US01", "DE01", "无地区标签", "沪日01", "深日01", "广日01", "京日01"]) assert.ok(selected(auto, node), node);
  for (const node of [...mainland, ...fakeAndTailscale]) assert.ok(!selected(auto, node), node);
  const manual = group("节点选择");
  assert.equal(manual.type, "select");
  for (const node of [...mainland, ...hkMo, "TW01", "JP01", "SG01", "US01", "DE01", "无地区标签"]) assert.ok(selected(manual, node), node);
  for (const node of fakeAndTailscale) assert.ok(!selected(manual, node), node);
  for (const g of [auto, nonHkMo, usFallback, manual]) {
    assert.equal(g["include-all"], true);
    assert.equal(g["empty-fallback"], "REJECT");
  }
  assert.deepEqual(result["proxy-groups"].slice(0, 5).map(({ name }) => name), [source.proxy_group, "非港澳自动", "美区故障转移", "节点选择", "Tailscale"]);
  const expectedPolicies = [
    ["通用 AI", ["非港澳自动", "节点选择"]],
    ...["流媒体服务", "Steam", "国外服务"].map((name) => [name, [source.proxy_group, "非港澳自动", "节点选择", "DIRECT"]]),
    ...["广告过滤", "成人内容"].map((name) => [name, ["REJECT", "DIRECT"]]),
    ["漏网之鱼", ["DIRECT", source.proxy_group, "非港澳自动", "节点选择"]],
  ];
  for (const [name, proxies] of expectedPolicies) {
    const g = group(name);
    assert.equal(g.type, "select", name);
    assert.deepEqual(g.proxies, proxies, name);
    assert.equal(g["default-selected"], proxies[0], name);
    assert.equal(g["include-all"], undefined, name);
  }
  const order = ["adult_content", "cn_ai", "google", "openai", "anthropic", "ai", "streaming_services", "steam_cn", "steam", "cn_services", "foreign_services"].map((name) => result.rules.findIndex((rule) => rule.startsWith("RULE-SET," + name + ",")));
  assert.ok(order.every((index, position) => index >= 0 && (position === 0 || order[position - 1] < index)));
});

test("provider targets reuse base pools and builtins without duplicate groups", () => {
  const custom = structuredClone(source);
  for (const [index, target] of [source.proxy_group, "非港澳自动", "美区故障转移", "节点选择", "DIRECT", "REJECT"].entries()) custom.providers.push({ name: "custom" + index, target });
  const groups = run(renderFlClashScript({ source: custom }), sample())["proxy-groups"];
  const names = groups.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(!names.includes("DIRECT") && !names.includes("REJECT"));
});

test("CLI writes four runnable scripts and supports help", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "clash-scripts-"));
  try {
    const cli = fileURLToPath(new URL("./render-flclash-script.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [cli, "--output-dir", dir], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual((await readdir(dir)).sort(), Object.keys(files).sort());
    for (const [name, mode] of Object.entries(files)) assert.deepEqual(run(await readFile(path.join(dir, name), "utf8"), sample()), run(renderFlClashScript({ source, tailscaleMode: mode }), sample()));
    assert.equal(spawnSync(process.execPath, [cli, "--help"]).status, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
