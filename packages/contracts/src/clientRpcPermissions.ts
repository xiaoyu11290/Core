import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthFilesystemWriteScope,
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsServerRefreshProvidersRpc } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.coreVersionsAction]: AuthFilesystemWriteScope,
  [WS_METHODS.coreCoordinationAction]: AuthOrchestrationOperateScope,
  [WS_METHODS.coreWorkflowsAction]: AuthOrchestrationOperateScope,
  [WS_METHODS.coreProfilesAction]: AuthOrchestrationOperateScope,
  [WS_METHODS.coreImpactAction]: AuthOrchestrationOperateScope,
  [WS_METHODS.coreDecision]: AuthOrchestrationOperateScope,
  [WS_METHODS.coreTaskManage]: AuthOrchestrationOperateScope,
  [WS_METHODS.coreTaskNodeDetail]: AuthOrchestrationReadScope,
  [WS_METHODS.projectsModifyFolder]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsProbeMcp]: AuthTerminalOperateScope,
  [WS_METHODS.projectsAssignSkill]: AuthFilesystemWriteScope,
  [WS_METHODS.agentDataTransfer]: AuthProvidersManageScope,
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsSubscribe]: AuthOrchestrationReadScope,
  [WS_METHODS.providerAccountsList]: AuthOrchestrationReadScope,
  [WS_METHODS.providerAccountsBeginSignIn]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsGetSignInSession]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsSubmitSignInCode]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsCancelSignIn]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsAdd]: AuthProvidersManageScope,
  [WS_METHODS.sharedPluginsList]: AuthProvidersManageScope,
  [WS_METHODS.sharedPluginsAuthorize]: AuthProvidersManageScope,
  [WS_METHODS.sharedPluginsConfigure]: AuthProvidersManageScope,
  [WS_METHODS.sharedPluginsSearch]: AuthProvidersManageScope,
  [WS_METHODS.sharedPluginsInspect]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsValidate]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsUpdate]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsRemove]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsSwitch]: AuthProvidersManageScope,
  [WS_METHODS.providerAccountsRefreshQuota]: AuthOrchestrationReadScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodeProviderRefresh = Schema.decodeUnknownSync(
  Schema.toType(WsServerRefreshProvidersRpc.payloadSchema),
);
/** Passive status checks must not acquire the authority to re-read credentials or rescan installations. */
export function providerRefreshNeedsManagement(input: {
  reloadSecrets?: boolean | undefined;
  discoverAgents?: boolean | undefined;
  instanceId?: string | undefined;
}) {
  return (
    input.reloadSecrets === true ||
    (input.discoverAgents === true && input.instanceId === undefined)
  );
}

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (
    method === WS_METHODS.serverRefreshProviders &&
    input !== undefined &&
    providerRefreshNeedsManagement(decodeProviderRefresh(input))
  ) {
    return [AuthOrchestrationReadScope, AuthProvidersManageScope];
  }
  if (method === WS_METHODS.coreVersionsQuery || method === WS_METHODS.coreImpactQuery) {
    return [AuthFilesystemReadScope, AuthOrchestrationReadScope];
  }
  if (method === WS_METHODS.coreVersionsAction) {
    return [
      AuthFilesystemWriteScope,
      AuthFilesystemReadScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
    ];
  }
  if (method === WS_METHODS.coreImpactAction) {
    return [AuthOrchestrationOperateScope, AuthOrchestrationReadScope, AuthFilesystemReadScope];
  }
  if (
    method === WS_METHODS.coreCoordinationAction ||
    method === WS_METHODS.coreWorkflowsAction ||
    method === WS_METHODS.coreProfilesAction
  ) {
    return [AuthOrchestrationOperateScope, AuthOrchestrationReadScope];
  }
  if (method === WS_METHODS.projectsAssignSkill) {
    return [AuthFilesystemReadScope, AuthFilesystemWriteScope];
  }
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
