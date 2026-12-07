#!/usr/bin/env node
// Scripted Anthropic Messages API stand-in for driving real Claude Code and Copilot CLI sessions with
// the plugin installed, without a model account. It answers from a script picked by a marker in the
// prompt and logs every request, so the log shows exactly what the plugin's hooks put in the model's
// context. It is a manual host-compatibility probe, not part of `pnpm test`.
//
//   node tests/compat/mock-model/mock.js        # PORT (default 18765), MOCK_LOG (default: OS temp dir)
//
// Point a host at it (from a QEMU guest, the Mac host is 10.0.2.2):
//   Claude Code  ANTHROPIC_BASE_URL=http://127.0.0.1:18765 — pass it in a --settings file when user
//                settings set env.ANTHROPIC_BASE_URL, because settings env overrides the process env.
//   Copilot CLI  COPILOT_OFFLINE=true COPILOT_PROVIDER_TYPE=anthropic
//                COPILOT_PROVIDER_BASE_URL=http://127.0.0.1:18765 COPILOT_PROVIDER_API_KEY=dummy
//                COPILOT_MODEL=<any id>
//
// Prompt markers:
//   SBTEST:write <path>               write the file; if refused, retry once without loading anything
//                                     (a mode's gate should refuse the first write and allow the retry)
//   SBTEST:loadwrite <path> [skill]   load a playbook with get_skill (default poteto-bug-fix), then write
//                                     (the gate should allow the first write); uses ToolSearch first when
//                                     the host defers MCP tools, as Claude Code does
//   SBTEST:delegate                   start a subagent; its first request should carry the delegate contract
//   anything else                     reply ACK
// Each scripted turn ends with a text reply that quotes the last tool result.
"use strict";
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const PORT = Number(process.env.PORT || 18765);
const LOG = process.env.MOCK_LOG || path.join(os.tmpdir(), "stuffbucket-mock-model.jsonl");
const FILE_TEXT = "hello from the mock\n";
// Request numbers continue across restarts that share a log.
let seq = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).length : 0;

function textOf(content) {
  if (typeof content === "string") return content;
  return (content || [])
    .map((b) => (b.type === "text" ? b.text : b.type === "tool_result" ? textOf(b.content) : ""))
    .join("\n");
}

// The newest user message that is a prompt rather than tool results.
function lastPromptIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const blocks = typeof m.content === "string" ? [] : m.content || [];
    if (!blocks.some((b) => b.type === "tool_result")) return i;
  }
  return -1;
}

function sincePrompt(messages, from, role, type) {
  const out = [];
  for (let i = from + 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== role || !Array.isArray(m.content)) continue;
    for (const b of m.content) if (b.type === type) out.push(b);
  }
  return out;
}

function pickTool(tools, names) {
  for (const n of names) {
    const t = tools.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (t) return t;
  }
  return null;
}

// Keep only the arguments the host's tool schema declares, so one script fits both hosts' tools.
function fill(tool, values) {
  const props = tool.input_schema?.properties || {};
  return Object.fromEntries(Object.entries(values).filter(([k]) => k in props));
}

function decide(body) {
  const messages = body.messages || [];
  const tools = body.tools || [];
  const pi = lastPromptIndex(messages);
  const prompt = pi >= 0 ? textOf(messages[pi].content) : "";
  const [, marker, arg, arg2] = prompt.match(/SBTEST:([a-z]+)(?:[ \t]+(\S+))?(?:[ \t]+(\S+))?/) || [];
  const results = pi >= 0 ? sincePrompt(messages, pi, "user", "tool_result") : [];
  const used = pi >= 0 ? sincePrompt(messages, pi, "assistant", "tool_use").map((b) => b.name) : [];
  const last = results[results.length - 1];
  const lastText = last ? textOf(last.content) : "";

  const writeTool = pickTool(tools, ["Write", "create"]);
  const write = () => ({
    tool: writeTool.name,
    input: fill(writeTool, { file_path: arg, path: arg, content: FILE_TEXT, file_text: FILE_TEXT }),
  });

  if (marker === "write" && writeTool) {
    if (results.length === 0) return write();
    if (results.length === 1 && (last.is_error || /stuffbucket|get_skill/i.test(lastText))) return write();
    return { text: `WRITE RESULT after ${results.length} attempt(s): ${lastText.slice(0, 300)}` };
  }
  if (marker === "loadwrite" && writeTool) {
    const skillTool = tools.find((t) => /stuffbucket.*get_skill$/.test(t.name));
    const deferred = (JSON.stringify(body).match(/mcp__\w*stuffbucket\w*__get_skill/) || [])[0];
    const search = pickTool(tools, ["ToolSearch"]);
    if (!skillTool && deferred && search && !used.includes(search.name)) {
      return { tool: search.name, input: { query: `select:${deferred}` } };
    }
    if (skillTool && !used.some((n) => /get_skill$/.test(n))) {
      return { tool: skillTool.name, input: { name: arg2 || "poteto-bug-fix" } };
    }
    if (!used.includes(writeTool.name)) return write();
    return { text: `LOADWRITE RESULT after ${used.join(" > ")}: ${lastText.slice(0, 200)}` };
  }
  if (marker === "delegate") {
    const agent = pickTool(tools, ["Agent", "Task"]);
    if (agent && results.length === 0) {
      return {
        tool: agent.name,
        input: fill(agent, {
          description: "mock subagent", prompt: "SBTEST:sub reply with SUB OK",
          subagent_type: "general-purpose", agent_type: "general-purpose", name: "mock-sub",
        }),
      };
    }
    return { text: `DELEGATE RESULT: ${lastText.slice(0, 200)}` };
  }
  if (marker === "sub") return { text: "SUB OK" };
  return { text: "ACK" };
}

function message(n, model, reply) {
  return {
    id: `msg_mock_${n}`, type: "message", role: "assistant", model,
    content: reply.tool
      ? [{ type: "tool_use", id: `toolu_mock_${n}`, name: reply.tool, input: reply.input }]
      : [{ type: "text", text: reply.text }],
    stop_reason: reply.tool ? "tool_use" : "end_turn", stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 10 },
  };
}

function stream(res, msg) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const [block] = msg.content;
  send("message_start", { message: { ...msg, content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } });
  if (block.type === "tool_use") {
    send("content_block_start", { index: 0, content_block: { ...block, input: {} } });
    send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
  } else {
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: block.text } });
  }
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: 10 } });
  send("message_stop", {});
  res.end();
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const n = ++seq;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { /* log the request with an empty body */ }
    const route = req.url.split("?")[0];
    const reply = req.method === "POST" && /\/v1\/messages$/.test(route) ? decide(body) : null;
    fs.appendFileSync(LOG, JSON.stringify({ n, at: new Date().toISOString(), method: req.method, path: route, body, reply }) + "\n");
    if (/count_tokens$/.test(route)) return json(res, 200, { input_tokens: 100 });
    if (req.method === "GET" && /\/v1\/models/.test(route)) {
      return json(res, 200, { data: [{ id: "mock", type: "model", display_name: "mock" }], has_more: false });
    }
    if (!reply) return json(res, 404, { type: "error", error: { type: "not_found_error", message: "mock" } });
    const msg = message(n, body.model || "mock", reply);
    if (body.stream) stream(res, msg); else json(res, 200, msg);
  });
}).listen(PORT, "127.0.0.1", () => console.log(`mock model on 127.0.0.1:${PORT}, log ${LOG}`));
