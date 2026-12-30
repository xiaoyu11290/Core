//! Deterministic routing primitives for the JS/Rust migration track.
//!
//! The first boundary is JSON-lines friendly. TypeScript continues to own provider lifecycles,
//! while this crate can own classification, capability filtering, artifact ownership, and retry
//! decisions in a future sidecar without changing the wire contract.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::fmt;

pub const PROTOCOL_VERSION: u16 = 1;

/// Stable C ABI probe used by hosts that load the protocol as a shared library.
#[unsafe(no_mangle)]
pub extern "C" fn core_task_protocol_version() -> u16 {
    PROTOCOL_VERSION
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    Research,
    Design,
    Implementation,
    Test,
    Review,
    General,
}

impl TaskKind {
    pub fn from_role(role: Option<&str>) -> Self {
        match role.map(str::to_ascii_lowercase).as_deref() {
            Some("research") => Self::Research,
            Some("design") => Self::Design,
            Some("implementation") => Self::Implementation,
            Some("test") => Self::Test,
            Some("review") => Self::Review,
            _ => Self::General,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    Parallel,
    Serial,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClassificationReason {
    ExplicitRole,
    Dependency,
    Keyword,
    Default,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Classification {
    pub kind: TaskKind,
    pub execution: ExecutionMode,
    pub reason: ClassificationReason,
}

pub fn classify_task(
    task: &str,
    role: Option<&str>,
    after_task_id: Option<&str>,
) -> Classification {
    if role.is_some_and(|value| !value.eq_ignore_ascii_case("general")) {
        return Classification {
            kind: TaskKind::from_role(role),
            execution: if after_task_id.is_some() {
                ExecutionMode::Serial
            } else {
                ExecutionMode::Parallel
            },
            reason: if after_task_id.is_some() {
                ClassificationReason::Dependency
            } else {
                ClassificationReason::ExplicitRole
            },
        };
    }

    let lower = task.to_lowercase();
    let has_word = |keywords: &[&str]| {
        lower
            .split(|character: char| !character.is_ascii_alphanumeric())
            .any(|word| keywords.iter().any(|keyword| word == *keyword))
    };
    let has_text = |keywords: &[&str]| keywords.iter().any(|keyword| lower.contains(keyword));
    let kind = if has_word(&[
        "test",
        "tests",
        "testing",
        "coverage",
        "ci",
        "lint",
        "typecheck",
    ]) || has_text(&["测试", "验证", "覆盖率"])
    {
        TaskKind::Test
    } else if has_word(&["review", "audit", "inspect", "security"])
        || has_text(&["审查", "审核", "复核", "检查"])
    {
        TaskKind::Review
    } else if has_word(&["research", "investigate", "survey", "find", "compare"])
        || has_text(&["研究", "调研", "调查", "对比"])
    {
        TaskKind::Research
    } else if has_word(&["design", "architecture", "proposal", "schema"])
        || has_text(&["设计", "架构", "方案", "协议"])
    {
        TaskKind::Design
    } else if has_word(&["implement", "implementation", "code", "fix", "build"])
        || has_text(&["实现", "开发", "修复", "编码"])
    {
        TaskKind::Implementation
    } else {
        TaskKind::General
    };

    Classification {
        kind,
        execution: if after_task_id.is_some() {
            ExecutionMode::Serial
        } else {
            ExecutionMode::Parallel
        },
        reason: if after_task_id.is_some() {
            ClassificationReason::Dependency
        } else if kind == TaskKind::General {
            ClassificationReason::Default
        } else {
            ClassificationReason::Keyword
        },
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureClass {
    Transient,
    ProviderUnavailable,
    Conflict,
    Permanent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetryPolicy {
    pub max_attempts: u8,
    pub on: BTreeSet<FailureClass>,
}

/// Coordination metadata added to the version-1 handoff without changing the protocol version.
/// Optional fields keep commands written by older Core versions readable.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorktreePolicy {
    None,
    Shared,
    Isolated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorktreeReason {
    Research,
    Review,
    SharedContext,
    ConflictingCodeChanges,
    ExplicitRequest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FreezeStatus {
    Draft,
    Frozen,
    Superseded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContractFreeze {
    pub version: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<FreezeStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frozen: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frozen_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frozen_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskResponsibility {
    pub scope: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub out_of_scope: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProposalStatus {
    Pending,
    Approved,
    Rejected,
    ChangesRequested,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalApproval {
    pub status: ProposalStatus,
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IntegrationStatus {
    Pending,
    Ready,
    Blocked,
    Integrated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationReadiness {
    pub status: IntegrationStatus,
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checks: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blockers: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewStatus {
    Pending,
    Approved,
    Rejected,
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewGate {
    pub status: ReviewStatus,
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewer: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feedback: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskContract {
    pub version: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contract_version: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contract_frozen: Option<bool>,
    pub deliverables: Vec<String>,
    pub acceptance: Vec<String>,
    #[serde(default)]
    pub artifacts: Vec<String>,
    #[serde(default)]
    pub retry: Option<RetryPolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<TaskKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freeze: Option<ContractFreeze>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_policy: Option<WorktreePolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_reason: Option<WorktreeReason>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal_approval: Option<ProposalApproval>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal: Option<ProposalApproval>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub integration_readiness: Option<IntegrationReadiness>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub integration: Option<IntegrationReadiness>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review_gate: Option<ReviewGate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub responsibility: Option<TaskResponsibility>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProtocolError {
    UnsupportedVersion(u16),
    EmptyField(&'static str),
    TooManyEntries(&'static str),
    UnsafeArtifact(String),
    ArtifactConflict(String),
    RetryLimit,
    ContractNotFrozen,
    ProposalNotApproved,
    ContractVersionMismatch,
    InvalidContractMetadata(&'static str),
    InvalidResponsibility,
    InvalidWorktreePolicy,
    InvalidRuntimePlan(&'static str),
    InvalidRuntimeTransition(&'static str),
    NoEligibleAgent,
    AmbiguousAgentSelection,
    InvalidAgentProfile(&'static str),
}

impl fmt::Display for ProtocolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedVersion(value) => write!(f, "unsupported protocol version {value}"),
            Self::EmptyField(field) => write!(f, "{field} must not be empty"),
            Self::TooManyEntries(field) => write!(f, "too many {field}"),
            Self::UnsafeArtifact(path) => write!(f, "unsafe artifact path: {path}"),
            Self::ArtifactConflict(path) => {
                write!(f, "artifact claimed by multiple workers: {path}")
            }
            Self::RetryLimit => write!(f, "retry max_attempts must be between 1 and 3"),
            Self::ContractNotFrozen => write!(f, "contract must be frozen before dispatch"),
            Self::ProposalNotApproved => write!(f, "required contract proposal is not approved"),
            Self::ContractVersionMismatch => {
                write!(f, "contract freeze version does not match contract version")
            }
            Self::InvalidContractMetadata(field) => {
                write!(f, "invalid contract metadata: {field}")
            }
            Self::InvalidResponsibility => {
                write!(
                    f,
                    "responsibility scope must contain between 1 and 8 entries"
                )
            }
            Self::InvalidWorktreePolicy => {
                write!(f, "research and review tasks cannot use a worktree")
            }
            Self::InvalidRuntimePlan(field) => write!(f, "invalid runtime plan: {field}"),
            Self::InvalidRuntimeTransition(action) => {
                write!(f, "invalid runtime transition: {action}")
            }
            Self::NoEligibleAgent => write!(f, "no eligible agent"),
            Self::AmbiguousAgentSelection => write!(f, "agent selection is ambiguous"),
            Self::InvalidAgentProfile(field) => write!(f, "invalid agent profile: {field}"),
        }
    }
}

impl std::error::Error for ProtocolError {}

pub fn normalize_artifact(path: &str) -> Result<String, ProtocolError> {
    let normalized = path.trim().replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') {
        return Err(ProtocolError::UnsafeArtifact(path.to_owned()));
    }
    if normalized.len() >= 2 && normalized.as_bytes()[1] == b':' {
        return Err(ProtocolError::UnsafeArtifact(path.to_owned()));
    }
    let mut output = Vec::new();
    for segment in normalized.split('/') {
        match segment {
            "" | "." => continue,
            ".." => return Err(ProtocolError::UnsafeArtifact(path.to_owned())),
            value => output.push(value),
        }
    }
    if output.is_empty() {
        return Err(ProtocolError::UnsafeArtifact(path.to_owned()));
    }
    Ok(output.join("/"))
}

pub fn validate_contract(contract: &TaskContract) -> Result<Vec<String>, ProtocolError> {
    if contract.version != PROTOCOL_VERSION {
        return Err(ProtocolError::UnsupportedVersion(contract.version));
    }
    if contract.deliverables.is_empty() {
        return Err(ProtocolError::EmptyField("deliverables"));
    }
    if contract.acceptance.is_empty() {
        return Err(ProtocolError::EmptyField("acceptance"));
    }
    if contract.deliverables.len() > 8 {
        return Err(ProtocolError::TooManyEntries("deliverables"));
    }
    if contract.acceptance.len() > 8 || contract.artifacts.len() > 8 {
        return Err(ProtocolError::TooManyEntries("contract entries"));
    }
    if contract
        .deliverables
        .iter()
        .chain(contract.acceptance.iter())
        .any(|value| value.trim().is_empty())
    {
        return Err(ProtocolError::InvalidContractMetadata(
            "empty deliverable or acceptance",
        ));
    }
    if let Some(version) = contract.contract_version {
        if version == 0 || version > 255 {
            return Err(ProtocolError::InvalidContractMetadata("contract_version"));
        }
    }
    if let Some(freeze) = &contract.freeze {
        if freeze.version == 0 || freeze.version > 255 {
            return Err(ProtocolError::InvalidContractMetadata("freeze.version"));
        }
        if let Some(version) = contract.contract_version {
            if version != freeze.version {
                return Err(ProtocolError::ContractVersionMismatch);
            }
        }
        if matches!(freeze.status, Some(FreezeStatus::Frozen)) && freeze.frozen == Some(false) {
            return Err(ProtocolError::InvalidContractMetadata("freeze.status"));
        }
        if matches!(
            freeze.status,
            Some(FreezeStatus::Draft | FreezeStatus::Superseded)
        ) && freeze.frozen == Some(true)
        {
            return Err(ProtocolError::InvalidContractMetadata("freeze.frozen"));
        }
        if contract.contract_frozen == Some(false)
            && (freeze.frozen == Some(true) || freeze.status == Some(FreezeStatus::Frozen))
        {
            return Err(ProtocolError::InvalidContractMetadata("contract_frozen"));
        }
        if contract.contract_frozen == Some(true)
            && matches!(
                freeze.status,
                Some(FreezeStatus::Draft | FreezeStatus::Superseded)
            )
        {
            return Err(ProtocolError::InvalidContractMetadata("contract_frozen"));
        }
    }
    if let (Some(left), Some(right)) = (&contract.proposal_approval, &contract.proposal) {
        if left != right {
            return Err(ProtocolError::InvalidContractMetadata("proposal aliases"));
        }
    }
    if let (Some(left), Some(right)) = (&contract.integration_readiness, &contract.integration) {
        if left != right {
            return Err(ProtocolError::InvalidContractMetadata(
                "integration aliases",
            ));
        }
    }
    for integration in [
        contract.integration_readiness.as_ref(),
        contract.integration.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        if integration.checks.as_ref().is_some_and(|values| {
            values.len() > 12 || values.iter().any(|value| value.trim().is_empty())
        }) || integration.blockers.as_ref().is_some_and(|values| {
            values.len() > 12 || values.iter().any(|value| value.trim().is_empty())
        }) || integration.evidence.as_ref().is_some_and(|values| {
            values.len() > 8 || values.iter().any(|value| value.trim().is_empty())
        }) {
            return Err(ProtocolError::InvalidContractMetadata("integration gate"));
        }
    }
    for proposal in [
        contract.proposal_approval.as_ref(),
        contract.proposal.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        if proposal
            .note
            .as_ref()
            .is_some_and(|value| value.trim().is_empty())
        {
            return Err(ProtocolError::InvalidContractMetadata("proposal note"));
        }
    }
    if contract.review_gate.as_ref().is_some_and(|gate| {
        gate.feedback
            .as_ref()
            .is_some_and(|value| value.trim().is_empty())
    }) {
        return Err(ProtocolError::InvalidContractMetadata("review feedback"));
    }
    if let Some(responsibility) = &contract.responsibility {
        if responsibility.scope.is_empty() || responsibility.scope.len() > 8 {
            return Err(ProtocolError::InvalidResponsibility);
        }
        if responsibility
            .scope
            .iter()
            .any(|value| value.trim().is_empty())
            || responsibility.out_of_scope.as_ref().is_some_and(|values| {
                values.len() > 8 || values.iter().any(|value| value.trim().is_empty())
            })
        {
            return Err(ProtocolError::InvalidResponsibility);
        }
    }
    if matches!(contract.role, Some(TaskKind::Research | TaskKind::Review))
        && contract
            .worktree_policy
            .is_some_and(|policy| policy != WorktreePolicy::None)
    {
        return Err(ProtocolError::InvalidWorktreePolicy);
    }
    if let Some(policy) = &contract.retry {
        if !(1..=3).contains(&policy.max_attempts) {
            return Err(ProtocolError::RetryLimit);
        }
    }
    contract
        .artifacts
        .iter()
        .map(|path| normalize_artifact(path))
        .collect()
}

/// Validate the additional gates required when a contract crosses the dispatch boundary.
pub fn validate_dispatch_contract(contract: &TaskContract) -> Result<Vec<String>, ProtocolError> {
    let artifacts = validate_contract(contract)?;
    let frozen = contract.contract_frozen == Some(true)
        || contract.freeze.as_ref().is_some_and(|freeze| {
            freeze.frozen == Some(true) || freeze.status == Some(FreezeStatus::Frozen)
        });
    if !frozen {
        return Err(ProtocolError::ContractNotFrozen);
    }
    let proposal = contract
        .proposal_approval
        .as_ref()
        .or(contract.proposal.as_ref());
    if proposal.is_some_and(|value| value.required && value.status != ProposalStatus::Approved) {
        return Err(ProtocolError::ProposalNotApproved);
    }
    Ok(artifacts)
}

/// Resolve the checkout policy before a task is dispatched.
pub fn resolve_worktree_policy(
    kind: TaskKind,
    explicit: Option<WorktreePolicy>,
    conflicting_code_changes: bool,
) -> WorktreePolicy {
    if matches!(kind, TaskKind::Research | TaskKind::Review) {
        return WorktreePolicy::None;
    }
    if conflicting_code_changes || explicit == Some(WorktreePolicy::Isolated) {
        return WorktreePolicy::Isolated;
    }
    explicit.unwrap_or(WorktreePolicy::Shared)
}

pub fn validate_parallel_contracts(contracts: &[TaskContract]) -> Result<(), ProtocolError> {
    let mut owners = HashMap::<String, usize>::new();
    for (index, contract) in contracts.iter().enumerate() {
        for artifact in validate_contract(contract)? {
            let ownership_key = artifact.to_ascii_lowercase();
            if let Some(previous) = owners.insert(ownership_key, index) {
                if previous != index {
                    return Err(ProtocolError::ArtifactConflict(artifact));
                }
            }
        }
    }
    Ok(())
}

pub fn should_retry(policy: Option<&RetryPolicy>, attempt: u8, failure: FailureClass) -> bool {
    let Some(policy) = policy else { return false };
    failure != FailureClass::Permanent
        && attempt >= 1
        && attempt < policy.max_attempts
        && policy.on.contains(&failure)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeTaskStatus {
    Pending,
    Running,
    Review,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimePlanStatus {
    Running,
    Paused,
    Review,
    Completed,
    Failed,
    Cancelled,
    BudgetExceeded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeTaskSpec {
    pub id: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub review: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeTaskState {
    pub id: String,
    pub status: RuntimeTaskStatus,
    pub attempts: u8,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub retry_after: Option<u64>,
    pub cost_units: u64,
    pub result: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePlanConfig {
    pub request_id: String,
    pub request: String,
    pub steps: Vec<RuntimeTaskSpec>,
    pub max_parallel: u8,
    pub timeout_ms: u64,
    pub max_attempts: u8,
    pub retry_backoff_ms: u64,
    pub max_cost_units: Option<u64>,
    pub retry_on: BTreeSet<FailureClass>,
    pub contract_frozen: bool,
    pub proposal_approved: bool,
    pub review_required: bool,
    pub integration_required: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePlan {
    pub request_id: String,
    pub request: String,
    pub steps: Vec<RuntimeTaskSpec>,
    pub tasks: Vec<RuntimeTaskState>,
    pub max_parallel: u8,
    pub timeout_ms: u64,
    pub max_attempts: u8,
    pub retry_backoff_ms: u64,
    pub max_cost_units: Option<u64>,
    pub retry_on: BTreeSet<FailureClass>,
    pub contract_frozen: bool,
    pub proposal_approved: bool,
    pub review_required: bool,
    pub review_approved: bool,
    pub integration_required: bool,
    pub integration_ready: bool,
    pub status: RuntimePlanStatus,
    pub total_cost_units: u64,
    #[serde(default)]
    pub applied_commands: BTreeSet<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RuntimeCommand {
    Start {
        command_id: String,
        task_id: String,
        now: u64,
    },
    Complete {
        command_id: String,
        task_id: String,
        now: u64,
        cost_units: u64,
        result: String,
    },
    Fail {
        command_id: String,
        task_id: String,
        now: u64,
        failure: FailureClass,
        error: String,
    },
    Pause {
        command_id: String,
    },
    Resume {
        command_id: String,
    },
    Cancel {
        command_id: String,
        now: u64,
    },
    ApproveReview {
        command_id: String,
        now: u64,
    },
    MarkIntegrated {
        command_id: String,
        now: u64,
    },
}

impl RuntimeCommand {
    fn id(&self) -> &str {
        match self {
            Self::Start { command_id, .. }
            | Self::Complete { command_id, .. }
            | Self::Fail { command_id, .. }
            | Self::Pause { command_id }
            | Self::Resume { command_id }
            | Self::Cancel { command_id, .. }
            | Self::ApproveReview { command_id, .. }
            | Self::MarkIntegrated { command_id, .. } => command_id,
        }
    }
}

/// Topological dependency waves are shared by the coordinator and the sidecar.
pub fn dependency_waves(steps: &[RuntimeTaskSpec]) -> Result<Vec<Vec<String>>, ProtocolError> {
    let mut remaining: BTreeSet<String> = steps.iter().map(|step| step.id.clone()).collect();
    if remaining.len() != steps.len() {
        return Err(ProtocolError::InvalidRuntimePlan("duplicate task id"));
    }
    let mut completed = BTreeSet::new();
    let mut waves = Vec::new();
    while !remaining.is_empty() {
        let wave = steps
            .iter()
            .filter(|step| {
                remaining.contains(&step.id)
                    && step
                        .depends_on
                        .iter()
                        .all(|dependency| completed.contains(dependency))
            })
            .map(|step| step.id.clone())
            .collect::<Vec<_>>();
        if wave.is_empty() {
            return Err(ProtocolError::InvalidRuntimePlan("dependency cycle"));
        }
        for id in &wave {
            remaining.remove(id);
            completed.insert(id.clone());
        }
        waves.push(wave);
    }
    Ok(waves)
}

impl RuntimePlan {
    pub fn new(config: RuntimePlanConfig) -> Result<Self, ProtocolError> {
        if config.request_id.trim().is_empty() {
            return Err(ProtocolError::InvalidRuntimePlan("request_id"));
        }
        if config.request.trim().is_empty() {
            return Err(ProtocolError::InvalidRuntimePlan("request"));
        }
        if config.steps.is_empty() || config.steps.len() > 12 {
            return Err(ProtocolError::InvalidRuntimePlan("steps"));
        }
        if !(1..=6).contains(&config.max_parallel)
            || config.timeout_ms == 0
            || !(1..=3).contains(&config.max_attempts)
        {
            return Err(ProtocolError::InvalidRuntimePlan("limits"));
        }
        if config.steps.iter().any(|step| {
            step.id.trim().is_empty() || step.depends_on.iter().any(|id| id == &step.id)
        }) {
            return Err(ProtocolError::InvalidRuntimePlan("task id"));
        }
        let ids = config
            .steps
            .iter()
            .map(|step| step.id.as_str())
            .collect::<BTreeSet<_>>();
        if config
            .steps
            .iter()
            .any(|step| step.depends_on.iter().any(|id| !ids.contains(id.as_str())))
        {
            return Err(ProtocolError::InvalidRuntimePlan("unknown dependency"));
        }
        dependency_waves(&config.steps)?;
        let tasks = config
            .steps
            .iter()
            .map(|step| RuntimeTaskState {
                id: step.id.clone(),
                status: RuntimeTaskStatus::Pending,
                attempts: 0,
                started_at: None,
                finished_at: None,
                retry_after: None,
                cost_units: 0,
                result: None,
                error: None,
            })
            .collect();
        Ok(Self {
            request_id: config.request_id,
            request: config.request,
            steps: config.steps,
            tasks,
            max_parallel: config.max_parallel,
            timeout_ms: config.timeout_ms,
            max_attempts: config.max_attempts,
            retry_backoff_ms: config.retry_backoff_ms,
            max_cost_units: config.max_cost_units,
            retry_on: config.retry_on,
            contract_frozen: config.contract_frozen,
            proposal_approved: config.proposal_approved,
            review_required: config.review_required,
            review_approved: false,
            integration_required: config.integration_required,
            integration_ready: false,
            status: RuntimePlanStatus::Running,
            total_cost_units: 0,
            applied_commands: BTreeSet::new(),
        })
    }

    pub fn ready_task_ids(&self, now: u64) -> Vec<String> {
        if self.status != RuntimePlanStatus::Running
            || !self.contract_frozen
            || !self.proposal_approved
        {
            return Vec::new();
        }
        let running = self
            .tasks
            .iter()
            .filter(|task| task.status == RuntimeTaskStatus::Running)
            .count();
        let slots = usize::from(self.max_parallel).saturating_sub(running);
        let budget = self
            .max_cost_units
            .map(|limit| limit.saturating_sub(self.total_cost_units))
            .unwrap_or(u64::MAX);
        self.steps
            .iter()
            .filter(|step| {
                let Some(task) = self.tasks.iter().find(|task| task.id == step.id) else {
                    return false;
                };
                task.status == RuntimeTaskStatus::Pending
                    && task.attempts < self.max_attempts
                    && task
                        .retry_after
                        .is_none_or(|retry_after| retry_after <= now)
                    && step.depends_on.iter().all(|dependency| {
                        self.tasks
                            .iter()
                            .find(|task| task.id == *dependency)
                            .is_some_and(|task| task.status == RuntimeTaskStatus::Completed)
                    })
            })
            .take(slots.min(usize::try_from(budget).unwrap_or(usize::MAX)))
            .map(|step| step.id.clone())
            .collect()
    }

    pub fn timed_out_task_ids(&self, now: u64) -> Vec<String> {
        self.tasks
            .iter()
            .filter(|task| {
                task.status == RuntimeTaskStatus::Running
                    && task
                        .started_at
                        .is_some_and(|started| now.saturating_sub(started) >= self.timeout_ms)
            })
            .map(|task| task.id.clone())
            .collect()
    }

    /// Apply one command. Replaying the same command id is a successful no-op.
    pub fn apply(&mut self, command: RuntimeCommand) -> Result<bool, ProtocolError> {
        let command_id = command.id().to_owned();
        if command_id.trim().is_empty() {
            return Err(ProtocolError::InvalidRuntimePlan("command_id"));
        }
        if self.applied_commands.contains(&command_id) {
            return Ok(false);
        }
        match command {
            RuntimeCommand::Start { task_id, now, .. } => self.start(&task_id, now)?,
            RuntimeCommand::Complete {
                task_id,
                now,
                cost_units,
                result,
                ..
            } => self.complete(&task_id, now, cost_units, result)?,
            RuntimeCommand::Fail {
                task_id,
                now,
                failure,
                error,
                ..
            } => self.fail(&task_id, now, failure, error)?,
            RuntimeCommand::Pause { .. } => {
                if self.status != RuntimePlanStatus::Running {
                    return Err(ProtocolError::InvalidRuntimeTransition("pause"));
                }
                self.status = RuntimePlanStatus::Paused;
            }
            RuntimeCommand::Resume { .. } => {
                if self.status != RuntimePlanStatus::Paused {
                    return Err(ProtocolError::InvalidRuntimeTransition("resume"));
                }
                self.status = RuntimePlanStatus::Running;
            }
            RuntimeCommand::Cancel { now, .. } => {
                if matches!(
                    self.status,
                    RuntimePlanStatus::Completed
                        | RuntimePlanStatus::Failed
                        | RuntimePlanStatus::Cancelled
                        | RuntimePlanStatus::BudgetExceeded
                ) {
                    return Err(ProtocolError::InvalidRuntimeTransition("cancel"));
                }
                for task in &mut self.tasks {
                    if matches!(
                        task.status,
                        RuntimeTaskStatus::Pending | RuntimeTaskStatus::Running
                    ) {
                        task.status = RuntimeTaskStatus::Cancelled;
                        task.finished_at = Some(now);
                    }
                }
                self.status = RuntimePlanStatus::Cancelled;
            }
            RuntimeCommand::ApproveReview { now, .. } => {
                if self.status != RuntimePlanStatus::Review || !self.review_required {
                    return Err(ProtocolError::InvalidRuntimeTransition("approve_review"));
                }
                self.review_approved = true;
                self.status = if self.integration_required {
                    RuntimePlanStatus::Review
                } else {
                    RuntimePlanStatus::Completed
                };
                for task in &mut self.tasks {
                    if task.status == RuntimeTaskStatus::Review {
                        task.status = RuntimeTaskStatus::Completed;
                        task.finished_at = Some(now);
                    }
                }
            }
            RuntimeCommand::MarkIntegrated { now, .. } => {
                if !self.integration_required
                    || self.status != RuntimePlanStatus::Review
                    || (self.review_required && !self.review_approved)
                    || self
                        .tasks
                        .iter()
                        .any(|task| task.status != RuntimeTaskStatus::Completed)
                {
                    return Err(ProtocolError::InvalidRuntimeTransition("mark_integrated"));
                }
                self.integration_ready = true;
                self.status = RuntimePlanStatus::Completed;
                for task in &mut self.tasks {
                    task.finished_at.get_or_insert(now);
                }
            }
        }
        self.applied_commands.insert(command_id);
        Ok(true)
    }

    fn task_mut(&mut self, task_id: &str) -> Result<&mut RuntimeTaskState, ProtocolError> {
        self.tasks
            .iter_mut()
            .find(|task| task.id == task_id)
            .ok_or(ProtocolError::InvalidRuntimeTransition("unknown task"))
    }

    fn start(&mut self, task_id: &str, now: u64) -> Result<(), ProtocolError> {
        if self.status != RuntimePlanStatus::Running
            || !self.contract_frozen
            || !self.proposal_approved
        {
            return Err(ProtocolError::InvalidRuntimeTransition("start"));
        }
        if !self.ready_task_ids(now).iter().any(|id| id == task_id) {
            return Err(ProtocolError::InvalidRuntimeTransition("start"));
        }
        let task = self.task_mut(task_id)?;
        task.status = RuntimeTaskStatus::Running;
        task.attempts += 1;
        task.started_at = Some(now);
        task.finished_at = None;
        task.retry_after = None;
        task.error = None;
        Ok(())
    }

    fn complete(
        &mut self,
        task_id: &str,
        now: u64,
        cost_units: u64,
        result: String,
    ) -> Result<(), ProtocolError> {
        if result.trim().is_empty() {
            return Err(ProtocolError::InvalidRuntimeTransition("complete"));
        }
        let task = self.task_mut(task_id)?;
        if task.status != RuntimeTaskStatus::Running {
            return Err(ProtocolError::InvalidRuntimeTransition("complete"));
        }
        task.status = RuntimeTaskStatus::Completed;
        task.finished_at = Some(now);
        task.cost_units = task.cost_units.saturating_add(cost_units);
        task.result = Some(result);
        self.total_cost_units = self.total_cost_units.saturating_add(cost_units);
        if self
            .max_cost_units
            .is_some_and(|limit| self.total_cost_units > limit)
        {
            self.status = RuntimePlanStatus::BudgetExceeded;
            return Ok(());
        }
        self.recompute_after_task_change();
        Ok(())
    }

    fn fail(
        &mut self,
        task_id: &str,
        now: u64,
        failure: FailureClass,
        error: String,
    ) -> Result<(), ProtocolError> {
        let max_attempts = self.max_attempts;
        let retry_backoff_ms = self.retry_backoff_ms;
        let retry_enabled = failure != FailureClass::Permanent && self.retry_on.contains(&failure);
        let task = self.task_mut(task_id)?;
        if task.status != RuntimeTaskStatus::Running {
            return Err(ProtocolError::InvalidRuntimeTransition("fail"));
        }
        task.finished_at = Some(now);
        task.error = Some(error);
        if retry_enabled && task.attempts < max_attempts {
            task.status = RuntimeTaskStatus::Pending;
            task.retry_after = Some(now.saturating_add(retry_backoff_ms));
            self.status = RuntimePlanStatus::Running;
        } else {
            task.status = RuntimeTaskStatus::Failed;
            self.status = RuntimePlanStatus::Failed;
        }
        Ok(())
    }

    fn recompute_after_task_change(&mut self) {
        if self
            .tasks
            .iter()
            .any(|task| task.status == RuntimeTaskStatus::Failed)
        {
            self.status = RuntimePlanStatus::Failed;
        } else if self
            .tasks
            .iter()
            .all(|task| task.status == RuntimeTaskStatus::Completed)
        {
            if self.review_required {
                self.status = RuntimePlanStatus::Review;
                for (task, step) in self.tasks.iter_mut().zip(&self.steps) {
                    if step.review {
                        task.status = RuntimeTaskStatus::Review;
                    }
                }
            } else if self.integration_required {
                self.status = RuntimePlanStatus::Review;
            } else {
                self.status = RuntimePlanStatus::Completed;
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentProfile {
    pub id: String,
    pub model: String,
    pub capabilities: BTreeSet<TaskKind>,
    pub tools: BTreeSet<String>,
    /// Success rate in thousandths, keeping ranking deterministic without floating point.
    pub success_rate_milli: u16,
    pub average_latency_ms: u64,
    pub cost_micros: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentRequirements {
    pub kind: TaskKind,
    pub required_tools: BTreeSet<String>,
    pub max_cost_micros: Option<u64>,
}

fn agent_score(agent: &AgentProfile) -> i64 {
    i64::from(agent.success_rate_milli) * 10
        - (agent.cost_micros / 100) as i64
        - (agent.average_latency_ms / 100) as i64
}

fn validate_agent_profile(agent: &AgentProfile) -> Result<(), ProtocolError> {
    if agent.id.trim().is_empty() {
        return Err(ProtocolError::InvalidAgentProfile("id"));
    }
    if agent.model.trim().is_empty() {
        return Err(ProtocolError::InvalidAgentProfile("model"));
    }
    if agent.success_rate_milli > 1_000 {
        return Err(ProtocolError::InvalidAgentProfile("success_rate_milli"));
    }
    Ok(())
}

pub fn select_agent<'a>(
    agents: &'a [AgentProfile],
    requirements: &AgentRequirements,
) -> Result<&'a AgentProfile, ProtocolError> {
    for agent in agents {
        validate_agent_profile(agent)?;
    }
    let mut eligible = agents.iter().filter(|agent| {
        agent.capabilities.contains(&requirements.kind)
            && requirements.required_tools.is_subset(&agent.tools)
            && requirements
                .max_cost_micros
                .is_none_or(|limit| agent.cost_micros <= limit)
    });
    let first = eligible.next().ok_or(ProtocolError::NoEligibleAgent)?;
    let mut best = first;
    let mut best_score = agent_score(best);
    let mut tied = false;
    for agent in eligible {
        let score = agent_score(agent);
        if score > best_score {
            best = agent;
            best_score = score;
            tied = false;
        } else if score == best_score {
            tied = true;
        }
    }
    if tied {
        return Err(ProtocolError::AmbiguousAgentSelection);
    }
    Ok(best)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcEnvelope<T> {
    pub version: u16,
    pub request_id: String,
    pub kind: String,
    pub payload: T,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteDecision {
    pub version: u16,
    pub classification: Classification,
    pub agent_id: String,
    pub model: String,
    pub artifacts: Vec<String>,
    pub context_revision: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contract(artifacts: &[&str]) -> TaskContract {
        TaskContract {
            version: PROTOCOL_VERSION,
            contract_version: None,
            contract_frozen: None,
            deliverables: vec!["patch".into()],
            acceptance: vec!["tests pass".into()],
            artifacts: artifacts.iter().map(|value| (*value).into()).collect(),
            retry: Some(RetryPolicy {
                max_attempts: 2,
                on: [FailureClass::Transient].into_iter().collect(),
            }),
            role: None,
            freeze: None,
            worktree_policy: None,
            worktree_reason: None,
            proposal_approval: None,
            proposal: None,
            integration_readiness: None,
            integration: None,
            review_gate: None,
            responsibility: None,
        }
    }

    #[test]
    fn classifies_dependency_as_serial() {
        let value = classify_task("implement the fix", Some("implementation"), Some("node-1"));
        assert_eq!(value.kind, TaskKind::Implementation);
        assert_eq!(value.execution, ExecutionMode::Serial);
        assert_eq!(value.reason, ClassificationReason::Dependency);
    }

    #[test]
    fn keeps_keyword_boundaries_and_chinese_routing_consistent() {
        assert_eq!(classify_task("preview", None, None).kind, TaskKind::General);
        assert_eq!(
            classify_task("请做一次安全审查", None, None).kind,
            TaskKind::Review
        );
        assert_eq!(
            classify_task("test coverage", None, None).kind,
            TaskKind::Test
        );
    }

    #[test]
    fn validates_relative_artifacts_and_conflicts() {
        assert_eq!(normalize_artifact("src\\lib.rs").unwrap(), "src/lib.rs");
        assert!(normalize_artifact("../outside").is_err());
        assert!(normalize_artifact("C:/outside").is_err());
        assert!(normalize_artifact("C:outside").is_err());
        assert!(
            validate_parallel_contracts(&[contract(&["a.txt"]), contract(&["a.txt"])]).is_err()
        );
        assert!(
            validate_parallel_contracts(&[
                contract(&["src/Index.ts"]),
                contract(&["src/index.ts"]),
            ])
            .is_err()
        );
    }

    #[test]
    fn accepts_contracts_without_optional_retry_policy() {
        let decoded: TaskContract = serde_json::from_str(
            r#"{"version":1,"deliverables":["patch"],"acceptance":["tests pass"]}"#,
        )
        .unwrap();
        assert!(decoded.retry.is_none());
        assert!(decoded.artifacts.is_empty());
    }

    #[test]
    fn uses_the_typescript_camel_case_retry_wire_name() {
        let decoded: TaskContract = serde_json::from_str(
            r#"{"version":1,"deliverables":["patch"],"acceptance":["tests pass"],"retry":{"maxAttempts":2,"on":["transient"]}}"#,
        )
        .unwrap();
        assert_eq!(decoded.retry.as_ref().unwrap().max_attempts, 2);

        let encoded = serde_json::to_value(decoded).unwrap();
        assert_eq!(encoded["retry"]["maxAttempts"], 2);
        assert!(encoded["retry"].get("max_attempts").is_none());
    }

    #[test]
    fn bounds_retry_to_contract_and_failure_class() {
        let value = contract(&[]);
        assert!(should_retry(
            value.retry.as_ref(),
            1,
            FailureClass::Transient
        ));
        assert!(!should_retry(
            value.retry.as_ref(),
            2,
            FailureClass::Transient
        ));
        assert!(!should_retry(
            value.retry.as_ref(),
            1,
            FailureClass::Permanent
        ));
    }

    #[test]
    fn selects_only_capable_permitted_agent() {
        let mut capabilities = BTreeSet::new();
        capabilities.insert(TaskKind::Implementation);
        let mut tools = BTreeSet::new();
        tools.insert("shell".into());
        let agents = vec![
            AgentProfile {
                id: "slow".into(),
                model: "model-a".into(),
                capabilities: capabilities.clone(),
                tools: tools.clone(),
                success_rate_milli: 900,
                average_latency_ms: 3_000,
                cost_micros: 100,
            },
            AgentProfile {
                id: "fast".into(),
                model: "model-b".into(),
                capabilities,
                tools,
                success_rate_milli: 950,
                average_latency_ms: 500,
                cost_micros: 100,
            },
        ];
        let selected = select_agent(
            &agents,
            &AgentRequirements {
                kind: TaskKind::Implementation,
                required_tools: ["shell".into()].into_iter().collect(),
                max_cost_micros: Some(200),
            },
        )
        .unwrap();
        assert_eq!(selected.id, "fast");
    }

    #[test]
    fn keeps_ipc_envelope_versioned_and_json_round_trippable() {
        let envelope = IpcEnvelope {
            version: PROTOCOL_VERSION,
            request_id: "req-1".into(),
            kind: "route_task".into(),
            payload: RouteDecision {
                version: PROTOCOL_VERSION,
                classification: classify_task("research", None, None),
                agent_id: "agent-1".into(),
                model: "model-a".into(),
                artifacts: vec!["notes.md".into()],
                context_revision: "rev-1".into(),
            },
        };
        let json = serde_json::to_string(&envelope).unwrap();
        let decoded: IpcEnvelope<RouteDecision> = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, envelope);
        let value = serde_json::to_value(envelope).unwrap();
        assert_eq!(value["requestId"], "req-1");
        assert_eq!(value["payload"]["contextRevision"], "rev-1");
    }

    #[test]
    fn shares_the_camel_case_contract_fixture_with_typescript() {
        let fixture = include_str!("../fixtures/core-task-contract.json");
        let contract: TaskContract = serde_json::from_str(fixture).unwrap();
        assert_eq!(validate_dispatch_contract(&contract).unwrap().len(), 1);
        let encoded = serde_json::to_value(contract).unwrap();
        assert_eq!(encoded["contractVersion"], 1);
        assert_eq!(encoded["worktreePolicy"], "isolated");
        assert!(encoded.get("contract_version").is_none());
        assert!(encoded.get("proposal_approval").is_none());
    }

    #[test]
    fn validates_freeze_proposal_and_worktree_rules() {
        let mut value = contract(&[]);
        assert_eq!(
            validate_dispatch_contract(&value),
            Err(ProtocolError::ContractNotFrozen)
        );
        value.contract_version = Some(1);
        value.contract_frozen = Some(true);
        value.freeze = Some(ContractFreeze {
            version: 2,
            status: Some(FreezeStatus::Frozen),
            frozen: Some(true),
            frozen_at: None,
            frozen_by: None,
        });
        assert_eq!(
            validate_contract(&value),
            Err(ProtocolError::ContractVersionMismatch)
        );
        value.contract_version = Some(2);
        value.contract_frozen = Some(false);
        assert_eq!(
            validate_contract(&value),
            Err(ProtocolError::InvalidContractMetadata("contract_frozen"))
        );
        value.freeze = None;
        value.contract_frozen = Some(true);
        value.proposal_approval = Some(ProposalApproval {
            status: ProposalStatus::Pending,
            required: true,
            proposal_id: None,
            approved_by: None,
            approved_at: None,
            note: None,
        });
        assert_eq!(
            validate_dispatch_contract(&value),
            Err(ProtocolError::ProposalNotApproved)
        );
        assert_eq!(
            resolve_worktree_policy(TaskKind::Research, Some(WorktreePolicy::Isolated), false),
            WorktreePolicy::None
        );
        assert_eq!(
            resolve_worktree_policy(TaskKind::Implementation, None, true),
            WorktreePolicy::Isolated
        );
    }

    fn runtime_plan() -> RuntimePlan {
        RuntimePlan::new(RuntimePlanConfig {
            request_id: "request-1".into(),
            request: "ship the fix".into(),
            steps: vec![
                RuntimeTaskSpec {
                    id: "research".into(),
                    depends_on: vec![],
                    review: false,
                },
                RuntimeTaskSpec {
                    id: "implement".into(),
                    depends_on: vec!["research".into()],
                    review: true,
                },
            ],
            max_parallel: 1,
            timeout_ms: 100,
            max_attempts: 2,
            retry_backoff_ms: 10,
            max_cost_units: Some(10),
            retry_on: [FailureClass::Transient].into_iter().collect(),
            contract_frozen: true,
            proposal_approved: true,
            review_required: true,
            integration_required: true,
        })
        .unwrap()
    }

    #[test]
    fn reduces_runtime_plan_with_waves_retry_gates_and_idempotency() {
        let mut plan = runtime_plan();
        assert_eq!(
            dependency_waves(&plan.steps).unwrap(),
            vec![vec!["research".to_string()], vec!["implement".to_string()]]
        );
        assert_eq!(plan.ready_task_ids(0), vec!["research"]);
        let start = RuntimeCommand::Start {
            command_id: "start-research".into(),
            task_id: "research".into(),
            now: 0,
        };
        assert!(plan.apply(start.clone()).unwrap());
        assert!(!plan.apply(start).unwrap());
        assert_eq!(plan.ready_task_ids(0), Vec::<String>::new());
        plan.apply(RuntimeCommand::Fail {
            command_id: "fail-research".into(),
            task_id: "research".into(),
            now: 5,
            failure: FailureClass::Transient,
            error: "provider unavailable".into(),
        })
        .unwrap();
        assert_eq!(plan.ready_task_ids(14), Vec::<String>::new());
        assert_eq!(plan.ready_task_ids(15), vec!["research"]);
        plan.apply(RuntimeCommand::Start {
            command_id: "retry-research".into(),
            task_id: "research".into(),
            now: 15,
        })
        .unwrap();
        plan.apply(RuntimeCommand::Complete {
            command_id: "complete-research".into(),
            task_id: "research".into(),
            now: 20,
            cost_units: 2,
            result: "evidence".into(),
        })
        .unwrap();
        assert_eq!(plan.ready_task_ids(20), vec!["implement"]);
        plan.apply(RuntimeCommand::Start {
            command_id: "start-implement".into(),
            task_id: "implement".into(),
            now: 21,
        })
        .unwrap();
        plan.apply(RuntimeCommand::Complete {
            command_id: "complete-implement".into(),
            task_id: "implement".into(),
            now: 30,
            cost_units: 2,
            result: "patch".into(),
        })
        .unwrap();
        assert_eq!(plan.status, RuntimePlanStatus::Review);
        plan.apply(RuntimeCommand::ApproveReview {
            command_id: "approve-review".into(),
            now: 31,
        })
        .unwrap();
        plan.apply(RuntimeCommand::MarkIntegrated {
            command_id: "mark-integrated".into(),
            now: 32,
        })
        .unwrap();
        assert_eq!(plan.status, RuntimePlanStatus::Completed);
        assert!(plan.integration_ready);
    }

    #[test]
    fn pauses_resumes_and_cancels_without_restarting_finished_work() {
        let mut plan = runtime_plan();
        plan.apply(RuntimeCommand::Pause {
            command_id: "pause".into(),
        })
        .unwrap();
        assert_eq!(plan.ready_task_ids(0), Vec::<String>::new());
        plan.apply(RuntimeCommand::Resume {
            command_id: "resume".into(),
        })
        .unwrap();
        assert_eq!(plan.ready_task_ids(0), vec!["research"]);
        plan.apply(RuntimeCommand::Cancel {
            command_id: "cancel".into(),
            now: 1,
        })
        .unwrap();
        assert_eq!(plan.status, RuntimePlanStatus::Cancelled);
        assert!(
            plan.tasks
                .iter()
                .all(|task| task.status == RuntimeTaskStatus::Cancelled)
        );
    }

    #[test]
    fn exposes_the_stable_c_abi_version() {
        assert_eq!(core_task_protocol_version(), PROTOCOL_VERSION);
    }

    #[test]
    fn decodes_the_shared_runtime_snapshot_fixture() {
        let fixture = include_str!("../fixtures/runtime-plan.json");
        let plan: RuntimePlan = serde_json::from_str(fixture).unwrap();
        assert_eq!(plan.ready_task_ids(0), vec!["research"]);
        assert_eq!(plan.status, RuntimePlanStatus::Running);
    }
}
