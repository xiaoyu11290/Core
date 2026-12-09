/** Scalar subquery over the active provider thread of outer shell row t.
 * Ordinary timestamps need a single indexed seek + one payload. If this thread has an old,
 * nonstandard timestamp, retain SQLite's original time semantics (including time-relative
 * values) in the cold branch. CASE is lazy: a normal read does not execute that sort.
 */
export const latestShellContextUsageSql = `
  SELECT CASE WHEN pt.shell_usage_date = 1e99 THEN (
    SELECT json_extract(legacy.payload_json, '$.tokenUsage')
    FROM orchestration_v2_projection_provider_turns AS legacy
    WHERE legacy.provider_thread_id = t.active_provider_thread_id
      AND legacy.shell_usage_date IS NOT NULL
    ORDER BY julianday(json_extract(legacy.payload_json, '$.tokenUsage.updatedAt')) DESC,
      legacy.ordinal DESC LIMIT 1
  ) ELSE json_extract(pt.payload_json, '$.tokenUsage') END
  FROM orchestration_v2_projection_provider_turns AS pt
  WHERE pt.provider_thread_id = t.active_provider_thread_id
    AND pt.shell_usage_date IS NOT NULL
  ORDER BY pt.shell_usage_date DESC, pt.ordinal DESC LIMIT 1
`;
