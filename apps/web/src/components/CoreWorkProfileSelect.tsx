import { CORE_WORK_PROFILES, type CoreWorkProfile } from "@t3tools/contracts";
import { useId } from "react";
import { useGT } from "gt-react";

import { useI18n } from "~/i18n/WebI18nContext";
const labels = {
  general: ["通用", "General"],
  engineering: ["软件开发", "Software development"],
  research: ["科研与论文", "Research and data analysis"],
  product: ["产品与运营", "Product and operations"],
  design: ["设计与创意", "Design and creative work"],
  writing: ["写作与传播", "Writing and communications"],
  business: ["商务与办公", "Business and office"],
  education: ["教学与学习", "Teaching and learning"],
  data: ["数据与分析", "Data and analytics"],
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
  const gt = useGT();
  const { locale } = useI18n();
  const id = useId();
  return (
    <div className="grid gap-2 text-sm font-medium">
      <label htmlFor={id}>{gt("Type of work")}</label>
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
            {locale === "zh-CN" ? labels[profile][0] : gt(labels[profile][1])}
          </option>
        ))}
      </select>
    </div>
  );
}
