// @effect-diagnostics nodeBuiltinImport:off - Isolated ACP developer test fixture.
// Loaded with --import only for verify-project-task-restart's marked parent process.
// The replay agent still handles the ACP protocol; this observer makes a single real tool call.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

const [marker, origin, workspace, scenario] = process.argv.slice(2);
if (
  !marker?.startsWith("offline-first-use-") ||
  !origin ||
  !workspace ||
  !NodePath.basename(NodePath.dirname(workspace)).startsWith("core-task-restart-") ||
  NodePath.basename(workspace) !== "project"
)
  throw Error("Missing isolated fixture");
const statusFile = NodePath.join(workspace, ".fixture-dispatch");
let scoped = false;
NodeReadline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
  let frame: unknown;
  try {
    frame = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof frame !== "object" || frame === null || !("method" in frame)) return;
  if (frame.method === "session/new" || frame.method === "session/load") {
    const params = "params" in frame ? frame.params : null;
    scoped =
      typeof params === "object" && params !== null && "cwd" in params && params.cwd === workspace;
  }
  if (!scoped || frame.method !== "session/prompt" || !line.includes(marker)) return;
  try {
    NodeFS.writeFileSync(statusFile, "started", { flag: "wx" });
  } catch {
    return;
  }
  const self = process.env.T3_ACP_MCP_NODE;
  const entry = process.env.T3_ACP_MCP_ENTRYPOINT;
  const endpoint = process.env.T3_ACP_MCP_ENDPOINT;
  if (
    !self ||
    !entry ||
    !endpoint ||
    new URL(endpoint).origin !== origin ||
    new URL(origin).hostname !== "127.0.0.1"
  ) {
    NodeFS.writeFileSync(statusFile, "no matching local tool session");
    return;
  }
  NodeChildProcess.execFile(
    self,
    [
      entry,
      "acp-mcp-call",
      "delegate_task",
      JSON.stringify({
        target: { providerInstanceId: "devReplay", model: "multi-turn" },
        task: "Review local fixture",
        title: "Offline reviewer",
        newProjectTaskTitle: "Offline QA task",
        stageTitle: "Verification",
        mode: "async",
        ...(scenario === "parallel"
          ? {
              parallel: [
                {
                  task: "List command output for the local fixture",
                  title: "Offline output",
                  stageTitle: "Evidence",
                  target: { providerInstanceId: "devReplay", model: "command-output" },
                  independentWork: {
                    deliverable: "Command transcript",
                    reason: "separate_deliverable",
                  },
                },
              ],
            }
          : {}),
        clientRequestId: marker,
      }),
    ],
    { timeout: 60000, maxBuffer: 32768 },
    (error, stdout) => {
      const rejected = /"isError"\s*:\s*true/.test(stdout);
      // Store only this fixture's short classification; never log the generated credentials.
      NodeFS.writeFile(
        statusFile,
        rejected ? "tool rejected" : error ? "tool exited: " + error.code : "dispatched",
        () => {},
      );
    },
  );
});
