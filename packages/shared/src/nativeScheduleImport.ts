import { parse } from "smol-toml";
import type { ScheduledTaskUpsertInput } from "@t3tools/contracts";

export function readNativeSchedule(body: string) {
  let data;
  try {
    data = parse(body);
  } catch {
    return null;
  }
  const { name, prompt, rrule, cwds, model } = data;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    typeof prompt !== "string" ||
    !prompt.trim() ||
    typeof rrule !== "string"
  )
    return null;
  const rules = new URLSearchParams(
    rrule
      .trim()
      .replace(/^RRULE:/, "")
      .replaceAll(";", "&"),
  );
  const days = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const only = (...keys: string[]) =>
    [...rules.keys()].every((key) => keys.includes(key) && rules.getAll(key).length === 1);
  const freq = rules.get("FREQ");
  let schedule: ScheduledTaskUpsertInput["schedule"] | null = null;
  if (freq === "HOURLY" && only("FREQ", "INTERVAL")) {
    const interval = Number(rules.get("INTERVAL") ?? 1);
    if (Number.isSafeInteger(interval) && interval >= 1 && interval <= 8760)
      schedule = { type: "interval", everyMs: interval * 3_600_000 };
  } else if (
    (freq === "DAILY" || freq === "WEEKLY") &&
    only("FREQ", "INTERVAL", "BYDAY", "BYHOUR", "BYMINUTE", "BYSECOND") &&
    (rules.get("INTERVAL") ?? "1") === "1" &&
    (rules.get("BYSECOND") ?? "0") === "0"
  ) {
    const hour = rules.get("BYHOUR"),
      minute = rules.get("BYMINUTE");
    const weekdays = rules
      .get("BYDAY")
      ?.split(",")
      .map((day) => days.indexOf(day));
    if (
      hour !== null &&
      /^\d{1,2}$/.test(hour) &&
      Number(hour) < 24 &&
      minute !== null &&
      /^\d{1,2}$/.test(minute) &&
      Number(minute) < 60 &&
      (freq !== "WEEKLY" || weekdays?.length) &&
      weekdays?.some((n) => n < 0) !== true
    )
      schedule = {
        type: "fixed_time",
        timeOfDay: hour.padStart(2, "0") + ":" + minute.padStart(2, "0"),
        ...(weekdays ? { weekdays } : {}),
      };
  }
  return {
    title: name.trim(),
    prompt: prompt.trim(),
    schedule,
    cwds: Array.isArray(cwds) ? cwds.filter((p): p is string => typeof p === "string") : [],
    model: typeof model === "string" ? model : null,
  };
}
