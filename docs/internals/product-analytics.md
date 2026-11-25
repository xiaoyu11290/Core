# Product analytics in Core

Core keeps the analytics service interface for existing callers. Its production layer has no filesystem, identity, or HTTP dependency. Relay connection tracing is disabled across clients. Explicit OTLP configuration and provider quota requests have separate paths. See [Core data and privacy](../user/telemetry.md).
