const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const ts = require("typescript");

const root = path.resolve(__dirname, "../src");
const cache = new Map();
const requests = [];
const target = "d72beb68-b80d-43a0-a968-e96755adaadc";
let resumeConflict = false;
let activeId;
const saved = new Map();
const agent = { connected: true, url: "", token: "", permissionMode: "request", conversation: { threadId: "current", conversationId: "conversation", revision: 1, status: "ready" } };
const mocks = {
    localforage: { default: { createInstance: () => ({
        setItem: async (key, value) => saved.set(key, value),
        iterate: async (visit) => saved.forEach(visit),
    }) } },
    "@/i18n": { default: { t: key => key } },
    "@/lib/image-reference-prompt": { imageReferenceLabel: index => "图" + (index + 1) },
    "@/lib/seedance-video": { seedanceReferenceLabel: (type, index) => type + index },
    "@/lib/canvas/node-registry": { getNodeDefinition: () => null },
    "@/lib/image-utils": {},
    "@/services/image-storage": { imageToDataUrl: async () => "data:image/png;base64,dGVzdA==" },
    "@/lib/canvas/canvas-reference-sheet": { drawReferenceSheet: async (panels) => {
        assert(panels.length > 1);
        return "data:image/png;base64,c2hlZXQ=";
    } },
    "@/stores/use-agent-store": { useAgentStore: { getState: () => agent } },
};
function load(name, parent = path.join(root, "index.ts")) {
    if (mocks[name]) return mocks[name];
    const file = (name.startsWith("@/") ? path.join(root, name.slice(2)) : path.resolve(path.dirname(parent), name)) + ".ts";
    if (file === path.join(root, "services/api/canvas-agent.ts")) return {
        fetchAgentJson: async (_, __, route, init) => {
            const body = init?.body ? JSON.parse(init.body) : undefined;
            requests.push({ route, body });
            if (route === "/health") return { codexBusy: false, conversation: agent.conversation };
            if (route.endsWith("/workspace")) return { workspace: { activeThreadId: activeId } };
            if (route.endsWith("/models")) return { data: [{ model: "account-model", isDefault: true }] };
            if (route.endsWith("/inspect")) return { thread: { id: route.split("/").at(-2) } };
            if (route.endsWith("/new") || route.endsWith("/resume")) {
                if (resumeConflict && route.endsWith("/resume")) throw new Error("thread already has an active writer");
                agent.conversation = { threadId: route.endsWith("/new") ? "isolated" : target, conversationId: "prepared-conversation", revision: 2, status: "ready" };
                return { conversation: agent.conversation };
            }
            return { ok: true };
        },
    };
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const source = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(source, { module, exports: module.exports, require: dependency => load(dependency, file), sessionStorage: { getItem: () => "client" }, crypto: { randomUUID: () => "request" }, setTimeout, clearTimeout, DOMException, Error });
    return module.exports;
}
const { buildCodexTask, planCodexImageAttachments, describeCodexImageAttachments } = load("@/lib/canvas/canvas-codex-task");
const node = (id, type, metadata = {}) => ({ id, title: id, type, position: { x: 0, y: 0 }, width: 100, height: 100, metadata });
const config = node("config", "config", { codexImage: { ratio: "4:3", targetPixels: "2k", referenceRoles: { material: "只参考材质", layout: "布局以此为准" } } });
const nodes = [config, node("groupA", "group"), node("groupB", "group"),
    node("textA", "text", { groupId: "groupA", content: "保持牛皮纸纹理" }),
    node("material", "image", { groupId: "groupA", content: "blob:a", mimeType: "image/png" }),
    node("textB", "text", { groupId: "groupB", content: "巧克力在后，蜂蜜在前" }),
    node("layout", "image", { groupId: "groupB", content: "blob:b", mimeType: "image/png" })];
const edges = ["groupA", "groupB"].map(fromNodeId => ({ id: fromNodeId, fromNodeId, toNodeId: "config" }));
const task = buildCodexTask(config, nodes, edges, "单盒产品图");
assert.equal(task.brief.resources.length, 4);
assert.equal(task.brief.resources.find(item => item.imageId === "material").groupId, "groupA");
assert.equal(task.brief.resources.find(item => item.imageId === "layout").role, "布局以此为准");
assert.equal(task.brief.settings.targetPixels, "2352x1760");
const composer = { ...config, metadata: { ...config.metadata, composerContent: "selected" } };
const selected = buildCodexTask(composer, nodes, edges, "@[node:groupB::layout] @[node:groupA::material] @[node:groupA::textA]");
assert.equal(selected.context.referenceImages[0].id, "layout");
assert.equal(selected.brief.resources.filter(item => item.imageId)[0].imageId, "layout");
const group = buildCodexTask(composer, nodes, edges, "@[node:group:groupA]");
assert.equal(group.brief.resources.length, 2);
assert.throws(() => buildCodexTask(composer, nodes, edges, "@[node:group:missing]"));
assert.throws(() => buildCodexTask(composer, nodes, edges, "@[node:missing-image]"));
const arranged = { ...composer, metadata: { ...composer.metadata, codexImage: { inputGroups: { "groupB::layout": 2 }, inputOrder: ["groupA::material", "groupA::textA", "groupB::layout"] } } };
const ordered = buildCodexTask(arranged, nodes, edges, "@[node:groupB::layout] @[node:groupA::material] @[node:groupA::textA]");
assert.equal(ordered.brief.resources[0].nodeId, "material");
assert.equal(ordered.context.referenceImages[0].id, "material");
assert.equal(ordered.brief.resources[0].promptImageLabel, "图2");
assert.equal(ordered.brief.resources.at(-1).inputGroup, 2);
const originals = Array.from({ length: 8 }, (_, index) => {
    const id = `reference-${index + 1}`;
    return node(id, "image", { content: "blob:" + id, mimeType: "image/png" });
});
const groupConfig = { ...config, metadata: { codexImage: { inputGroups: Object.fromEntries(originals.map(({ id }, index) => [id, index < 4 ? 1 : 2])) } } };
const imageEdges = originals.map(({ id }) => ({ id, fromNodeId: id, toNodeId: config.id }));
const composite = buildCodexTask(groupConfig, [groupConfig, ...originals], imageEdges, "参考所有原图");
const plan = planCodexImageAttachments(composite);
assert.equal(plan.map(({ name }) => name).join(","), "G1.png,G2.png");
assert.equal(plan.flatMap(({ entries }) => entries).length, 8);
const combinedBrief = describeCodexImageAttachments(composite, plan);
assert.equal(combinedBrief.resources[4].attachmentName, "G2.png");
assert.equal(combinedBrief.resources[4].panelLabel, "R5");
assert.equal(combinedBrief.resources[4].promptImageLabel, "图5");
(async () => {
    const { listCodexImageSessions, sendCanvasImageTask } = load("@/services/api/canvas-codex-generation");
    await sendCanvasImageTask("project", "output", ordered, { conversation: "new" });
    const submitted = requests.find(item => item.route.endsWith("/turn")).body;
    assert.equal(submitted.threadId, "isolated");
    assert.equal(submitted.model, undefined);
    assert.equal((await listCodexImageSessions(agent.url, agent.token, new AbortController().signal))[0].id, "isolated");
    const images = ordered.brief.resources.filter(item => item.imageId);
    assert.equal(submitted.attachments[0].name, images[0].attachmentName);
    assert.equal(submitted.attachments[1].name, images[1].attachmentName);
    assert(submitted.prompt.includes("保持牛皮纸纹理"));
    const specified = { conversation: "existing", existingThreadId: target, model: "account-model" };
    await sendCanvasImageTask("project", "specified-output", selected, specified);
    assert.equal(requests.filter(item => item.route.endsWith("/resume")).length, 1);
    assert.equal(requests.find(item => item.route.endsWith("/resume")).body.explicitLink, true);
    const targeted = requests.at(-1).body;
    assert.equal(targeted.threadId, target);
    assert.equal(targeted.expectedRevision, 2);
    assert.equal(targeted.attachments.length, 2);
    assert.equal(targeted.model, "account-model");
    assert.equal(targeted.requireThread, true);
    await sendCanvasImageTask("another-project", "reused-output", selected, specified);
    assert.equal(requests.filter(item => item.route.endsWith("/resume")).length, 1);
    await assert.rejects(() => sendCanvasImageTask("project", "no-selection", task, { conversation: "existing" }), /选择已有会话/);
    agent.conversation = { threadId: "failed-thread", conversationId: "failed", revision: 3, status: "failed" };
    activeId = target;
    await sendCanvasImageTask("project", "recover-current", task);
    assert.equal(requests.at(-1).body.threadId, target);
    agent.conversation = { threadId: "", conversationId: "", revision: 4, status: "idle" };
    activeId = undefined;
    await sendCanvasImageTask("project", "empty-current", task);
    assert.equal(requests.at(-1).body.threadId, "isolated");
    await sendCanvasImageTask("project", "combined", composite);
    const combined = requests.at(-1).body;
    assert.equal(combined.attachments.length, 2);
    assert.equal(JSON.parse(combined.messageText.split("\n").slice(1).join("\n")).resources[4].panelLabel, "R5");
    await assert.rejects(() => sendCanvasImageTask("project", "output", task, { model: "missing-model" }));
    const requestCount = requests.filter(item => item.route.endsWith("/turn")).length;
    resumeConflict = true;
    agent.conversation = { threadId: "other-thread", conversationId: "other-conversation", revision: 3, status: "ready" };
    await assert.rejects(() => sendCanvasImageTask("project", "locked", task, specified), /另一个 Codex 窗口或 Agent 持有/);
    const tooManyGroups = { ...composite, brief: { ...composite.brief, resources: composite.brief.resources.map((resource, index) => ({ ...resource, inputGroup: index + 1 })) } };
    await assert.rejects(() => sendCanvasImageTask("project", "too-many", tooManyGroups), /8 个图片组/);
    assert.equal(requests.filter(item => item.route.endsWith("/turn")).length, requestCount);
    console.log("PASS: group order, prompt labels, attachment correspondence, independent session registry, existing-session routing, current-session recovery and reference limit.");
})().catch(error => { console.error(error); process.exitCode = 1; });
