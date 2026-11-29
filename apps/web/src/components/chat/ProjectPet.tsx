import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import petSprite from "../../assets/core-axolotl.png";
import "./projectPet.css";

const reactions = ["petted", "fed", "dancing", "sleeping", "awake"] as const;
const symbols = { petted: "♥", fed: "✦", dancing: "♪", sleeping: "zZ", awake: "!" } as const;
const copy = {
  en: {
    label: "Play with Ripple",
    wake: "Wake Ripple",
    petted: "Ripple wiggles its gills.",
    fed: "Ripple enjoyed the snack.",
    dancing: "Ripple does a little dance.",
    sleeping: "Ripple is taking a nap.",
    awake: "Ripple is awake again.",
  },
  "zh-CN": {
    label: "和小涟互动",
    wake: "叫醒小涟",
    petted: "小涟抖了抖鳃。",
    fed: "小涟吃到了小点心。",
    dancing: "小涟摇摇晃晃跳起了舞。",
    sleeping: "小涟趴下睡觉了。",
    awake: "小涟醒啦。",
  },
} as const;

export function ProjectPet() {
  const { locale } = useI18n();
  const t = copy[locale];
  const [interactions, setInteractions] = useState(0);
  const reaction =
    interactions === 0 ? undefined : reactions[(interactions - 1) % reactions.length];

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={reaction === "sleeping" ? t.wake : t.label}
        data-project-pet-trigger
        className="group grid size-12 cursor-pointer place-items-center rounded-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => setInteractions((count) => count + 1)}
      >
        <img
          key={interactions}
          data-reaction={reaction}
          data-project-pet=""
          src={petSprite}
          alt=""
          draggable={false}
          className="pointer-events-none size-12 object-contain motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5"
        />
      </button>
      <span className="sr-only" role="status">
        {reaction && t[reaction]}
      </span>
      {reaction && (
        <span
          key={interactions}
          aria-hidden
          data-project-pet-feedback
          className="pointer-events-none absolute right-0 bottom-full mb-1 px-2 py-1 text-lg font-bold text-primary"
        >
          {symbols[reaction]}
        </span>
      )}
    </div>
  );
}
