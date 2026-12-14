import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { stringify } from "yaml";
import vm from "node:vm";
import { renderFlClashScript } from "./render-flclash-script.mjs";

const source = JSON.parse(await readFile(new URL("../sources.json", import.meta.url), "utf8"));
const generated = vm.runInNewContext(`${renderFlClashScript({ source })}; main`);
const usGroups = ["Google", "OpenAI", "Anthropic"];
const cases = [
  { names: ["US01", "TW01", "JP01", "SG01", "DE01", "CN01-US01", "HK01-US01", "MO01-US01", "美国 剩余流量", "TAILSCALE"], provider: ["USA 02", "美国 03", "🇺🇸 04", "United States 05", "China-US01", "🇨🇳 美国", "Hong Kong 美国", "澳门 美国", "TAILSCALE-DIRECT"], groups: usGroups, expected: ["美区故障转移", "US01", "USA 02", "美国 03", "🇺🇸 04", "United States 05"].sort(), fallback: ["US01", "USA 02", "美国 03", "🇺🇸 04", "United States 05"].sort() },
  { names: ["TW01", "JP01", "SG01", "DE01", "CN01-US01", "HK01-US01", "MO01-US01"], groups: usGroups, expected: ["美区故障转移"], fallback: ["REJECT"] },
  { names: ["TW01", "JP01", "SG01", "US01", "DE01", "CN01", "HK01", "MO01", "TAILSCALE"], provider: ["无地区标签", "沪日01", "中国 01", "香港中转-美国01", "澳门 01", "美国 剩余流量", "TAILSCALE-DIRECT"], groups: ["非港澳自动"], expected: ["TW01", "JP01", "SG01", "US01", "DE01", "无地区标签", "沪日01"].sort() },
  { names: ["CN01", "中国 01", "HK01-US01", "MO01", "TAILSCALE"], provider: ["剩余流量", "TAILSCALE-DIRECT"], groups: ["非港澳自动"], expected: ["REJECT"] },
  { names: ["CN01", "CHN 02", "中国 03", "🇨🇳 04", "China 05", "Mainland 06", "回国 07", "HK01", "MO01", "TW01", "JP01", "SG01", "US01", "沪日01", "TAILSCALE"], provider: ["DE01", "无地区标签", "香港中转-美国01", "美国 剩余流量", "TAILSCALE-DIRECT"], groups: [source.proxy_group], expected: ["HK01", "MO01", "TW01", "JP01", "SG01", "US01", "沪日01", "DE01", "无地区标签", "香港中转-美国01"].sort() },
  { names: ["CN01", "中国 01", "剩余流量", "TAILSCALE"], provider: ["到期时间 2027", "TAILSCALE-DIRECT"], groups: [source.proxy_group], expected: ["REJECT"] },
  { names: ["CN01", "HK01", "MO01", "US01", "TW01", "JP01", "SG01", "DE01", "TAILSCALE"], provider: ["无地区标签", "中国 01", "香港 01", "剩余流量", "TAILSCALE-DIRECT"], groups: ["节点选择"], expected: ["CN01", "HK01", "MO01", "US01", "TW01", "JP01", "SG01", "DE01", "无地区标签", "中国 01", "香港 01"].sort() },
  { names: ["剩余流量", "TAILSCALE"], provider: ["TAILSCALE-DIRECT"], groups: ["节点选择"], expected: ["REJECT"] },
  { names: ["US01", "JP01", "HK01"], groups: ["通用 AI"], expected: ["非港澳自动", "节点选择"].sort() },
];
for (const { names, provider = [], groups, expected, fallback } of cases) {
  test(`Mihomo enforces ${groups.join(", ")} membership: ${[...names, ...provider].join(", ")}`, { skip: !process.env.MIHOMO_PATH }, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "clash-core-test-"));
    let child;
    try {
      const listener = net.createServer();
      listener.listen(0, "127.0.0.1");
      await once(listener, "listening");
      const port = listener.address().port;
      await new Promise((resolve) => listener.close(resolve));
      const config = generated({ proxies: names.map((name) => ({ name, type: "socks5", server: "127.0.0.1", port: 9 })) });
      delete config["rule-providers"];
      config.rules = ["MATCH,REJECT"];
      if (provider.length) {
        const providerFile = path.join(root, "provider.yaml");
        await writeFile(providerFile, stringify({ proxies: provider.map((name) => ({ name, type: "socks5", server: "127.0.0.1", port: 9 })) }));
        config["proxy-providers"] = { fixture: { type: "file", path: providerFile } };
      }
      config["mixed-port"] = 0;
      config["external-controller"] = `127.0.0.1:${port}`;
      const file = path.join(root, "config.yaml");
      await writeFile(file, stringify(config));
      child = spawn(process.env.MIHOMO_PATH, ["-d", root, "-f", file], { stdio: "ignore" });
      const exited = once(child, "exit");
      child.on("error", () => {});
      let proxies;
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          let providerReady = provider.length === 0;
          if (provider.length) {
            const response = await fetch(`http://127.0.0.1:${port}/providers/proxies/fixture`, { signal: AbortSignal.timeout(300) });
            if (response.ok) {
              const fixture = await response.json();
              providerReady = provider.every((name) => fixture.proxies?.some((proxy) => proxy.name === name));
            }
          }
          const response = await fetch(`http://127.0.0.1:${port}/proxies`, { signal: AbortSignal.timeout(300) });
          if (response.ok) {
            const candidate = (await response.json()).proxies;
            if (providerReady && groups.every((group) => candidate?.[group])) { proxies = candidate; break; }
          }
        } catch {}
        if (child.exitCode !== null) break;
        await delay(50);
      }
      assert.ok(proxies, "Mihomo did not initialize the requested groups");
      for (const group of groups) {
        assert.deepEqual([...proxies[group].all].sort(), expected, group);
        if (fallback) assert.equal(proxies[group].now, "美区故障转移", group);
      }
      if (fallback) {
        assert.deepEqual([...proxies["美区故障转移"].all].sort(), fallback);
        if (fallback[0] === "REJECT") assert.equal(proxies["美区故障转移"].now, "REJECT");
      }
      child.kill();
      await exited;
      child = undefined;
    } finally {
      if (child && child.exitCode === null) {
        const exited = once(child, "exit");
        child.kill();
        await exited;
      }
      await rm(root, { recursive: true, force: true });
    }
  });
}
