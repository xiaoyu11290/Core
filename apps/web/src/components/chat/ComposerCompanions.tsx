import { Link } from "@tanstack/react-router";
import {
  companionAccessoryLayout,
  companionCharacters,
  companionCharacterRows,
  companionDisplaySize,
  companionEfforts,
  companionEmblems,
  companionFrames,
  companionPerchOffset,
  companionPoseCount,
  companionRunIsActive,
  companionRunJustCompleted,
  getCompanionCatalogModel,
  resolveCompanionEffort,
  resolveCompanionIdentity,
  selectProjectCompanionWorkers,
  type CompanionAtlas,
  type CompanionEmblem,
  type CompanionFamily,
  type CompanionEffort,
  type CompanionFrame,
  type CompanionRun,
} from "@t3tools/client-runtime/composer-companions";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection, ServerProvider } from "@t3tools/contracts";
import { useEffect, useState, type CSSProperties } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { useEnvironmentProviders } from "~/state/environments";
import { useQuietThreadProjection, useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import "./composerCompanions.css";

const assets = import.meta.glob<string>(
  "../../../../../packages/client-runtime/assets/companions/*.png",
  { eager: true, import: "default", query: "?url" },
);
const asset = (name: string) =>
  assets[`../../../../../packages/client-runtime/assets/companions/${name}.png`];

const EMBLEMS = Object.keys(companionEmblems);
const TAP_MS = 650;
const DONE_MS = 1200;
const SOFT_CHANGE_MS = 220;
const EVOLUTION_MS = 560;

type Identity = NonNullable<ReturnType<typeof resolveCompanionIdentity>>;

const familyCharms: Record<CompanionFamily, CompanionEmblem> = {
  claude: "quill",
  deepseek: "tide",
  kimi: "moon",
  qwen: "fan",
  glm: "fox",
  gemini: "orbit",
  grok: "bat",
  meta: "star",
  seed: "capsule",
  github: "branch",
  hunyuan: "flame",
  opencode: "leaf",
  mimo: "terminal",
  gpt: "star",
};
const modelCharms: Partial<Record<CompanionAtlas, CompanionEmblem>> = {
  "gpt-sol": "sun",
  "gpt-luna": "moon",
  "gpt-astra": "star",
  "gpt-terra": "crystal",
  "claude-haiku": "leaf",
  "claude-opus": "book",
  "claude-fable": "fox",
  "claude-mythos": "crown",
  "gemini-neon": "bolt",
  "gemini-argon": "crystal",
  "gemini-flash": "bolt",
  "mimo-pro": "terminal",
  "mimo-flash": "flame",
  "mimo-ultraspeed": "bolt",
  "kimi-code": "terminal",
  "grok-build": "terminal",
  "meta-scout": "leaf",
};

function CompanionArt({
  identity,
  effort,
  frame,
  small = false,
  gesture = 0,
}: {
  identity: Identity;
  effort: CompanionEffort;
  frame: CompanionFrame;
  small?: boolean;
  gesture?: number;
}) {
  const [lastEffort, setLastEffort] = useState(effort);
  const [change, setChange] = useState<{ from: CompanionEffort; rising: boolean } | null>(null);
  if (effort !== lastEffort) {
    setLastEffort(effort);
    setChange({
      from: lastEffort,
      rising: companionEfforts.indexOf(effort) > companionEfforts.indexOf(lastEffort),
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain the prior accessory until its CSS animation ends.
  useEffect(() => {
    if (!change) return;
    const timer = setTimeout(() => setChange(null), change.rising ? EVOLUTION_MS : SOFT_CHANGE_MS);
    return () => clearTimeout(timer);
  }, [change]);

  const size = small ? companionDisplaySize.worker : companionDisplaySize.primary;
  const layout = companionAccessoryLayout(size, effort, identity.emblem);
  const emblem = identity.emblem ? companionEmblems[identity.emblem] : null;
  const style = {
    "--companion-size": `${size}px`,
    "--companion-ink": emblem?.color ?? identity.accent,
  } as CSSProperties;
  const charm = identity.emblem ?? modelCharms[identity.atlas] ?? familyCharms[identity.family];
  const atlas = asset(identity.atlas);
  const accessory = (tier: CompanionEffort) => ({
    left: layout.left,
    right: "auto",
    width: layout.width,
    backgroundImage: `url("${atlas}")`,
    backgroundPosition: `${-companionEfforts.indexOf(tier) * layout.width}px 0`,
    backgroundSize: `${layout.width * companionEfforts.length}px ${size}px`,
  });
  return (
    <span
      aria-hidden="true"
      data-companion-art
      data-pose={frame}
      data-testid="composer-companion-art"
      data-companion-atlas={identity.atlas}
      data-companion-effort={effort}
      data-companion-evolution={change ? (change.rising ? "rise" : "return") : undefined}
      style={style}
    >
      {change ? (
        <span
          key={`out-${change.from}`}
          data-companion-layer="outgoing"
          style={accessory(change.from)}
        />
      ) : null}
      <span key={`in-${effort}`} data-companion-layer="current" style={accessory(effort)} />
      {change?.rising ? (
        <span key={effort} data-companion-layer="motif" style={accessory(effort)} />
      ) : null}
      {layout.pin && identity.emblem ? (
        <span
          data-companion-emblem
          style={{
            backgroundImage: `url("${asset("emblems")}")`,
            backgroundPositionX: -EMBLEMS.indexOf(identity.emblem) * layout.pin.size,
            backgroundSize: `${EMBLEMS.length * layout.pin.size}px ${layout.pin.size}px`,
            width: layout.pin.size,
            height: layout.pin.size,
            left: layout.pin.left,
            top: layout.pin.top,
          }}
        />
      ) : null}
      <span
        data-companion-layer="character"
        style={
          {
            "--character-x": `${-companionFrames[frame] * size}px`,
            "--character-y": `${-companionCharacters[identity.family].row * size}px`,
            "--character-width": `${companionPoseCount * size}px`,
            "--character-height": `${companionCharacterRows * size}px`,
          } as CSSProperties
        }
      />
      {frame === "tap" && (
        <span
          key={gesture}
          data-companion-charm={charm}
          data-flight={gesture % 2 === 0 ? "arc" : "rise"}
          style={{
            backgroundImage: `url("${asset("emblems")}")`,
            backgroundPositionX: -EMBLEMS.indexOf(charm) * 20,
            backgroundSize: `${EMBLEMS.length * 20}px 20px`,
          }}
        />
      )}
    </span>
  );
}

function MainCompanion({
  identity,
  effort,
  state,
}: {
  identity: Identity;
  effort: CompanionEffort;
  state: "idle" | "working" | "waiting" | "done";
}) {
  const { locale } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tap, setTap] = useState(0);
  const [settledTap, setSettledTap] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- end the temporary press reaction and cancel it on unmount.
  useEffect(() => {
    if (!tap) return;
    const timer = setTimeout(() => setSettledTap(tap), TAP_MS);
    return () => clearTimeout(timer);
  }, [tap]);
  const frame =
    state === "waiting"
      ? state
      : tap !== settledTap
        ? "tap"
        : state === "idle" && (hovered || focused)
          ? "hover"
          : state;
  const name = [companionCharacters[identity.family].name, identity.variant]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      data-companion-family={identity.family}
      data-companion-variant={identity.variant || undefined}
      data-companion-frame={frame}
      aria-label={locale === "zh-CN" ? `${name} 伙伴 · 变形` : `Transform ${name} companion`}
      aria-disabled={state === "waiting" || undefined}
      className="pointer-events-auto relative shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
      style={{ top: companionPerchOffset(identity.anchor) }}
      onPointerEnter={(event) => event.pointerType !== "touch" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse") event.preventDefault();
      }}
      onClick={() => {
        if (state !== "waiting") setTap((count) => count + 1);
      }}
    >
      <CompanionArt identity={identity} effort={effort} frame={frame} gesture={tap} />
    </button>
  );
}

function WorkerCompanion({ thread }: { thread: EnvironmentThreadShell }) {
  const { t } = useI18n();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const activeProjection = useQuietThreadProjection(ref)?.projection;
  const providers = useEnvironmentProviders().get(thread.environmentId);
  const run = activeProjection?.runs.find((item) => item.id === thread.runtime?.activeRunId);
  const selection = run?.modelSelection ?? thread.modelSelection;
  const catalogModel = getCompanionCatalogModel(selection, providers);
  const identity = resolveCompanionIdentity(selection, catalogModel);
  if (!identity) return null;
  const waiting =
    thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest;
  const activity = t(
    thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval"
      ? "sidebar.status.approval"
      : waiting
        ? "sidebar.status.projectChildQuestion"
        : "sidebar.status.working",
  );
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(ref)}
      aria-label={thread.title}
      aria-description={activity}
      title={`${thread.title} · ${activity}`}
      data-companion-family={identity.family}
      data-companion-variant={identity.variant || undefined}
      data-companion-worker
      className="pointer-events-auto shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
    >
      <CompanionArt
        key={`${selection.instanceId}:${selection.model}`}
        identity={identity}
        effort={resolveCompanionEffort(selection, catalogModel)}
        frame={waiting ? "waiting" : "working"}
        small
      />
    </Link>
  );
}

export function ComposerCompanions({
  selection,
  reported,
  providers,
  run,
  working,
  waiting,
  root,
  maxPromptEffort,
}: {
  selection: ModelSelection | null;
  reported?: ModelSelection | null | undefined;
  providers: ReadonlyArray<ServerProvider>;
  run: CompanionRun | null;
  working: boolean;
  waiting: boolean;
  root: EnvironmentThreadShell | null;
  maxPromptEffort: boolean;
}) {
  const threads = useVisibleThreadShells(root !== null);
  const workers = root ? selectProjectCompanionWorkers(root, threads) : [];
  const [previousRun, setPreviousRun] = useState(run);
  const [done, setDone] = useState(false);
  if (run?.id !== previousRun?.id || run?.status !== previousRun?.status) {
    setPreviousRun(run);
    setDone(companionRunJustCompleted(previousRun, run));
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire the celebration observed in this mounted conversation.
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [done]);
  const runOwnsSprite = run !== null && (companionRunIsActive(run.status) || done);
  const current = runOwnsSprite ? run.modelSelection : selection;
  const catalogModel = getCompanionCatalogModel(current, providers);
  const identity = resolveCompanionIdentity(current, catalogModel);
  if (!identity && workers.length === 0) return null;
  return (
    <div data-testid="composer-companions" data-composer-companions>
      {workers.length > 0 ? (
        <div data-companion-workers>
          {workers.map((thread) => (
            <WorkerCompanion
              key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
              thread={thread}
            />
          ))}
        </div>
      ) : null}
      {current && identity ? (
        <MainCompanion
          key={`${current.instanceId}:${current.model}`}
          identity={identity}
          effort={
            !runOwnsSprite && maxPromptEffort
              ? "max"
              : resolveCompanionEffort(current, catalogModel, reported)
          }
          state={
            waiting ? "waiting" : done ? "done" : working || runOwnsSprite ? "working" : "idle"
          }
        />
      ) : null}
    </div>
  );
}
