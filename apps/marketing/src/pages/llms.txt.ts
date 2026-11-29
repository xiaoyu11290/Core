import type { APIRoute } from "astro";
import { GITHUB_REPOSITORY_URL } from "../lib/site";

export const GET: APIRoute = () =>
  new Response(
    `# Core

Core is a desktop workspace for coordinating local coding agents. The private beta is distributed for Apple Silicon Macs.

- [Project](${GITHUB_REPOSITORY_URL})
- [Core releases](${GITHUB_REPOSITORY_URL}/releases)
- [Data and privacy](${GITHUB_REPOSITORY_URL}/blob/main/docs/user/telemetry.md)
`,
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
