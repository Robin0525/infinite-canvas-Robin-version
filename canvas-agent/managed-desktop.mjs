import { spawn, execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const run = promisify(execFile);
const root = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(root, "dist", "index.js");
const build = createHash("sha256").update(await fs.readFile(new URL("./build-id", import.meta.url))).digest("hex").slice(0, 20);
const [action, configFile, marketplace] = process.argv.slice(2);
const directory = path.dirname(configFile);
const env = { ...process.env, INFINITE_CANVAS_AGENT_CONFIG: configFile, INFINITE_CANVAS_MANAGED_BUILD: build };

async function readConfig(file) {
    try { return JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

async function request(config, route, method = "GET") {
    if (!config || !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.url)) return undefined;
    try {
        const response = await fetch(config.url + route, {
            method, signal: AbortSignal.timeout(route.endsWith("/models") ? 7000 : 1200),
            headers: { "x-canvas-agent-token": config.token },
        });
        const body = await response.json().catch(() => undefined);
        if (response.ok) return body;
        return { error: body?.error || `HTTP ${response.status}` };
    } catch { return undefined; }
}

async function verifyMcp() {
    const transport = new StdioClientTransport({ command: process.execPath, args: [entry, "mcp"], env, stderr: "pipe" });
    const client = new Client({ name: "canvas-desktop-diagnostics", version: "0.15.8" });
    try {
        await client.connect(transport, { timeout: 5000 });
        const { tools } = await client.listTools(undefined, { timeout: 5000 });
        return tools.some(tool => tool.name === "canvas_get_state");
    } finally { await client.close(); }
}

async function withLock(operation) {
    await fs.mkdir(directory, { recursive: true });
    const lockPath = configFile + ".lock";
    let lock;
    for (let attempt = 0; attempt < 160; attempt++) {
        try { lock = await fs.open(lockPath, "wx"); break; }
        catch (error) {
            if (error.code !== "EEXIST") throw error;
            const stale = await fs.stat(lockPath).catch(() => undefined);
            if (stale && Date.now() - stale.mtimeMs > 120000) await fs.unlink(lockPath).catch(() => undefined);
            await delay(250);
        }
    }
    if (!lock) throw Error("另一个画布窗口正在管理 Agent，请稍后重新检查。");
    try { return await operation(); }
    finally { await lock.close(); await fs.unlink(lockPath); }
}

async function ensure() {
    const legacy = await readConfig(path.join(os.homedir(), ".infinite-canvas", "canvas-agent.json"));
    let config = await readConfig(configFile);
    let runtime = await request(config, "/agent/runtime");
    if (runtime?.build !== build || action === "restart") {
        const legacyHealth = await request(legacy, "/health");
        if (runtime?.codexBusy || runtime?.conversation === "preparing" || (!runtime?.build && legacyHealth?.codexBusy)) {
            return { waiting: true };
        }
        if (runtime?.build) {
            const result = await request(config, "/agent/runtime/shutdown", "POST");
            if (!result?.ok) throw Error("Agent 无法正常退出，请在当前任务结束后重试。");
            for (let attempt = 0; attempt < 20 && (await request(config, "/agent/runtime"))?.build; attempt++) await delay(100);
        }
        if (!config) {
            const workspace = legacy?.workspace ? { ...legacy.workspace } : undefined;
            if (legacyHealth?.conversation?.threadId === workspace?.activeThreadId && workspace) delete workspace.activeThreadId;
            config = {
                url: "http://127.0.0.1:0",
                token: legacy?.token || randomBytes(18).toString("hex"),
                origins: legacy?.origins,
                workspace,
            };
            await fs.writeFile(configFile, JSON.stringify(config), { flag: "wx" });
        }
        const log = await fs.open(path.join(directory, "canvas-agent-desktop-start.log"), "a");
        try {
            const child = spawn(process.execPath, [entry], { env, detached: true, windowsHide: true, stdio: ["ignore", log.fd, log.fd] });
            await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
            child.unref();
        } finally { await log.close(); }
        for (let attempt = 0; attempt < 55; attempt++) {
            config = await readConfig(configFile);
            runtime = await request(config, "/agent/runtime");
            if (runtime?.build === build) break;
            await delay(200);
        }
        if (runtime?.build !== build) throw Error("随包 Agent 启动超时，请查看 canvas-agent-desktop-start.log。");
    }
    const [models, mcp] = await Promise.all([
        request(config, "/agent/codex/models"),
        verifyMcp().catch(() => false),
    ]);
    runtime = await request(config, "/agent/runtime") || runtime;
    let codexVersion = "";
    if (runtime.codex?.source === "desktop") {
        const outcome = await run(runtime.codex.executable, ["--version"], { windowsHide: true, timeout: 4000 }).catch(() => undefined);
        codexVersion = outcome?.stdout.trim() || "";
    }
    return { url: config.url, token: config.token, runtime, codexVersion, mcp, modelCount: models?.data?.length ?? 0, modelError: models?.error || (!models?.data?.length ? "未能读取可用模型" : "") };
}

async function managePlugin(update) {
    const config = await readConfig(configFile);
    const runtime = await request(config, "/agent/runtime");
    const executable = runtime?.codex?.source === "desktop" ? runtime.codex.executable : undefined;
    if (!executable) throw Error("请先连接随包 Agent，并确认已安装桌面 Codex。");
    const pluginDir = path.join(marketplace, "plugins", "infinite-canvas");
    const manifest = await readConfig(path.join(pluginDir, ".codex-plugin", "plugin.json"));
    const args = { windowsHide: true, timeout: 25000 };
    if (update) {
        const local = path.join(directory, "desktop-plugin-marketplace");
        await fs.cp(marketplace, local, { recursive: true });
        const configPath = path.join(local, "plugins", "infinite-canvas", ".mcp.json");
        const pluginConfig = await readConfig(configPath);
        Object.assign(pluginConfig.mcpServers["infinite-canvas"], {
            command: process.execPath, args: [entry, "mcp"],
            env: { INFINITE_CANVAS_AGENT_CONFIG: configFile },
        });
        await fs.writeFile(configPath, JSON.stringify(pluginConfig, null, 2));
        await run(executable, ["plugin", "marketplace", "add", local, "--json"], args);
        await run(executable, ["plugin", "add", "infinite-canvas@infinite-canvas-local", "--json"], args);
    }
    const { stdout } = await run(executable, ["plugin", "list", "--marketplace", "infinite-canvas-local", "--json"], args);
    const { installed } = JSON.parse(stdout);
    const plugin = installed.map(item => item.plugin || item).find(item => (item.name || item.pluginName || item.id || "").split("@")[0] === "infinite-canvas");
    if (update && !plugin) throw Error("Codex 未报告插件已经安装，请查看插件列表。");
    let installedVersion = plugin?.version ?? null;
    if (plugin && !installedVersion) {
        const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
        const cached = path.join(codexHome, "plugins", "cache", "infinite-canvas-local", "infinite-canvas");
        const entries = await fs.readdir(cached, { withFileTypes: true }).catch(() => []);
        const versions = entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
        installedVersion = versions.includes(manifest.version) ? manifest.version : versions.length === 1 ? versions[0] : null;
    }
    if (update && installedVersion !== manifest.version) throw Error(`插件版本未更新到 ${manifest.version}，Codex 当前报告 ${installedVersion || "未知版本"}。`);
    return { bundled: manifest.version, installed: installedVersion, updated: update };
}

try {
    const result = await withLock(() => action.startsWith("plugin") ? managePlugin(action === "plugin-update") : ensure());
    console.log(JSON.stringify(result));
} catch (error) {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
}
