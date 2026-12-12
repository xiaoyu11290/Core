import { RegistryContext } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
  AuthSettingsWriteScope,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type AgentSessionProjectCandidate,
  type AuthEnvironmentScope,
  type AuthSessionState,
  type EnvironmentCloudLinkStateResult,
  type ServerProvider,
  type TerminalSummary,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

type SessionResult = AsyncResult.AsyncResult<AuthSessionState, Error>;
type Project = { id: ProjectId; environmentId: EnvironmentId; workspaceRoot: string };
type CreateProjectInput = {
  environmentId: EnvironmentId;
  input: { projectId: ProjectId; workspaceRoot: string };
};
const state = vi.hoisted(() => ({
  sessions: new Map<string, unknown>(),
  projects: null as unknown,
  providers: null as unknown,
  config: null as unknown,
  candidates: null as unknown,
  createProject: vi.fn(),
  createNew: vi.fn(),
  updateSettings: vi.fn(),
  openMain: vi.fn(),
  importThreads: vi.fn(),
  refreshProviders: vi.fn(),
  completeOnboarding: vi.fn(),
  onDone: vi.fn(),
  scan: vi.fn(),
  refreshScan: vi.fn(),
  waitForProject: vi.fn(),
  cloud: false,
  auth: { isLoaded: true, isSignedIn: false, userId: null as string | null },
  linkState: null as unknown,
  linkError: null as string | null,
  refreshLinkState: vi.fn(),
  scanError: null as string | null,
  scanPending: false,
  terminals: null as unknown,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closeTerminal: vi.fn(),
}));

vi.mock(import("@t3tools/client-runtime/state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    createEnvironmentSessionAtoms: ((runtime: never) => ({
      ...actual.createEnvironmentSessionAtoms(runtime),
      sessionStateAtom: (id: EnvironmentId) => state.sessions.get(id),
    })) as never,
  };
});
vi.mock(import("../../cloud/publicConfig"), async (original) => ({
  ...(await original()),
  hasCloudPublicConfig: () => state.cloud,
}));
vi.mock(import("@clerk/react"), async (original) => ({
  ...(await original()),
  useAuth: (() => state.auth) as never,
}));
vi.mock(import("../clerk/clerkLoadFailure"), async (original) => ({
  ...(await original()),
  useClerkLoadFailed: () => false,
}));
vi.mock(import("../clerk/useT3ConnectAuthPrompt"), async (original) => ({
  ...(await original()),
  useT3ConnectAuthPrompt: (() => ({ openAuthPrompt: () => {} })) as never,
}));
vi.mock(import("../../cloud/cloudLinkState"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useCloudLinkState: (() => ({
      data: useAtomValue(state.linkState as Atom.Atom<EnvironmentCloudLinkStateResult | null>),
      error: state.linkError,
      isPending: false,
      refresh: state.refreshLinkState,
    })) as never,
  };
});
vi.mock(import("../../onboarding/firstRun"), async (original) => ({
  ...(await original()),
  completeOnboarding: state.completeOnboarding,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [{ environmentId: "primary", label: "primary" }],
  })) as never,
  usePrimaryEnvironmentId: (() => "primary") as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => state.providers) as never,
      configValueAtom: (() => state.config) as never,
      refreshProviders: "refreshProviders" as never,
      updateSettings: "updateSettings" as never,
      coreOpenProject: "openMain" as never,
    },
  };
});
vi.mock(import("../../state/entities"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjects: (() => useAtomValue(state.projects as Atom.Atom<Project[]>)) as never,
    readProjects: (() => appAtomRegistry.get(state.projects as Atom.Atom<Project[]>)) as never,
    waitForProject: ((ref: unknown) => state.waitForProject(ref)) as never,
  };
});
vi.mock(import("../../state/projects"), async (original) => ({
  ...(await original()),
  projectEnvironment: { create: "createProject", createNew: "createNew" } as never,
}));
vi.mock(import("../../state/agentSessions"), async (original) => ({
  ...(await original()),
  agentSessionImport: "importThreads" as never,
}));
vi.mock(import("../../onboarding/useProjectScans"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjectScans: (ids: readonly EnvironmentId[]) => {
      const candidates = useAtomValue(
        state.candidates as Atom.Atom<AgentSessionProjectCandidate[]>,
      );
      return ids.map((environmentId) => {
        state.scan({ environmentId });
        return {
          environmentId,
          data: (state.scanPending ? null : { candidates, truncated: false }) as never,
          isPending: state.scanPending,
          error: state.scanError,
          refresh: state.refreshScan,
        };
      });
    },
  };
});
vi.mock(import("../../state/terminal"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    terminalEnvironment: {
      ...actual.terminalEnvironment,
      open: "openTerminal",
      write: "writeTerminal",
      close: "closeTerminal",
    } as never,
  };
});
vi.mock(import("../../state/terminalSessions"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  const actual = await original();
  return {
    ...actual,
    useKnownTerminalSessions: ({ environmentId, threadId }) =>
      actual.selectKnownTerminalSessions(
        useAtomValue(state.terminals as Atom.Atom<ReadonlyArray<TerminalSummary>>),
        environmentId,
        threadId,
      ),
  };
});
vi.mock(import("../ThreadTerminalDrawer"), async (original) => ({
  ...(await original()),
  TerminalViewport: () => <div />,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((
    command:
      | "updateSettings"
      | "openMain"
      | "createProject"
      | "importThreads"
      | "createNew"
      | "refreshProviders"
      | "openTerminal"
      | "writeTerminal"
      | "closeTerminal",
  ) => state[command]) as never,
}));

import { welcomeProgressKey, welcomeImportSelectionKey } from "../../onboarding/welcomeState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { toastManager } from "../ui/toast";
import { CoreWelcomePage } from "./CoreWelcomePage";
import { WelcomePage } from "./WelcomePage";

const primaryId = EnvironmentId.make("primary");
const readyClaude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};
const permissionMessage = "This connection cannot import projects or thread history.";

function session(scopes: ReadonlyArray<AuthEnvironmentScope>): AuthSessionState {
  return {
    authenticated: true,
    scopes: [AuthOrchestrationReadScope, ...scopes],
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["bearer-access-token"],
      sessionCookieName: "t3_session",
    },
  };
}

function sessionAtom(environmentId: EnvironmentId) {
  return state.sessions.get(environmentId) as Atom.Writable<SessionResult>;
}

function projectsAtom() {
  return state.projects as Atom.Writable<ReadonlyArray<Project>>;
}

function candidatesAtom() {
  return state.candidates as Atom.Writable<ReadonlyArray<AgentSessionProjectCandidate>>;
}

function setGrant(environmentId: EnvironmentId, allowed: boolean) {
  appAtomRegistry.set(
    sessionAtom(environmentId),
    AsyncResult.success(session(allowed ? [AuthOrchestrationOperateScope] : [])),
  );
}

// Default selection only picks recently active projects, so pin "now".
const NOW = Date.parse("2026-01-01T00:00:00.000Z");

function candidate(
  path: string,
  overrides: Partial<AgentSessionProjectCandidate> = {},
): AgentSessionProjectCandidate {
  return {
    path,
    title: path.split("/").at(-1)!,
    sources: ["codex"],
    threadCount: 10,
    lastActiveAt: new Date(NOW - 60_000).toISOString(),
    alreadyImported: false,
    ...overrides,
  };
}

function recordProject({ environmentId, input }: CreateProjectInput) {
  appAtomRegistry.set(projectsAtom(), [
    ...appAtomRegistry.get(projectsAtom()),
    { id: input.projectId, environmentId, workspaceRoot: input.workspaceRoot },
  ]);
  return AsyncResult.success(undefined);
}

// Resolves once the project reaches the mocked projects atom; the real helper's timeout is
// replaced per test with a rejection.
function waitForRecordedProject(ref: { environmentId: EnvironmentId; projectId: string }) {
  const find = () =>
    appAtomRegistry
      .get(projectsAtom())
      .find(
        (project) => project.id === ref.projectId && project.environmentId === ref.environmentId,
      );
  return new Promise<Project>((resolve) => {
    const current = find();
    if (current) return resolve(current);
    const unsubscribe = appAtomRegistry.subscribe(projectsAtom(), () => {
      const project = find();
      if (!project) return;
      unsubscribe();
      resolve(project);
    });
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function pageText() {
  return document.body.textContent ?? "";
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function click(label: string) {
  const target = button(label);
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
}

async function mountWelcome(Page: typeof CoreWelcomePage | typeof WelcomePage = WelcomePage) {
  return render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Page environmentId={primaryId} onDone={state.onDone} />
    </RegistryContext.Provider>,
  );
}

// The mocked modules read `state`, so every test starts by replacing all of it.
// Returns the clock spy so each test can `using` it; the spy would otherwise outlive the test.
function setup() {
  const now = vi.spyOn(Date, "now").mockReturnValue(NOW);
  state.sessions.clear();
  for (const id of [primaryId]) {
    state.sessions.set(
      id,
      Atom.make<SessionResult>(AsyncResult.success(session([AuthOrchestrationOperateScope]))).pipe(
        Atom.keepAlive,
      ),
    );
  }
  state.projects = Atom.make<ReadonlyArray<Project>>([]).pipe(Atom.keepAlive);
  state.providers = Atom.make<ReadonlyArray<ServerProvider>>([readyClaude]).pipe(Atom.keepAlive);
  state.config = Atom.make(null).pipe(Atom.keepAlive);
  state.candidates = Atom.make<ReadonlyArray<AgentSessionProjectCandidate>>([
    candidate("/projects/first"),
    candidate("/projects/second"),
  ]).pipe(Atom.keepAlive);
  state.createProject
    .mockReset()
    .mockImplementation(async (input: CreateProjectInput) => recordProject(input));
  state.importThreads
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ importedCount: 1, skippedCount: 0 }));
  state.updateSettings.mockReset().mockResolvedValue(AsyncResult.success({}));
  state.openMain.mockReset().mockResolvedValue(AsyncResult.success("root"));
  state.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success({ providers: [] }));
  state.completeOnboarding.mockReset().mockResolvedValue(undefined);
  state.onDone.mockReset();
  state.scan.mockReset();
  state.refreshScan.mockReset();
  state.waitForProject.mockReset().mockImplementation(waitForRecordedProject);
  state.cloud = false;
  state.auth = { isLoaded: true, isSignedIn: false, userId: null };
  state.linkState = Atom.make<EnvironmentCloudLinkStateResult | null>(null).pipe(Atom.keepAlive);
  state.linkError = null;
  state.refreshLinkState.mockReset();
  state.scanError = null;
  state.scanPending = false;
  state.terminals = Atom.make<ReadonlyArray<TerminalSummary>>([]).pipe(Atom.keepAlive);
  for (const command of [state.openTerminal, state.writeTerminal, state.closeTerminal]) {
    command.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  }
  state.createNew.mockReset();
  localStorage.removeItem(welcomeProgressKey(primaryId));
  localStorage.removeItem(welcomeImportSelectionKey(primaryId));
  return now;
}

it("rechecks after project creation and can retry its history without recreating the project", async () => {
  using _now = setup();
  const creation = deferred<void>();
  state.createProject.mockImplementationOnce(async (input: CreateProjectInput) => {
    await creation.promise;
    return recordProject(input);
  });
  await using _screen = await mountWelcome();
  await click("Import 2 projects and start");
  expect(state.createProject).toHaveBeenCalledOnce();
  await act(async () => {
    setGrant(primaryId, false);
    creation.resolve();
    await creation.promise;
  });
  expect(state.importThreads).not.toHaveBeenCalled();
  expect(state.createProject).toHaveBeenCalledOnce();
  expect(state.onDone).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(pageText()).toContain(permissionMessage));

  await act(async () => setGrant(primaryId, true));
  // The first project now exists, so only the second counts as new.
  await click("Import 1 project and start");
  expect(state.createProject).toHaveBeenCalledTimes(2);
  expect(state.importThreads).toHaveBeenCalledTimes(2);
  expect(state.onDone).toHaveBeenCalledOnce();
});

it("completes accepted imports when permission is revoked after the final server write", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  const imported = deferred<{ importedCount: number; skippedCount: number }>();
  state.importThreads.mockImplementationOnce(async () =>
    AsyncResult.success(await imported.promise),
  );
  await using _screen = await mountWelcome();
  await click("Import 1 project and start");
  await act(async () => {
    setGrant(primaryId, false);
    imported.resolve({ importedCount: 1, skippedCount: 0 });
    await imported.promise;
  });
  expect(state.createProject).toHaveBeenCalledOnce();
  expect(state.importThreads).toHaveBeenCalledOnce();
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.onDone).toHaveBeenCalledOnce();
});

it("finishes setup without landing when the imported project never reaches the client", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  // The server accepts the project, but it never shows up in the client's projects.
  state.createProject.mockResolvedValue(AsyncResult.success(undefined));
  state.waitForProject.mockRejectedValue(new Error("The project did not appear."));
  state.completeOnboarding.mockRejectedValueOnce(new Error("offline"));
  await using _screen = await mountWelcome();
  using toastAdd = vi.spyOn(toastManager, "add");

  await click("Import 1 project and start");
  await vi.waitFor(() => expect(state.completeOnboarding).toHaveBeenCalledOnce());
  // A failed completion hands the step back instead of leaving it importing.
  await vi.waitFor(() => expect(button("Import 1 project and start").disabled).toBe(false));
  expect(state.onDone).not.toHaveBeenCalled();

  await click("Import 1 project and start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.onDone).toHaveBeenCalledWith(undefined);
  // The retry skips the project it already imported, but still counts its thread.
  await vi.waitFor(() =>
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ type: "success", title: "Imported 1 thread" }),
    ),
  );
});

it("waits for a ready agent to start, and Start without an agent still finishes setup", async () => {
  using _now = setup();
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, []);
  await using _screen = await mountWelcome();
  expect(button("Import 2 projects and start").disabled).toBe(true);

  await click("Start without an agent");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).toHaveBeenCalledTimes(2);
});

it.each(["legacy", "Core"])(
  "blocks leaving %s setup until the imported projects have landed",
  async (mode) => {
    using _now = setup();
    state.candidates = Atom.make(
      ["/one", "/two"].map((path) => ({ ...candidate(path), verifiedProject: true })),
    ).pipe(Atom.keepAlive);
    const creation = deferred<void>();
    state.createProject.mockImplementationOnce(async (input: CreateProjectInput) => {
      await creation.promise;
      return recordProject(input);
    });
    const landing = deferred<void>();
    state.waitForProject.mockImplementation(
      async (ref: { environmentId: EnvironmentId; projectId: string }) => {
        await landing.promise;
        return waitForRecordedProject(ref);
      },
    );
    await using screen = await mountWelcome(mode === "Core" ? CoreWelcomePage : WelcomePage);
    if (mode === "Core") {
      await click("Review projects");
    }
    await click(
      mode === "Core" ? "Import 2 projects and their conversations" : "Import 2 projects and start",
    );

    // A blocked navigation never settles, so it is not awaited.
    const leave = () =>
      act(async () => {
        void screen.router?.navigate({ to: "/settings" });
      });
    await leave();
    await act(async () => {
      creation.resolve();
      await creation.promise;
    });
    await vi.waitFor(() => expect(state.waitForProject).toHaveBeenCalledOnce());
    await leave();
    expect(screen.router?.state.location.pathname).toBe("/");

    const saved = deferred<void>();
    state.completeOnboarding.mockImplementationOnce(() => saved.promise);
    await act(async () => {
      landing.resolve();
      await landing.promise;
    });
    await vi.waitFor(() => expect(state.completeOnboarding).toHaveBeenCalledOnce());
    await leave();
    expect(screen.router?.state.location.pathname).toBe("/");

    await act(async () => {
      saved.resolve();
      await saved.promise;
    });
    await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
    expect(screen.router?.state.location.pathname).toBe("/");
    expect(state.createProject).toHaveBeenCalledTimes(2);
  },
);

it("gives projects a later scan finds the default, unless the main box was unchecked", async () => {
  using _now = setup();
  await using _screen = await mountWelcome();
  // Turning on another agent rescans and finds a recent project the user has not seen.
  const findProject = (path: string) =>
    act(async () =>
      appAtomRegistry.set(candidatesAtom(), [
        ...appAtomRegistry.get(candidatesAtom()),
        candidate(path),
      ]),
    );

  await click("Review all 2");
  await click("Select none");
  await findProject("/projects/third");
  await vi.waitFor(() => expect(button("Import 1 project and start").disabled).toBe(false));

  const importProjects = document.querySelector<HTMLElement>('[role="checkbox"]');
  await act(async () => importProjects?.click());
  await findProject("/projects/fourth");
  await vi.waitFor(() => expect(button("Start").disabled).toBe(false));
});

it("keeps the project choice across a visit to Settings until setup finishes", async () => {
  using _now = setup();
  {
    await using _first = await mountWelcome();
    const importProjects = document.querySelector<HTMLElement>('[role="checkbox"]');
    await act(async () => importProjects?.click());
    await vi.waitFor(() => expect(button("Start").disabled).toBe(false));
  }
  // Coming back from Settings mounts the page again.
  {
    await using _second = await mountWelcome();
    expect(button("Start").disabled).toBe(false);
    await click("Start");
    await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
    expect(state.createProject).not.toHaveBeenCalled();
  }
  await using _third = await mountWelcome();
  expect(button("Import 2 projects and start").disabled).toBe(false);
});

it("stays busy while setup saves after an import with nothing to open", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  state.importThreads.mockResolvedValue(AsyncResult.success({ importedCount: 0, skippedCount: 1 }));
  const saved = deferred<void>();
  state.completeOnboarding.mockImplementationOnce(() => saved.promise);
  await using _screen = await mountWelcome();

  await click("Import 1 project and start");
  await vi.waitFor(() => expect(state.completeOnboarding).toHaveBeenCalledOnce());
  expect(button("Importing…").disabled).toBe(true);
  await act(async () => {
    saved.resolve();
    await saved.promise;
  });
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).toHaveBeenCalledOnce();
});

it("leaves projects already in Core out of the default import, unless the box is checked", async () => {
  using _now = setup();
  const existing = ProjectId.make("existing");
  const justAdded = ProjectId.make("just-added");
  appAtomRegistry.set(projectsAtom(), [
    { id: existing, environmentId: primaryId, workspaceRoot: "/projects/first" },
    // Added a moment ago, so the cached scan does not know it exists yet.
    { id: justAdded, environmentId: primaryId, workspaceRoot: "/projects/second" },
  ]);
  appAtomRegistry.set(candidatesAtom(), [
    candidate("/projects/first", { alreadyImported: true, projectId: existing }),
    candidate("/projects/second"),
    candidate("/projects/third"),
  ]);
  {
    await using _screen = await mountWelcome();
    await vi.waitFor(() => expect(pageText()).toContain("Import 1 project and their threads"));
  }

  // With every project already in T3 Code, checking the box still picks them.
  appAtomRegistry.set(candidatesAtom(), appAtomRegistry.get(candidatesAtom()).slice(0, 2));
  await using _screen = await mountWelcome();
  const importProjects = document.querySelector<HTMLElement>('[role="checkbox"]');
  await act(async () => importProjects?.click());
  await vi.waitFor(() => expect(pageText()).toContain("Import 2 projects and their threads"));
  expect(button("Import threads and start").disabled).toBe(false);
});

it("keeps the started projects checked when the page opens again after a quit", async () => {
  using _now = setup();
  const imported = deferred<{ importedCount: number; skippedCount: number }>();
  state.importThreads.mockImplementationOnce(async () =>
    AsyncResult.success(await imported.promise),
  );
  {
    await using _first = await mountWelcome();
    await click("Import 2 projects and start");
    await vi.waitFor(() => expect(state.importThreads).toHaveBeenCalledOnce());
  }
  // The app quit during the first project's history; it now exists in T3 Code.
  const [first] = appAtomRegistry.get(projectsAtom());
  appAtomRegistry.set(candidatesAtom(), [
    candidate("/projects/first", { alreadyImported: true, projectId: first!.id }),
    candidate("/projects/second"),
  ]);
  await using _second = await mountWelcome();
  await vi.waitFor(() => expect(pageText()).toContain("Import 2 projects and their threads"));
});

it("keeps the project controls when a later scan fails", async () => {
  using _now = setup();
  await using _screen = await mountWelcome();
  state.scanError = "The scan timed out.";
  await act(async () =>
    appAtomRegistry.set(candidatesAtom(), [...appAtomRegistry.get(candidatesAtom())]),
  );
  await vi.waitFor(() => expect(pageText()).toContain("Could not check projects again."));
  expect(button("Import 2 projects and start").disabled).toBe(false);
  expect(button("Retry").disabled).toBe(false);
});

it("keeps saved picks when Start comes before the project list loads", async () => {
  using _now = setup();
  const saved = JSON.stringify({ knownKeys: ["a"], keys: ["a"], optedOut: false });
  localStorage.setItem(welcomeImportSelectionKey(primaryId), saved);
  state.scanPending = true;
  await using _screen = await mountWelcome();

  await click("Start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  // An import a quit cut short is still checked on the next visit.
  expect(localStorage.getItem(welcomeImportSelectionKey(primaryId))).toBe(saved);
});

it("offers Update for a signed-in agent whose version is broken, and keeps Start off", async () => {
  using _now = setup();
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    {
      ...readyClaude,
      compatibilityAdvisory: {
        status: "broken",
        message: "Update Claude Code to 2.0 or later.",
        recommendedVersion: "2.0.0",
        recommendedRange: null,
      },
    },
  ]);
  await using _screen = await mountWelcome();
  await vi.waitFor(() => expect(pageText()).toContain("Update Claude Code to 2.0 or later."));
  const update = [...document.querySelectorAll("a")].find(
    (element) => element.textContent?.trim() === "Update",
  );
  expect(update?.getAttribute("href")).toContain("/settings/providers");
  expect(button("Import 2 projects and start").disabled).toBe(true);
});

it("installs a local CodeBuddy CLI on the selected Windows host and rechecks the instance", async () => {
  using _now = setup();
  const instanceId = ProviderInstanceId.make("work-codebuddy");
  const driver = ProviderDriverKind.make("acpRegistry");
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(
      session([AuthProvidersManageScope, AuthTerminalOperateScope, AuthOrchestrationReadScope]),
    ),
  );
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    cwd: "C:\\work",
    environment: { platform: { os: "windows" } },
    keybindings: [],
    settings: {
      providerInstances: {
        [instanceId]: {
          driver,
          enabled: true,
          config: { source: "local", commandPath: "codebuddy", commandArgs: ["--acp"] },
        },
      },
      projectSettingsOverrides: {},
    },
  });
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    {
      ...readyClaude,
      instanceId,
      driver,
      displayName: "CodeBuddy CLI",
      installed: false,
      status: "error",
      auth: { status: "unknown" },
    },
  ]);
  await using screen = await mountWelcome(CoreWelcomePage);
  await screen.getByRole("button", { name: "Install: CodeBuddy CLI" }).click();
  await screen.getByRole("button", { name: "Install", exact: true }).click();
  await vi.waitFor(() =>
    expect(state.writeTerminal).toHaveBeenCalledWith({
      environmentId: primaryId,
      input: expect.objectContaining({
        data: expect.stringContaining("irm https://www.codebuddy.cn/cli/install.ps1 | iex"),
      }),
    }),
  );
  expect(state.openTerminal).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: expect.objectContaining({ cwd: "C:\\work", providerInstanceId: instanceId }),
  });
  await screen.getByRole("button", { name: "Check connection" }).click();
  expect(state.refreshProviders).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: { instanceId, refreshModels: true, reloadSecrets: true },
  });
});

it("offers terminal sign-in for MiMo when ACP is ready without an account status", async () => {
  using _now = setup();
  const instanceId = ProviderInstanceId.make("mimo-code");
  const driver = ProviderDriverKind.make("acpRegistry");
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(session([AuthProvidersManageScope, AuthTerminalOperateScope])),
  );
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    cwd: "/Users/dev",
    environment: { platform: { os: "darwin" } },
    keybindings: [],
    settings: {
      providerInstances: {
        [instanceId]: {
          driver,
          config: { source: "local", commandPath: "mimo", commandArgs: ["acp"] },
        },
      },
      projectSettingsOverrides: {},
    },
  });
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    { ...readyClaude, instanceId, driver, displayName: "MiMo Code", auth: { status: "unknown" } },
  ]);
  await using screen = await mountWelcome(CoreWelcomePage);
  await screen.getByRole("button", { name: "Sign in: MiMo Code" }).click();
  await screen.getByRole("button", { name: "Sign in via CLI" }).click();
  await vi.waitFor(() =>
    expect(state.writeTerminal).toHaveBeenCalledWith({
      environmentId: primaryId,
      input: expect.objectContaining({
        data: 'PATH="${PATH:+$PATH:}$HOME/.mimocode/bin" mimo auth login',
      }),
    }),
  );
});

it("checks an agent again once its install command finishes in the setup terminal", async () => {
  using _now = setup();
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(session([AuthOrchestrationOperateScope, AuthTerminalOperateScope])),
  );
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    cwd: "/Users/dev",
    environment: { platform: { os: "darwin" } },
    keybindings: [],
    settings: { providerInstances: {}, projectSettingsOverrides: {} },
  });
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    { ...readyClaude, installed: false, status: "error", auth: { status: "unknown" } },
  ]);
  await using _screen = await mountWelcome();
  await vi.waitFor(() => button("Install"));
  await click("Install");
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
  const { terminalId, threadId } = state.openTerminal.mock.calls[0]![0].input;
  const terminals = state.terminals as Atom.Writable<ReadonlyArray<TerminalSummary>>;
  const terminal: TerminalSummary = {
    threadId,
    terminalId,
    cwd: "/Users/dev",
    worktreePath: null,
    status: "running",
    pid: 123,
    exitCode: null,
    exitSignal: null,
    hasRunningSubprocess: true,
    label: "Claude setup",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const recheck = {
    environmentId: primaryId,
    input: { instanceId: readyClaude.instanceId, reloadSecrets: true },
  };

  await act(async () => appAtomRegistry.set(terminals, [terminal]));
  expect(state.refreshProviders).not.toHaveBeenCalledWith(recheck);
  await act(async () =>
    appAtomRegistry.set(terminals, [
      { ...terminal, status: "exited", exitCode: 0, hasRunningSubprocess: false },
    ]),
  );
  expect(state.refreshProviders).toHaveBeenCalledWith(recheck);
  expect(state.closeTerminal).not.toHaveBeenCalled();
});

it("keeps an import opt-out on the page when storage cannot save it", async () => {
  using _now = setup();
  await using _screen = await mountWelcome();
  using _full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  });
  const importProjects = document.querySelector<HTMLElement>('[role="checkbox"]');
  await act(async () => importProjects?.click());

  await click("Start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).not.toHaveBeenCalled();
});

it("opens the list of agents to add once the checks find none, even after a wrong first status", async () => {
  using _now = setup();
  const pi = {
    ...readyClaude,
    instanceId: ProviderInstanceId.make("pi"),
    driver: ProviderDriverKind.make("pi"),
  };
  // Pi's first status says installed before its check runs.
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    { ...pi, status: "warning", auth: { status: "unknown" } },
  ]);
  await using _screen = await mountWelcome();
  await act(async () =>
    appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
      { ...pi, installed: false, status: "error", auth: { status: "unknown" } },
    ]),
  );
  const fold = () =>
    [...document.querySelectorAll("button")].find((element) =>
      element.textContent?.startsWith("Set up an agent"),
    );
  await vi.waitFor(() => expect(fold()?.getAttribute("aria-expanded")).toBe("true"));

  // Turning an agent on starts a new check; the open list stays where the user is working.
  await act(async () =>
    appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
      { ...pi, installed: false, status: "warning", auth: { status: "unknown" } },
    ]),
  );
  expect(fold()?.getAttribute("aria-expanded")).toBe("true");
});

it.each(["legacy", "Core"])(
  "starts %s without importing when this connection cannot import projects",
  async (mode) => {
    using _now = setup();
    setGrant(primaryId, false);
    await using _screen = await mountWelcome(mode === "Core" ? CoreWelcomePage : WelcomePage);
    expect(pageText()).not.toContain("Review all");

    await click(mode === "Core" ? "Open Core without importing" : "Start");
    await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
    expect(state.createProject).not.toHaveBeenCalled();
  },
);

it("skips setup without scanning project history or changing agents", async () => {
  using _now = setup();
  await using _screen = await mountWelcome(CoreWelcomePage);
  expect(state.scan).not.toHaveBeenCalled();
  await click("Skip setup");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledWith(undefined));
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.scan).not.toHaveBeenCalled();
  expect(state.updateSettings).not.toHaveBeenCalled();
});
it.each([320, 1200])(
  "orients keyboard focus on an explicit Core setup step at %ipx",
  async (width) => {
    using _now = setup();
    state.config = Atom.make({
      newProjectsRoot: "/scratch/projects",
      settings: { providerInstances: {} },
      environment: { platform: { os: "linux" } },
    }).pipe(Atom.keepAlive);
    state.providers = Atom.make([]).pipe(Atom.keepAlive);
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, width === 320 ? 568 : 800);
    try {
      await using screen = await mountWelcome(CoreWelcomePage);
      const heading = screen.getByRole("heading", { level: 1 });
      await expect.element(heading).not.toHaveFocus();
      const start = screen.getByRole("button", { name: "Start with a project" });
      (start.element() as HTMLButtonElement).focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(heading).toHaveTextContent("Open your project chat");
      const bounds = heading.element().getBoundingClientRect();
      await expect.element(heading).toHaveFocus();
      expect(bounds.top).toBeGreaterThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight);
      await userEvent.keyboard("{Tab}");
      const name = screen.getByLabelText("Project name", { exact: true });
      await expect.element(name).toHaveFocus();
      await userEvent.keyboard("Example");
      await expect.element(name).toHaveValue("Example");
      await expect.element(name).toHaveFocus();
      const back = screen.getByRole("button", { name: "Back" });
      (back.element() as HTMLButtonElement).focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(heading).toHaveTextContent("Connect your local agents");
      await expect.element(heading).toHaveFocus();
      expect(state.scan).not.toHaveBeenCalled();
      expect(state.createNew).not.toHaveBeenCalled();
    } finally {
      await page.viewport(viewport.width, viewport.height);
    }
  },
);

it("leaves keyboard focus elsewhere when saving finishes during Core setup", async () => {
  using _now = setup();
  state.sessions.set(
    primaryId,
    Atom.make(
      AsyncResult.success(session([AuthOrchestrationOperateScope, AuthSettingsWriteScope])),
    ).pipe(Atom.keepAlive),
  );
  state.config = Atom.make({
    newProjectsRoot: "/scratch/projects",
    settings: { providerInstances: {} },
    environment: { platform: { os: "linux" } },
  }).pipe(Atom.keepAlive);
  const save = deferred<void>();
  state.updateSettings.mockImplementationOnce(async () => {
    await save.promise;
    return AsyncResult.success({});
  });
  state.providers = Atom.make([
    {
      ...readyClaude,
      models: [{ slug: "claude-sonnet-4-6", name: "Sonnet", isCustom: false, capabilities: null }],
    },
  ]).pipe(Atom.keepAlive);
  await using screen = await mountWelcome(CoreWelcomePage);
  await click("Models and notes");
  await screen.getByLabelText("My note").fill("Review forms");

  const start = screen.getByRole("button", { name: "Start with a project" });
  (start.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(state.updateSettings).toHaveBeenCalledOnce());
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  try {
    elsewhere.focus();
    await act(async () => {
      save.resolve();
      await save.promise;
    });
    await expect
      .element(screen.getByRole("heading", { name: "Open your project chat" }))
      .toBeVisible();
    expect(document.activeElement).toBe(elsewhere);
  } finally {
    elsewhere.remove();
  }
});

it("opens a standalone chat from setup and lets a failed opening be retried", async () => {
  using _now = setup();
  state.config = Atom.make({
    scratchWorkspaceRoot: "/scratch/chat",
    newProjectsRoot: "/scratch/projects",
    settings: { providerInstances: {} },
    environment: { platform: { os: "linux" } },
  }).pipe(Atom.keepAlive);
  state.providers = Atom.make([
    {
      ...readyClaude,
      models: [{ slug: "solo", name: "Solo", isCustom: false, capabilities: null }],
    },
  ]).pipe(Atom.keepAlive);
  state.onDone.mockResolvedValueOnce(false);
  await using screen = await mountWelcome(CoreWelcomePage);
  await click("Continue without a project");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledWith("standalone"));
  await expect.element(screen.getByText(/Could not open the new chat/)).toBeVisible();
  await click("Models and notes");
  await expect
    .element(screen.getByRole("button", { name: "Continue without a project" }))
    .toBeVisible();
  await click("Continue without a project");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledTimes(2));
  expect(state.createNew).not.toHaveBeenCalled();
});

it("restores the project draft and retries the opening without creating a second project", async () => {
  using _now = setup();
  state.config = Atom.make({
    newProjectsRoot: "/scratch/projects",
    settings: { providerInstances: {} },
    environment: { platform: { os: "linux" }, capabilities: { projectCreationInstructions: true } },
  }).pipe(Atom.keepAlive);
  state.providers = Atom.make([]).pipe(Atom.keepAlive);
  state.createNew.mockResolvedValue(
    AsyncResult.success({
      projectId: ProjectId.make("first"),
      workspaceRoot: "/scratch/projects/My first project",
    }),
  );
  {
    await using screen = await mountWelcome(CoreWelcomePage);
    await click("Start with a project");
    await screen.getByLabelText("Project name", { exact: true }).fill("My first project");
  }
  await using screen = await mountWelcome(CoreWelcomePage);
  await expect
    .element(screen.getByLabelText("Project name", { exact: true }))
    .toHaveValue("My first project");
  await expect.element(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();
  await expect.element(screen.getByText(/Connect an agent in Settings/)).toBeVisible();
  state.completeOnboarding.mockRejectedValueOnce(new Error("Offline"));
  await screen
    .getByRole("textbox", { name: "Project instructions" })
    .fill(" Include page numbers. ");
  await click("Create and open chat");
  await expect.element(screen.getByRole("alert")).toBeVisible();
  state.onDone.mockResolvedValueOnce(false);
  await click("Open main chat");
  await expect
    .element(
      screen.getByText(
        "Could not open the main chat. Check the environment connection and try again.",
        { exact: true },
      ),
    )
    .toBeVisible();
  await click("Open main chat");
  await vi.waitFor(() =>
    expect(state.onDone).toHaveBeenCalledWith({ environmentId: primaryId, projectId: "first" }),
  );
  expect(state.createNew).toHaveBeenCalledExactlyOnceWith({
    environmentId: primaryId,
    input: { name: "My first project", initialInstructions: "Include page numbers." },
  });
  expect(state.scan).not.toHaveBeenCalled();
});

it("reviews verified projects before importing their conversations", async () => {
  using _now = setup();
  state.candidates = Atom.make([
    { ...candidate("/saved"), verifiedProject: true },
    candidate("/loose"),
  ]).pipe(Atom.keepAlive);
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <CoreWelcomePage environmentId={primaryId} onDone={state.onDone} />
    </RegistryContext.Provider>,
  );
  expect(state.scan).not.toHaveBeenCalled();
  await click("Review projects");
  expect(state.scan).toHaveBeenCalled();
  expect(state.createProject).not.toHaveBeenCalled();
  await expect.element(_screen.getByText("saved", { exact: true }).first()).toBeVisible();
  await click("Import 1 project and its conversations");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).toHaveBeenCalledOnce();
  expect(state.openMain).toHaveBeenCalledOnce();
  expect(state.onDone).toHaveBeenCalledWith({
    environmentId: primaryId,
    projectId: state.createProject.mock.calls[0]![0].input.projectId,
  });
  expect(state.importThreads).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: expect.objectContaining({ expectedWorkspaceRoot: "/saved", projectHistory: true }),
  });
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
});

it("saves the chosen main model before importing history during normal Core setup", async () => {
  using _now = setup();
  state.sessions.set(
    primaryId,
    Atom.make(
      AsyncResult.success(session([AuthOrchestrationOperateScope, AuthSettingsWriteScope])),
    ).pipe(Atom.keepAlive),
  );
  state.providers = Atom.make([
    {
      ...readyClaude,
      models: ["visual", "logic", "plain"].map((slug) => ({
        slug,
        name: slug,
        isCustom: false,
        capabilities:
          slug === "plain"
            ? null
            : {
                optionDescriptors: [
                  {
                    id: "thought_level",
                    type: "select" as const,
                    role: "reasoning" as const,
                    label: "Thinking",
                    options: [
                      { id: "low", label: "Low" },
                      { id: "high", label: "High" },
                    ],
                  },
                ],
              },
      })),
    },
  ]).pipe(Atom.keepAlive);
  state.candidates = Atom.make([{ ...candidate("/saved"), verifiedProject: true }]).pipe(
    Atom.keepAlive,
  );
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <CoreWelcomePage environmentId={primaryId} onDone={state.onDone} />
    </RegistryContext.Provider>,
  );
  await click("Models and notes");
  await screen
    .getByLabelText("Default main chat model")
    .selectOptions(JSON.stringify([readyClaude.instanceId, "logic"]));
  await screen.getByLabelText("My note").fill("Visual assets");
  await screen.getByLabelText("Main chat reasoning effort").selectOptions("high");
  await screen.getByLabelText("Worker reasoning effort").selectOptions("low");
  await screen
    .getByLabelText("Model to annotate")
    .selectOptions(JSON.stringify([readyClaude.instanceId, "plain"]));
  await expect.element(screen.getByLabelText("Worker reasoning effort")).not.toBeInTheDocument();
  await click("Review projects");
  expect(state.updateSettings).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: {
      patch: {
        defaultModelSelection: {
          instanceId: readyClaude.instanceId,
          model: "logic",
          options: [{ id: "thought_level", value: "high" }],
        },
        coreModelUsageNotes: { claudeAgent: { visual: "Visual assets" } },
        coreModelReasoning: { claudeAgent: { visual: "low" } },
      },
    },
  });
  expect(state.createProject).not.toHaveBeenCalled();
  await click("Import 1 project and its conversations");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.importThreads).toHaveBeenCalledOnce();
});

it("stops before reading history when access changes while Core opens the project chat", async () => {
  using _now = setup();
  state.candidates = Atom.make([{ ...candidate("/one"), verifiedProject: true }]).pipe(
    Atom.keepAlive,
  );
  const opened = deferred<void>();
  state.openMain.mockImplementationOnce(async () => {
    await opened.promise;
    return AsyncResult.success("root");
  });
  await using _screen = await mountWelcome(CoreWelcomePage);
  await click("Review projects");
  await click("Import 1 project and its conversations");
  await vi.waitFor(() => expect(state.openMain).toHaveBeenCalledOnce());
  await act(async () => {
    setGrant(primaryId, false);
    opened.resolve();
    await opened.promise;
  });
  expect(state.importThreads).not.toHaveBeenCalled();
  expect(state.onDone).not.toHaveBeenCalled();
  await act(async () => setGrant(primaryId, true));
  await click("Import 1 project and its conversations");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).toHaveBeenCalledOnce();
});

it("retries saving a custom note without copying built-in guidance into settings", async () => {
  using _now = setup();
  state.sessions.set(
    primaryId,
    Atom.make(
      AsyncResult.success(session([AuthOrchestrationOperateScope, AuthSettingsWriteScope])),
    ).pipe(Atom.keepAlive),
  );
  state.candidates = Atom.make([{ ...candidate("/saved"), verifiedProject: true }]).pipe(
    Atom.keepAlive,
  );
  state.providers = Atom.make([
    {
      ...readyClaude,
      models: [{ slug: "claude-sonnet-4-6", name: "Sonnet", isCustom: false, capabilities: null }],
    },
  ]).pipe(Atom.keepAlive);
  state.updateSettings.mockRejectedValueOnce(new Error("Offline"));
  await using screen = await mountWelcome(CoreWelcomePage);
  await click("Models and notes");
  const input = screen.getByLabelText("My note");
  await expect.element(input).toHaveValue("");
  await expect.element(input).toHaveAccessibleDescription(/frontend forms/i);
  await input.fill("Review forms");
  await click("Review projects");
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(state.createProject).not.toHaveBeenCalled();
  await click("Review projects");
  expect(state.createProject).not.toHaveBeenCalled();
  await click("Import 1 project and its conversations");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.updateSettings).toHaveBeenCalledTimes(2);
  expect(state.updateSettings).toHaveBeenLastCalledWith({
    environmentId: primaryId,
    input: {
      patch: { coreModelUsageNotes: { claudeAgent: { "claude-sonnet-4-6": "Review forms" } } },
    },
  });
  expect(state.importThreads).toHaveBeenCalledOnce();
});
