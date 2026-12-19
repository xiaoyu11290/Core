import { getDocumentActivity, subscribeDocumentActivity } from "./documentActivity";

const targetSelector = [
  '[data-slot="switch"]',
  '[data-slot="toggle"]',
  '[data-slot="checkbox"]',
  '[data-button-variant="default"]',
  '[data-button-variant="outline"]',
  '[data-button-variant="secondary"]',
  '[data-style-choice="sakuga"]',
  "[data-composer-send]",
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
  const play = (control: HTMLElement) => {
    if (!allowed() || control.matches(":disabled,[aria-disabled=true],[data-disabled]")) return;
    const send = control.hasAttribute("data-composer-send");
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
    if (send) {
      const word = document.createElement("b");
      word.textContent = "ドン!";
      burst.append(word);
    }
    document.body.append(burst);
    effect = burst;
    const hit = burst.animate(
      [
        { opacity: 0.2, transform: "scale(.42) rotate(-9deg)" },
        { opacity: 1, transform: "scale(1.1) rotate(2deg)", offset: 0.22 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", offset: 0.42 },
        { opacity: 0, transform: send ? "translateY(-20px) scale(1.2)" : "scale(1.24)" },
      ],
      { duration: send ? 440 : 310, easing: "ease-out" },
    );
    hit.onfinish = hit.oncancel = () => {
      if (burst === effect) clear();
    };
  };
  const click = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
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
