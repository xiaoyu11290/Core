// Same worker-only pass-through as Vitest's browser runner; execute before the PPTX module graph.
globalThis.__vitest_browser_runner__ ??= { wrapDynamicImport: (load) => load() };
