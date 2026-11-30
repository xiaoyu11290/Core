import { CORE_WORK_PROFILES, type CoreWorkProfile } from "@t3tools/contracts";
import { useId } from "react";
import { useI18n } from "../i18n/WebI18nContext";

const labels = {
  general: ["通用", "General"],
  engineering: ["软件开发", "Software development"],
  research: ["科研与数据分析", "Research and data analysis"],
  product: ["产品与运营", "Product and operations"],
} as const;

export function CoreWorkProfileSelect({
  value,
  disabled,
  onChange,
}: {
  value: CoreWorkProfile;
  disabled: boolean;
  onChange: (value: CoreWorkProfile) => void;
}) {
  const zh = useI18n().locale === "zh-CN";
  const id = useId();
  return (
    <div className="grid gap-2 text-sm font-medium">
      <label htmlFor={id}>{zh ? "常用工作" : "Type of work"}</label>
      <select
        id={id}
        className="h-10 rounded-md border border-input bg-background px-3 text-sm"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const choice = CORE_WORK_PROFILES.find((item) => item === event.target.value);
          if (choice) onChange(choice);
        }}
      >
        {CORE_WORK_PROFILES.map((profile) => (
          <option key={profile} value={profile}>
            {labels[profile][zh ? 0 : 1]}
          </option>
        ))}
      </select>
    </div>
  );
}
