#!/usr/bin/env node
import { readFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { assertSafeOutputDirectory, OUTPUT_MARKER, OUTPUT_MARKER_CONTENT } from "./build.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILTINS = new Set(["DIRECT", "REJECT", "REJECT-DROP", "PASS", "COMPATIBLE", "GLOBAL"]);
const TEST_URL = "https://cp.cloudflare.com/generate_204";
const QURE_ICON_BASE = "https://raw.githubusercontent.com/Koolson/Qure/b16b260625f873266f6a6a9b88710132774997b8/IconSet/Color";
const DASHBOARD_ICON_BASE = "https://raw.githubusercontent.com/homarr-labs/dashboard-icons/23fc02e7710a66e0c774989f6e78372e9b6c2e15/png";
const GROUP_ICONS = {
  "自动选择": `${QURE_ICON_BASE}/Auto.png`,
  "美区故障转移": `${QURE_ICON_BASE}/United_States.png`,
  "节点选择": `${QURE_ICON_BASE}/Proxy.png`,
  "广告过滤": `${QURE_ICON_BASE}/Advertising.png`,
  "成人内容": `${QURE_ICON_BASE}/Reject.png`,
  "Google": `${DASHBOARD_ICON_BASE}/google.png`,
  "OpenAI": `${DASHBOARD_ICON_BASE}/chatgpt.png`,
  "Anthropic": `${DASHBOARD_ICON_BASE}/anthropic.png`,
  "通用 AI": `${QURE_ICON_BASE}/AI.png`,
  "流媒体服务": `${QURE_ICON_BASE}/Streaming.png`,
  "Steam": `${DASHBOARD_ICON_BASE}/steam.png`,
  "国外服务": `${QURE_ICON_BASE}/Global.png`,
  "漏网之鱼": `${QURE_ICON_BASE}/Final.png`,
};
const FALLBACK_GROUP_ICON = `${QURE_ICON_BASE}/Global.png`;
const FAKE_NODE_ALT =
  "当前流量|剩余流量|距離下次重置|距离下次重置|到期时间|过期时间|套餐|官网|群组|订阅地址";
const NODE_EXCLUDE_PATTERN = `(?:${FAKE_NODE_ALT})`;

const US_REGION_ALT =
  "美国|美國|洛杉矶|洛杉磯|圣何塞|聖何塞|西雅图|西雅圖|硅谷|纽约|紐約|united\\s*states|🇺🇸|" +
  "(?:^|[^a-z])(?:us|usa)(?:$|[^a-z])";
const US_REGION_PATTERN = `(?i)(?:${US_REGION_ALT})`;
const CN_EXCLUDED_ALT =
  "🇨🇳|中国|中國|大陆|大陸|回国|回國|china|mainland|(?:^|[^a-z])(?:cn|chn)(?:$|[^a-z])";
const HK_MO_EXCLUDED_ALT =
  "🇭🇰|🇲🇴|香港|澳门|澳門|hong\\s*kong|macao|macau|(?:^|[^a-z])(?:hk|hkg|mo|mac)(?:$|[^a-z])";
const AUTO_EXCLUDE_PATTERN = `(?i)(?:${CN_EXCLUDED_ALT}|${FAKE_NODE_ALT})`;
const NON_CN_HK_MO_EXCLUDE_PATTERN = `(?i)(?:${CN_EXCLUDED_ALT}|${HK_MO_EXCLUDED_ALT}|${FAKE_NODE_ALT})`;

export function buildRoutingExtension(source) {
  if (!source || !Array.isArray(source.providers) || !source.providers.length || !source.proxy_group || !source.release_base_url) throw new Error("Invalid rule sources");
  const auto = source.proxy_group;
  const ruleProviders = {};
  const groups = [
    { name: auto, type: "url-test", url: TEST_URL, interval: 300, tolerance: 50, "include-all": true, "exclude-filter": AUTO_EXCLUDE_PATTERN, "empty-fallback": "REJECT" },
    { name: "美区故障转移", type: "fallback", url: TEST_URL, interval: 120, timeout: 5000, "max-failed-times": 3, lazy: true, "include-all": true, filter: US_REGION_PATTERN, "exclude-filter": NON_CN_HK_MO_EXCLUDE_PATTERN, "empty-fallback": "REJECT" },
    { name: "节点选择", type: "select", "include-all": true, "exclude-filter": NODE_EXCLUDE_PATTERN, "empty-fallback": "REJECT" },
  ];
  const policies = {
    "广告过滤": { type: "select", proxies: ["REJECT", "DIRECT"], "default-selected": "REJECT" },
    "成人内容": { type: "select", proxies: ["REJECT", "DIRECT"], "default-selected": "REJECT" },
    "Google": { type: "select", url: "https://gemini.google.com/app", proxies: ["美区故障转移"], "default-selected": "美区故障转移", filter: US_REGION_PATTERN, "exclude-filter": NON_CN_HK_MO_EXCLUDE_PATTERN, "include-all": true, "empty-fallback": "REJECT" },
    "OpenAI": { type: "select", url: "https://chatgpt.com/", proxies: ["美区故障转移"], "default-selected": "美区故障转移", filter: US_REGION_PATTERN, "exclude-filter": NON_CN_HK_MO_EXCLUDE_PATTERN, "include-all": true, "empty-fallback": "REJECT" },
    "Anthropic": { type: "select", url: "https://claude.ai/", proxies: ["美区故障转移"], "default-selected": "美区故障转移", filter: US_REGION_PATTERN, "exclude-filter": NON_CN_HK_MO_EXCLUDE_PATTERN, "include-all": true, "empty-fallback": "REJECT" },
    "通用 AI": { type: "select", proxies: [auto, "节点选择", "DIRECT"], "default-selected": "节点选择" },
  };
  const overseasPolicy = { type: "select", proxies: [auto, "节点选择", "DIRECT"], "default-selected": auto };
  const rules = [];
  for (const target of new Set(source.providers.map((p) => p.target))) {
    if (BUILTINS.has(target) || [auto, "美区故障转移", "节点选择"].includes(target)) continue;
    groups.push({ name: target, ...(Object.hasOwn(policies, target) ? policies[target] : overseasPolicy) });
  }
  for (const provider of source.providers) {
    const behavior = provider.behavior ?? "classical";
    const extension = behavior === "domain" ? "txt" : "yaml";
    ruleProviders[provider.name] = { type: "http", behavior, format: behavior === "domain" ? "text" : "yaml", interval: 86400, url: `${source.release_base_url}/rules/${provider.name}.${extension}`, path: `./rules/${provider.name}.${extension}` };
    rules.push(`RULE-SET,${provider.name},${provider.target}${provider.no_resolve ? ",no-resolve" : ""}`);
  }
  groups.push({ name: "漏网之鱼", type: "select", proxies: [auto, "节点选择", "DIRECT"], "default-selected": "DIRECT" });
  rules.push("MATCH,漏网之鱼");
  return { ruleProviders, groups: groups.map((group) => ({ ...group, icon: Object.hasOwn(GROUP_ICONS, group.name) ? GROUP_ICONS[group.name] : FALLBACK_GROUP_ICON })), rules };
}

function applyRoutingExtension(config, extension) {
  const mapping = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!mapping(config)) throw new Error("Configuration must be an object");
  return { ...config, "rule-providers": { ...extension.ruleProviders }, "proxy-groups": [...extension.groups], rules: [...extension.rules] };
}

export function renderFlClashScript({ source }) {
  const data = buildRoutingExtension(source);
  return `function main(config) {\n  return (${applyRoutingExtension.toString().replace(/\r\n/g, "\n")})(config, ${JSON.stringify(data)});\n}\n`;
}

async function main() {
  const args = process.argv.slice(2);
  let outputDir = path.join(ROOT, "dist", "scripts");
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help" || args[i] === "-h") { console.log("Usage: node scripts/render-flclash-script.mjs [--output-dir DIR]\nDefault: dist/scripts"); return; }
    if (args[i] === "--output-dir" && args[i + 1] && !args[i + 1].startsWith("-")) { outputDir = path.resolve(args[++i]); continue; }
    throw new Error("Invalid arguments");
  }
  const source = JSON.parse(await readFile(path.join(ROOT, "sources.json"), "utf8"));
  if (path.basename(outputDir) === "scripts") {
    const outputRoot = path.dirname(outputDir);
    await mkdir(outputRoot, { recursive: true });
    if ((await readdir(outputRoot)).length === 0) {
      await assertSafeOutputDirectory(outputRoot);
      await writeFile(path.join(outputRoot, OUTPUT_MARKER), OUTPUT_MARKER_CONTENT, { flag: "wx" });
    }
  }
  await mkdir(outputDir, { recursive: true });
  await writeFile(path.join(outputDir, "flclash.js"), renderFlClashScript({ source }));
  console.log(`Generated FlClash script in ${outputDir}`);
}
if (import.meta.main) main().catch((error) => { console.error(`render-flclash-script: ${error.message}`); process.exitCode = 1; });
