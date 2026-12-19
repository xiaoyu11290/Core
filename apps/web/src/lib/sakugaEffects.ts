import { getDocumentActivity, subscribeDocumentActivity } from "./documentActivity";

const targetSelector = [
  '[data-slot="switch"]',
  '[data-slot="toggle"]',
  '[data-slot="checkbox"]',
  '[data-button-variant="default"]',
  '[data-button-variant="contrast"]',
  '[data-button-variant="outline"]',
  '[data-button-variant="secondary"]',
  '[data-style-choice="sakuga"]',
  "[data-composer-send]",
].join(",");

const navigation = [
  "[data-sidebar-actions] > button",
  "[data-project-heading] > [data-sidebar-row]",
  "[data-workspace-view-navigation] button",
  "[data-work-center] > nav a",
  "[data-settings-section]",
  "[data-task-opener]",
  "[data-dispatch-block] button[aria-expanded]",
  "[data-slot=command-item]",
].join(",");

export function installSakugaEffects() {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let effect: HTMLElement | undefined;
  const clear = () => {
    effect?.remove();
    effect = undefined;
  };
  const allowed = () => {
    const { visible, focused } = getDocumentActivity();
    return visible && focused && !reduced.matches;
  };
  const onActivity = () => {
    if (!allowed()) clear();
  };
  const play = (control: HTMLElement, dash = false) => {
    if (!allowed() || control.matches(":disabled,[aria-disabled=true],[data-disabled]")) return;
    const send = control.hasAttribute("data-composer-send");
    const full = document.documentElement.hasAttribute("data-sakuga-workspace");
    const rect = control.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    clear();
    const burst = document.createElement("span");
    burst.className = send ? "sakuga-hit sakuga-launch" : "sakuga-hit";
    burst.setAttribute("aria-hidden", "true");
    burst.style.left = rect.left + rect.width / 2 + "px";
    burst.style.top = rect.top + rect.height / 2 + "px";
    burst.style.width = Math.min(220, rect.width + 48) + "px";
    burst.style.height = Math.min(104, rect.height + 42) + "px";
    if (dash) {
      burst.dataset.sakugaFlare = "dash";
      burst.style.width = Math.min(rect.width + 16, 160) + "px";
      burst.style.height = Math.min(48, rect.height + 12) + "px";
    } else if (full) {
      burst.dataset.sakugaFlare = send ? "send" : "press";
      const stars = document.createElement("span");
      stars.className = "sakuga-stars";
      burst.append(stars);
    }
    if (send) {
      const word = document.createElement("b");
      word.textContent = "ドン!";
      burst.append(word);
    }
    document.body.append(burst);
    effect = burst;
    const hit = burst.animate(
      dash
        ? [
            { opacity: 0, transform: "translateX(-20%) scaleX(.45)" },
            { opacity: 1, transform: "translateX(-4%) scaleX(1.06)", offset: 0.36 },
            { opacity: 0, transform: "translateX(14%) scaleX(.94)" },
          ]
        : [
            { opacity: 0.2, transform: "scale(.42) rotate(-9deg)" },
            { opacity: 1, transform: "scale(1.1) rotate(2deg)", offset: 0.22 },
            { opacity: 1, transform: "scale(1) rotate(0deg)", offset: 0.42 },
            { opacity: 0, transform: send ? "translateY(-20px) scale(1.2)" : "scale(1.24)" },
          ],
      { duration: dash ? 235 : send ? 440 : 310, easing: "ease-out" },
    );
    hit.onfinish = hit.oncancel = () => {
      if (burst === effect) clear();
    };
  };
  const click = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    if (document.documentElement.hasAttribute("data-sakuga-workspace")) {
      const item = event.target.closest<HTMLElement>(navigation);
      if (item) return play(item, true);
    }
    const control = event.target.closest<HTMLElement>(targetSelector);
    if (control && !control.matches('[data-composer-send][type="submit"]')) play(control);
  };
  const submit = (event: Event) => {
    if (
      !(event.target instanceof HTMLFormElement) ||
      !event.target.hasAttribute("data-chat-composer-form")
    )
      return;
    const send = event.target.querySelector<HTMLButtonElement>("[data-composer-send]");
    if (send) play(send);
  };
  const stop = subscribeDocumentActivity(onActivity);
  reduced.addEventListener("change", onActivity);
  document.addEventListener("click", click, true);
  document.addEventListener("core:composer-sent", submit, true);
  return () => {
    stop();
    reduced.removeEventListener("change", onActivity);
    document.removeEventListener("click", click, true);
    document.removeEventListener("core:composer-sent", submit, true);
    clear();
  };
}
