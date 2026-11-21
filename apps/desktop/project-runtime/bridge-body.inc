// Shared body of the private T3 CLI command. Inputs still pass T3's MCP auth,
// tool policy, runtime ceiling and per-tool server-side schema validation.
const request = JSON.parse(yield* readMessageArgument("-"));
const allowed = ["t3_project_list","t3_thread_list","t3_thread_read","t3_thread_launch","t3_thread_send","t3_thread_interrupt","t3_pending_request","orchestrator_capabilities"];
if (!Array.isArray(request) || request.length > 32 || request.some(entry => !allowed.includes(entry.tool))) {
  throw new Error("Invalid project bridge request");
}
yield* withThreadTools({ ...flags, json: true }, (tools) => gen(function* () {
  const results = [];
  for (const entry of request) results.push(yield* tools.call(entry.tool, entry.args, BRIDGE_UNKNOWN));
  yield* printJson(results);
}));
