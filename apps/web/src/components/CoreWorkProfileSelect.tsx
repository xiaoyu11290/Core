import { CORE_WORK_PROFILES, type CoreWorkProfile } from "@t3tools/contracts";
import { useId } from "react";
import { useGT } from "gt-react";

const labels = {
  general: "General",
  engineering: "Software development",
  research: "Research and data analysis",
  product: "Product and operations",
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
            {gt(labels[profile])}
          </option>
        ))}
      </select>
    </div>
  );
}
