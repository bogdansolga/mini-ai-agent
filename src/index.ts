import "dotenv/config";

import * as fs from "node:fs";
import * as path from "node:path";
import { createInterface } from "node:readline/promises";
import { Agent } from "./agent.js";
import { loadPrompt } from "./prompts.js";
import { logger } from "./logger.js";
import { renderMarkdown } from "./render.js";
import type Anthropic from "@anthropic-ai/sdk";

if (!process.env.ANTHROPIC_API_KEY) {
  logger.error("ANTHROPIC_API_KEY is not set. Add it to .env (see .env.example) and try again.");
  process.exit(1);
}
if (!process.env.MODEL) {
  logger.error("MODEL is not set. Add it to .env (see .env.example) and try again.");
  process.exit(1);
}

const apiKey = process.env.ANTHROPIC_API_KEY;
const model = process.env.MODEL;

// --- Parse CLI args ---
const specArg = process.argv[2];

if (!specArg) {
  logger.error("Usage: tsx src/index.ts <path-to-spec.md>");
  process.exit(1);
}

const specPath = path.resolve(process.cwd(), specArg);

let specContent: string;
try {
  specContent = fs.readFileSync(specPath, "utf-8");
} catch (err) {
  logger.error(`Could not read spec file: ${err instanceof Error ? err.message : String(err)}`);
  logger.error("Usage: tsx src/index.ts <path-to-spec.md>");
  process.exit(1);
}

const specLines = specContent.split("\n").length;

// --- Boot sequence ---
const renderedFirstMessage = loadPrompt("first-message", {
  filename: specArg,
  content: specContent,
});

const sessionFile = path.resolve(process.cwd(), "workspace/.session.json");

// Set up readline early so we can use it for the resume prompt
const rl = createInterface({ input: process.stdin, output: process.stdout });

function sanitizeHistory(
  history: Anthropic.Messages.MessageParam[]
): Anthropic.Messages.MessageParam[] {
  // Trim trailing entries until the last message is an assistant text-only reply.
  // This drops any interrupted tool-use round-trip (orphan tool_use without a
  // following tool_result) that would cause the API to reject the next call.
  const trimmed = [...history];
  while (trimmed.length > 0) {
    const last = trimmed[trimmed.length - 1];
    if (!last || last.role !== "assistant") {
      trimmed.pop();
      continue;
    }
    const blocks = Array.isArray(last.content) ? last.content : [];
    const hasToolUse = blocks.some(
      (b) => typeof b === "object" && b !== null && (b as { type?: string }).type === "tool_use"
    );
    if (hasToolUse) {
      trimmed.pop();
      continue;
    }
    break;
  }
  return trimmed;
}

let resumedHistory: Anthropic.Messages.MessageParam[] | undefined;

if (fs.existsSync(sessionFile)) {
  try {
    const raw = fs.readFileSync(sessionFile, "utf-8");
    const saved = JSON.parse(raw);
    if (
      !Array.isArray(saved) ||
      !saved.every(
        (m) => m && typeof m === "object" && (m.role === "user" || m.role === "assistant")
      )
    ) {
      throw new Error("invalid shape");
    }
    const answer = await rl.question("Resume previous session? [y/N]: ");
    if (answer.trim().toLowerCase() === "y") {
      const sanitized = sanitizeHistory(saved as Anthropic.Messages.MessageParam[]);
      if (sanitized.length < saved.length) {
        logger.warn(
          `Trimmed ${saved.length - sanitized.length} trailing message(s) from interrupted turn`
        );
      }
      resumedHistory = sanitized;
    } else {
      fs.rmSync(sessionFile);
    }
  } catch {
    fs.rmSync(sessionFile);
  }
}

// --- Instantiate agent ---
const agent = new Agent({
  apiKey,
  model,
  maxTokens: process.env.MAX_TOKENS ? Number(process.env.MAX_TOKENS) : undefined,
  maxIterations: process.env.MAX_ITERATIONS
    ? Number(process.env.MAX_ITERATIONS)
    : undefined,
  initialUserMessage: renderedFirstMessage,
  history: resumedHistory,
});

logger.info(`Spec loaded: ${specArg} (${specLines} lines).`);
logger.info(`Model: ${model}`);
logger.log("Type your message, /help for commands.");

function saveSession(): void {
  fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
  const clean = sanitizeHistory(agent.getHistory());
  fs.writeFileSync(sessionFile, JSON.stringify(clean, null, 2), "utf-8");
  logger.info("Session saved to workspace/.session.json. Bye!");
}

// --- SIGINT handling ---
// FIX-6: AbortController for in-flight calls
let currentAbort: AbortController | null = null;
let sigintCount = 0;
let sigintTimer: ReturnType<typeof setTimeout> | null = null;

process.on("SIGINT", () => {
  if (currentAbort) {
    // In-flight API call — abort it
    currentAbort.abort();
    currentAbort = null;
    logger.warn("[aborted current turn]");
    return;
  }

  sigintCount++;
  if (sigintCount === 1) {
    logger.warn("Press Ctrl-C again to abort without saving, or type /exit to save");
    sigintTimer = setTimeout(() => {
      sigintCount = 0;
      sigintTimer = null;
    }, 5000);
  } else {
    if (sigintTimer) clearTimeout(sigintTimer);
    process.exit(130);
  }
});

// --- Slash command handler ---
function handleSlash(line: string): boolean {
  const cmd = line.trim().toLowerCase();

  if (cmd === "/help") {
    logger.log(
      [
        "/help      — show this list",
        "/reset     — clear history and re-inject the spec",
        "/history   — show message count and token estimate",
        "/exit      — save session and quit",
      ].join("\n")
    );
    return true;
  }

  if (cmd === "/reset") {
    agent.resetHistory();
    logger.info("History cleared (spec re-injected).");
    return true;
  }

  if (cmd === "/history") {
    const history = agent.getHistory();
    const count = history.length;
    const chars = JSON.stringify(history).length;
    logger.log(`Messages: ${count}  |  approx tokens: ${Math.round(chars / 4)}`);
    return true;
  }

  if (cmd === "/exit") {
    return false;
  }

  logger.warn("Unknown command. /help for list.");
  return true;
}

// --- REPL loop ---
let running = true;

// Handle EOF (Ctrl-D): readline emits 'close' — treat same as /exit
rl.on("close", () => {
  if (running) {
    running = false;
    saveSession();
    process.exit(0);
  }
});

while (running) {
  let line: string;
  try {
    line = await rl.question("you> ");
  } catch {
    // readline closed
    break;
  }

  const trimmed = line.trim();

  if (trimmed === "") continue;

  if (trimmed.startsWith("/")) {
    const shouldContinue = handleSlash(trimmed);
    if (!shouldContinue) {
      running = false;
      break;
    }
    continue;
  }

  currentAbort = new AbortController();
  try {
    const response = await agent.chat(trimmed, currentAbort.signal);
    logger.log(`agent>\n${renderMarkdown(response)}`);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      // already announced "[aborted current turn]" in the SIGINT handler
    } else {
      logger.error("Agent error", err);
    }
  } finally {
    currentAbort = null;
  }
}

// Exited via /exit or EOF
rl.close();
saveSession();
