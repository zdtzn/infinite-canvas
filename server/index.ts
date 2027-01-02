import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statfsSync, statSync, unlinkSync } from "node:fs";
import { isIP } from "node:net";
import { createEmailRegistration, normalizeRegistrationEmail, smtpConfigured } from "./lib/email-registration";
import { createPasswordReset, PasswordResetError, type PasswordResetInput } from "./lib/password-reset";
import { extname, join, normalize, resolve, sep } from "node:path";
import { IMAGE_SUBMISSION_UNCONFIRMED, isImageSubmissionUnconfirmed } from "../shared/image-submission";

import { createIdentityToken, createSessionToken, expiredIdentityCookie, expiredSessionCookie, hashAccessCode, identityCookie, personalPasswordIssue, readCookie, readSessionToken, sessionCookie, verifyAccessCode, type SessionPayload } from "./lib/auth";
import { AssetLibraryInputError, normalizeAssetLibrary, normalizeAssetLibraryItem, publicAssetLibraryPayload } from "./lib/asset-library";
import { readAssetFolders, saveAssetFolders, assertAssetFolder, moveLibraryAsset } from "./lib/asset-folders";
import { assetReferenceId, collectReferencedAssetIds, garbageCollectableAssets } from "./lib/asset-references";
import { buildStorageOverview, indexStorageReferences, planStorageCleanup, type StorageReferenceRoot } from "./lib/storage-overview";
import { AsyncSemaphore } from "./lib/async-semaphore";
import { assertLocalEditInputs, finalizeLocalEdit } from "./lib/local-image-edit";
import { PerformanceMetrics, PerformanceRateLimiter, PerformanceInputError, PERFORMANCE_BODY_BYTES, parsePerformanceSamples, type ImagePerformanceOutcome } from "./lib/performance-metrics";
import { createSharedTasks } from "./lib/shared-task";
import { createPromptCacheMaintenance } from "./lib/prompt-cache-maintenance";
import { canAccessUserAvatar } from "./lib/avatar-access";
import {
    buildChatSystemPrompt,
    formatChatPresetUserMessage,
    resolveChatPreset,
    type ChatPreset,
} from "./lib/chat-presets";
import { canvasContextImageKeys, formatChatCanvasContext, normalizeChatCanvasContext, type ChatCanvasContext } from "./lib/chat-canvas-context";
import {
    buildGeminiChatBody,
    buildOpenAiChatCompletionBody,
    buildOpenAiResponsesChatBody,
    chatPayloadError,
    chatPayloadText,
    consumeChatStream,
    type ChatProtocol,
    type ChatProtocolMessage,
    type ChatStreamState,
} from "./lib/chat-protocol";
import { decryptSecret, encryptSecret, normalizeEncryptionSecret } from "./lib/crypto-store";
import { generationHistoryJobIdsForDeletion, GenerationHistoryInputError, normalizeGenerationHistory, normalizeGenerationHistoryDeletion, normalizeGenerationHistoryItem } from "./lib/generation-history";
import { parseSingleByteRange } from "./lib/http-range";
import { ImageJobReferenceInputError, imageJobReferenceTotalBytes, parseClientImageJobReference } from "./lib/image-job-reference";
import { resolveImageModelCapabilityProfile, validateImageRequest } from "../shared/image-model-capabilities";
import { decodeImageDataUrl, detectImageMimeFromBytes, isAllowedImageMimeType, readImageDimensions, resolveImageMimeType } from "./lib/image-mime";
import { buildOpenAiImageRequestOptions, imageResponseItemValue, imageResponseItems, resolveOpenAiImageSize, usesJsonReferenceGeneration } from "./lib/image-request";
import { imageEditReferenceField, geminiImageGenerationConfig } from "./lib/image-provider-protocol";
import { createDeferredImageResult, hasDeferredImageResults, isRecoverableImageResultError, recoverDeferredImageResults } from "./lib/image-result-recovery";
import { createResultImageRelayConfig, isRelayEligibleResultUrl, resultImageDownloadUrl } from "./lib/result-image-relay";
import { KeyedSerialExecutor } from "./lib/keyed-serial-executor";
import { buildDragonChatImageRequest, dragonChatImageUrls, dragonImageBaseUrl, dragonPromptWithSize, isDragonChatImageModel, isDragonGptImageModel } from "./lib/dragon-image";
import { JobQueue, type QueueJob } from "./lib/job-queue";
import { isAllowedMediaMimeType, resolveMediaMimeType } from "./lib/media-mime";
import { loadPlatformImageDefault, normalizePlatformImageDefaultTarget, platformImageDefaultAvailable, savePlatformImageDefault } from "./lib/model-defaults";
import { createMediaTaskStore, type MediaTaskKind } from "./lib/media-task-store";
import {
    listPlatformChannels,
    normalizeChannelModels,
    platformChannelKey,
    platformChannelModels,
    platformChannelPublicRecord,
    platformPromptOptimizationTarget,
    resolvePlatformChannel,
    setPlatformPromptOptimizationTarget,
} from "./lib/platform-channels";
import {
    PromptOptimizationInputError,
    buildGeminiPromptOptimizationBody,
    buildImagePromptOptimizationMessages,
    buildOpenAiPromptOptimizationBody,
    buildOpenAiResponsesPromptOptimizationBody,
    cleanOptimizedPrompt,
    extractPromptOptimizationText,
    normalizePromptOptimizationInput,
    resolvePromptOptimizationTarget,
} from "./lib/prompt-optimizer";
import { isValidProjectPayload } from "./lib/project-payload";
import { canvasBranchTitle, canvasProjectTitleError } from "../shared/canvas-project-title";
import { buildSadaiImageRequestOptions, isSadaiImage25Channel, isSadaiImage26Channel, isSadaiImage2Channel, isSadaiUrlResultChannel, sadaiImageBaseUrl, sadaiUrl26Enabled } from "./lib/sadai-image";
import { hasSadaiAsyncTask, SadaiTaskHttpError, submitSadaiAsyncTask, waitForSadaiAsyncTask } from "./lib/sadai-async";
import { createSqliteBackupManager } from "./lib/sqlite-backup";
import { UuAsyncCapabilityRegistry, UuImageChannelScheduler, buildUuAsyncImageSubmission, buildUuAsyncTaskPath, hasUuAsyncTask, isUuAsyncGptImage2Channel, readUuAsyncTask, resolveUuAsyncImageSize } from "./lib/uu-image-async";
import { isUuAsyncTasksDisabledError, isUuAsyncUrlChannel, supportsUuAsyncRequest, uuAsyncCapabilityKey, uuTaskPollDelay } from "./lib/uu-image-async";
import { readUpstreamErrorMessage, readUpstreamNonJsonError } from "./lib/upstream-error";
import { assetCacheControl, assetStorageFilename, legacyAssetStorageFilename, nextAssetVersion } from "./lib/storage-path";
import { CONTENT_SECURITY_POLICY } from "./lib/security-policy";
import { staticCacheControl } from "./lib/static-cache-policy";
import { assertAllowedUpstreamUrl, assertResolvedPublicUpstreamUrl, buildUpstreamUrl, isLoopbackSetupRequest, isSameApplicationOrigin, normalizePublicBaseUrl, resolveAllowedRedirect, type ProviderProtocol } from "./lib/url-policy";
import { proxyPathModel, proxyRequestKind } from "./lib/ai-proxy-policy";
import { DEFAULT_PROMPT_CACHE_MAX_ENTRIES, DEFAULT_PROMPT_THUMBNAIL_PROXY_CONCURRENCY, promptProxyLane } from "./lib/prompt-cache-policy";
import { createPromptThumbnail, promptThumbnailOptions } from "./lib/prompt-thumbnail";
import { isReservedPromptSourceId, loadAvailablePromptSources, loadBuiltInPromptSources, loadManagedPromptSources, MAX_MANAGED_PROMPT_SOURCES, normalizeManagedPromptSource, saveBuiltInPromptSourceEnabled, saveManagedPromptSources, type ManagedPromptSource } from "./lib/prompt-sources";
import { normalizeStoredPromptIndexTaxonomy, promptIndexStatuses, queryPromptCovers, queryPromptIndex } from "./lib/prompt-index";
import { PROMPT_TAXONOMY_REVISION } from "./lib/prompt-taxonomy";
import { runBuiltInPromptSource, runPromptSourceScript, type ServerPromptSourceItem } from "./lib/prompt-source-runtime";
import { createPromptIndexRefresher } from "./lib/prompt-source-refresh";
import { DOU_EMPEROR_REALM_ID } from "../shared/imperial-settings";
import { BUILT_IN_PROMPT_SOURCES } from "../shared/prompt-source-presets";
import { defaultUserChatPresetId, normalizeUserCanvasImageToolbar, normalizeUserChatPersona, normalizeUserChatPresetId, normalizeUserGenerationPreferences, normalizeUserSystemPrompt, readStoredUserCanvasImageToolbar, readStoredUserChatPersona, readStoredUserChatPresetId, readStoredUserGenerationPreferences, readStoredUserSystemPrompt, USER_CANVAS_IMAGE_TOOLBAR_KEY, USER_CHAT_PERSONA_KEY, USER_CHAT_PRESET_KEY, USER_GENERATION_PREFERENCES_KEY, USER_SYSTEM_PROMPT_KEY } from "./lib/user-preferences";
import { openAppDatabase, persistReference } from "./db/database";
import { createChatService, ChatError, type ChatAttachment, type ChatMessage } from "./modules/chat/service";
import { AnnouncementError, createAnnouncementService, type AnnouncementInput } from "./modules/announcements/service";
import { createColorAlchemyService, ColorAlchemyError } from "./modules/color-alchemy/service";
import { auditSummary } from "./modules/cultivation/audit-summary";
import { createCultivationService, CultivationError, type CultivationCapabilityUpdate, type CultivationImageBalanceUpdate, type CultivationRealmUpdate, type CultivationStageUpdate, type CultivationUserUpdate } from "./modules/cultivation/service";
import { createDouQiLifeService, DouQiLifeError } from "./modules/dou-qi-life/service";
import { buildDouQiLifeTurnPrompt, DOU_QI_LIFE_SYSTEM_PROMPT } from "./modules/dou-qi-life/prompt";
import { streamDouQiLifeTurn } from "./modules/dou-qi-life/stream";
import { newDispatch, recordForm, recordParts, recordReferences } from "./lib/image-dispatch";
import { generationOutcome } from "./modules/cultivation/generation-diagnosis";
import type { ImageAttempt, ImageClientReport } from "../shared/image-diagnostics";
import type { ChannelModelRecord, ChannelRecord, GenerationHistoryKind, ImageJobImage, ImageJobInput, ImageJobOutput, StoredAsset, StoredImageJob, StoredImageReference, UserRecord } from "./types";

const PORT = positiveInt(process.env.PORT, 3000);
const DATA_DIR = resolve(process.env.DATA_DIR || "/data");
const WEB_RELEASE_ROOT = process.env.WEB_RELEASE_ROOT;
const WEB_ROOT = WEB_RELEASE_ROOT ? resolve(WEB_RELEASE_ROOT, "current/site") : resolve(process.env.WEB_ROOT || "/app/web");
const JOB_FILE_ROOT = join(DATA_DIR, "job-files");
const ASSET_ROOT = join(DATA_DIR, "assets");
const PROMPT_CACHE_ROOT = join(DATA_DIR, "prompt-cache");
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_ANNOUNCEMENT_JSON_BYTES = 64 * 1024;
const MAX_IMAGE_JOB_JSON_BYTES = 32 * 1024 * 1024;
const MAX_REQUEST_BYTES = 36 * 1024 * 1024;
const MAX_IMAGE_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_REFERENCE_TOTAL_BYTES = Math.max(MAX_IMAGE_ASSET_BYTES, Math.min(256 * 1024 * 1024, positiveInt(process.env.MAX_IMAGE_REFERENCE_TOTAL_BYTES, 64 * 1024 * 1024)));
const MAX_VIDEO_ASSET_BYTES = 32 * 1024 * 1024;
const MAX_AUDIO_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_ASSET_BYTES = MAX_VIDEO_ASSET_BYTES;
const MAX_ASSET_UPLOAD_BYTES = MAX_ASSET_BYTES + 512 * 1024;
const AVATAR_ASSET_KEY = "image:avatar";
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const MAX_AVATAR_UPLOAD_BYTES = MAX_AVATAR_BYTES + 256 * 1024;
const MAX_USER_ASSET_BYTES = Math.max(MAX_ASSET_BYTES, positiveInt(process.env.MAX_USER_ASSET_BYTES, 2 * 1024 * 1024 * 1024));
const MAX_UPSTREAM_JSON_BYTES = 2 * 1024 * 1024;
const MAX_UPSTREAM_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_USER_JOB_FILE_BYTES = Math.max(MAX_UPSTREAM_IMAGE_BYTES, positiveInt(process.env.MAX_USER_JOB_FILE_BYTES, 2 * 1024 * 1024 * 1024));
const MAX_UPSTREAM_INLINE_IMAGE_JSON_BYTES = Math.max(MAX_UPSTREAM_JSON_BYTES, Math.min(48 * 1024 * 1024, positiveInt(process.env.MAX_UPSTREAM_INLINE_IMAGE_JSON_BYTES, 48 * 1024 * 1024)));
const MAX_PROMPT_PROXY_BYTES = 20 * 1024 * 1024;
const MAX_PROXY_BODY_BYTES = 33 * 1024 * 1024;
const MAX_PROMPT_CHARS = Math.max(1_000, positiveInt(process.env.MAX_PROMPT_CHARS, 20_000));
// Stored documents are replaced on every save. Cache only the size of each immutable version.
const projectSizes = new WeakMap<Record<string, unknown>, number>();
const MAX_PROJECTS_PER_USER = Math.max(10, positiveInt(process.env.MAX_PROJECTS_PER_USER, 100));
const MAX_PROJECT_BYTES_PER_USER = Math.max(8 * 1024 * 1024, positiveInt(process.env.MAX_PROJECT_BYTES_PER_USER, 128 * 1024 * 1024));
const MIN_FREE_DISK_BYTES = Math.max(64 * 1024 * 1024, positiveInt(process.env.MIN_FREE_DISK_BYTES, 512 * 1024 * 1024));
const MAX_PROMPT_CACHE_ENTRIES = Math.max(50, positiveInt(process.env.MAX_PROMPT_CACHE_ENTRIES, DEFAULT_PROMPT_CACHE_MAX_ENTRIES));
const MAX_PROMPT_CACHE_BYTES = Math.max(MAX_PROMPT_PROXY_BYTES, positiveInt(process.env.MAX_PROMPT_CACHE_BYTES, 256 * 1024 * 1024));
const JOB_RETENTION_MS = Math.max(60 * 60_000, positiveInt(process.env.JOB_RETENTION_MS, 30 * 24 * 60 * 60_000));
const MAX_TERMINAL_JOBS_PER_USER = Math.max(20, positiveInt(process.env.MAX_TERMINAL_JOBS_PER_USER, 200));
const MEDIA_TASK_RETENTION_MS = Math.max(24 * 60 * 60_000, positiveInt(process.env.MEDIA_TASK_RETENTION_MS, 30 * 24 * 60 * 60_000));
const MEDIA_TASK_ACTIVE_TTL_MS = Math.max(10 * 60_000, positiveInt(process.env.MEDIA_TASK_ACTIVE_TTL_MS, 2 * 60 * 60_000));
const GEMINI_IMAGE_CONCURRENCY = Math.max(1, Math.min(4, positiveInt(process.env.GEMINI_IMAGE_CONCURRENCY, 2)));
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const JOB_CONCURRENCY = Math.max(1, Math.min(4, positiveInt(process.env.JOB_CONCURRENCY, 2)));
const REQUEST_TIMEOUT_MS = Math.max(30_000, positiveInt(process.env.UPSTREAM_TIMEOUT_MS, 10 * 60_000));
const UU_ASYNC_REQUEST_TIMEOUT_MS = Math.min(30_000, REQUEST_TIMEOUT_MS);
const UU_ASYNC_POLL_INTERVAL_MS = 2_500;
const UU_ASYNC_MAX_WAIT_MS = Math.max(UU_ASYNC_POLL_INTERVAL_MS, positiveInt(process.env.UU_ASYNC_MAX_WAIT_MS, 15 * 60_000));
const RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS = Math.max(
    3_000,
    Math.min(30_000, positiveInt(process.env.RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS, positiveInt(process.env.UU_RESULT_DOWNLOAD_TIMEOUT_MS, 8_000))),
);
const RESULT_IMAGE_RELAY_CONFIG = createResultImageRelayConfig(
    process.env.RESULT_IMAGE_RELAY_URL,
    process.env.RESULT_IMAGE_RELAY_SECRET,
    process.env.RESULT_IMAGE_RELAY_TTL_SECONDS,
);
const RESULT_IMAGE_RELAY_DOWNLOAD_TIMEOUT_MS = Math.max(10_000, Math.min(60_000, positiveInt(process.env.RESULT_IMAGE_RELAY_DOWNLOAD_TIMEOUT_MS, 30_000)));
const RESULT_IMAGE_RELAY_SERVER_DOWNLOAD = process.env.RESULT_IMAGE_RELAY_SERVER_DOWNLOAD !== "0";
const RESULT_IMAGE_RECOVERY_DELAYS_MS = [0, 15_000, 60_000, 5 * 60_000];
const PROMPT_PROXY_CONCURRENCY = Math.max(1, Math.min(8, positiveInt(process.env.PROMPT_PROXY_CONCURRENCY, 3)));
const PROMPT_THUMBNAIL_PROXY_CONCURRENCY = Math.max(
    1,
    Math.min(16, positiveInt(process.env.PROMPT_THUMBNAIL_PROXY_CONCURRENCY, DEFAULT_PROMPT_THUMBNAIL_PROXY_CONCURRENCY)),
);
const PROMPT_PROXY_TIMEOUT_MS = Math.max(3_000, Math.min(30_000, positiveInt(process.env.PROMPT_PROXY_TIMEOUT_MS, 8_000)));
const PROMPT_OPTIMIZE_CONCURRENCY = Math.max(1, Math.min(4, positiveInt(process.env.PROMPT_OPTIMIZE_CONCURRENCY, 2)));
const PROMPT_OPTIMIZE_TIMEOUT_MS = Math.max(10_000, Math.min(90_000, positiveInt(process.env.PROMPT_OPTIMIZE_TIMEOUT_MS, 60_000)));
const PROMPT_OPTIMIZE_RATE_LIMIT = Math.max(1, Math.min(60, positiveInt(process.env.PROMPT_OPTIMIZE_RATE_LIMIT, 8)));
const PROMPT_OPTIMIZE_CHANNEL_ID = String(process.env.PROMPT_OPTIMIZE_CHANNEL_ID || "").trim();
const PROMPT_OPTIMIZE_MODEL = String(process.env.PROMPT_OPTIMIZE_MODEL || "").trim();
const PROMPT_OPTIMIZE_ENV_LOCKED = Boolean(PROMPT_OPTIMIZE_CHANNEL_ID || PROMPT_OPTIMIZE_MODEL);
const MAX_PROMPT_OPTIMIZE_JSON_BYTES = 64 * 1024;
const MAX_PROMPT_OPTIMIZE_RESPONSE_BYTES = 512 * 1024;
const MAX_CHAT_JSON_BYTES = 64 * 1024;
const MAX_CHAT_IMPORT_JSON_BYTES = 512 * 1024;
const MAX_CHAT_UPSTREAM_ERROR_BYTES = 256 * 1024;
const MAX_CHAT_ATTACHMENT_TOTAL_BYTES = Math.max(4 * 1024 * 1024, Math.min(64 * 1024 * 1024, positiveInt(process.env.MAX_CHAT_ATTACHMENT_TOTAL_BYTES, 24 * 1024 * 1024)));
const CHAT_TIMEOUT_MS = Math.max(30_000, Math.min(10 * 60_000, positiveInt(process.env.CHAT_TIMEOUT_MS, 3 * 60_000)));
const CHAT_RATE_LIMIT = Math.max(1, Math.min(60, positiveInt(process.env.CHAT_RATE_LIMIT, 12)));
const CHAT_GLOBAL_CONCURRENCY = Math.max(1, Math.min(16, positiveInt(process.env.CHAT_GLOBAL_CONCURRENCY, 4)));
const CHAT_USER_CONCURRENCY = Math.max(1, Math.min(4, positiveInt(process.env.CHAT_USER_CONCURRENCY, 2)));
const CHAT_DAILY_LIMIT = parseChatDailyLimit(process.env.CHAT_DAILY_LIMIT, 30);
const MAX_CHAT_CONTEXT_CHARACTERS = Math.max(12_000, Math.min(120_000, positiveInt(process.env.MAX_CHAT_CONTEXT_CHARACTERS, 60_000)));
const MAX_CHAT_CONTEXT_ATTACHMENT_BYTES = Math.max(4 * 1024 * 1024, Math.min(24 * 1024 * 1024, positiveInt(process.env.MAX_CHAT_CONTEXT_ATTACHMENT_BYTES, 8 * 1024 * 1024)));
const PROMPT_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/avif", "image/gif", "image/svg+xml", "image/bmp", "image/tiff"]);
const PUBLIC_BASE_URL = normalizePublicBaseUrl(process.env.PUBLIC_BASE_URL);
const secureCookies = PUBLIC_BASE_URL.startsWith("https://") || process.env.FORCE_SECURE_COOKIES === "1";
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
const ALLOW_NEW_USERS = process.env.ALLOW_NEW_USERS !== "0";
const MAX_REGISTERED_USERS = Math.max(2, Math.min(10_000, positiveInt(process.env.MAX_REGISTERED_USERS, 20)));
const RATE_BUCKET_LIMIT = Math.max(100, positiveInt(process.env.RATE_BUCKET_LIMIT, 10_000));
const BACKUP_ENABLED = process.env.BACKUP_ENABLED !== "0";
const BACKUP_DIR = resolve(process.env.BACKUP_DIR || join(DATA_DIR, "backups"));
const BACKUP_INTERVAL_HOURS = Math.max(1, positiveInt(process.env.BACKUP_INTERVAL_HOURS, 24));
const BACKUP_RETENTION_COUNT = Math.max(2, positiveInt(process.env.BACKUP_RETENTION_COUNT, 14));
const ASSET_GC_ENABLED = process.env.ASSET_GC_ENABLED !== "0";
const ASSET_GC_GRACE_MS = Math.max(60 * 60_000, positiveInt(process.env.ASSET_GC_GRACE_MS, 24 * 60 * 60_000));
const ASSET_GC_INTERVAL_HOURS = Math.max(1, positiveInt(process.env.ASSET_GC_INTERVAL_HOURS, 24));
const ASSET_GC_START_DELAY_MS = 60_000;
const SHUTDOWN_GRACE_MS = Math.max(5_000, Math.min(60_000, positiveInt(process.env.SHUTDOWN_GRACE_MS, 20_000)));
const HEAVY_REQUEST_CONCURRENCY = Math.max(1, Math.min(8, positiveInt(process.env.HEAVY_REQUEST_CONCURRENCY, 4)));
const APP_VERSION = readAppVersion();
const APP_COMMIT = (process.env.APP_COMMIT || "unknown").trim();

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(JOB_FILE_ROOT, { recursive: true });
mkdirSync(ASSET_ROOT, { recursive: true });
mkdirSync(PROMPT_CACHE_ROOT, { recursive: true });
const promptCacheMaintenance = createPromptCacheMaintenance(PROMPT_CACHE_ROOT, MAX_PROMPT_CACHE_ENTRIES, MAX_PROMPT_CACHE_BYTES);
const promptDownloads = createSharedTasks<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null>();
await promptCacheMaintenance.prune();

const appDatabase = openAppDatabase({ dataDir: DATA_DIR });
if (appDatabase.raw && appDatabase.loadSetting("prompt_index_taxonomy_revision") !== PROMPT_TAXONOMY_REVISION) {
    const updated = normalizeStoredPromptIndexTaxonomy(appDatabase.raw);
    appDatabase.saveSetting("prompt_index_taxonomy_revision", PROMPT_TAXONOMY_REVISION);
    console.info(JSON.stringify({ event: "prompt_index_taxonomy_migrated", revision: PROMPT_TAXONOMY_REVISION, updated }));
}
let state = appDatabase.loadState();
const emailRegistration = appDatabase.raw ? createEmailRegistration(appDatabase.raw, state.auth.sessionSecret) : null;
const passwordReset = appDatabase.raw ? createPasswordReset(appDatabase.raw, state.auth.sessionSecret, {
    getUser: userId => state.users[userId],
    commitPassword: (userId, loginHash) => {
        const previous = state.users[userId];
        if (!previous || isUserDisabled(previous)) throw new Error("Account unavailable");
        state.users[userId] = { ...previous, loginHash, sessionVersion: currentSessionVersion(previous) + 1 };
        try { writeState(); } catch (error) { state.users[userId] = previous; throw error; }
    },
}) : null;
const assetBytesByUser = new Map<string, number>();
for (const asset of Object.values(state.assets)) assetBytesByUser.set(asset.userId, (assetBytesByUser.get(asset.userId) || 0) + asset.bytes);
const jobFileBytesByUser = new Map<string, number>();
const jobFileBytesByJob = new Map<string, number>();
for (const job of Object.values(state.jobs)) {
    const bytes = (job.result?.images || []).reduce((total, image) => total + Math.max(0, Number(image.bytes) || 0), 0);
    if (bytes) {
        jobFileBytesByJob.set(job.id, bytes);
        jobFileBytesByUser.set(job.input.userId, (jobFileBytesByUser.get(job.input.userId) || 0) + bytes);
    } else if (["failed", "canceled"].includes(job.status)) {
        cleanupJobOutputFilesFor(job.input.userId, job.id);
    }
}
const cultivation = appDatabase.raw ? createCultivationService(appDatabase.raw) : null;
const announcements = appDatabase.raw ? createAnnouncementService(appDatabase.raw) : null;
const chat = appDatabase.raw
    ? createChatService(appDatabase.raw, {
          dailyLimit: CHAT_DAILY_LIMIT,
          getDailyLimit: (userId) => (state.users[userId]?.admin ? null : CHAT_DAILY_LIMIT),
      })
    : null;
const douQiLife = appDatabase.raw ? createDouQiLifeService(appDatabase.raw) : null;
const colorAlchemy = appDatabase.raw ? createColorAlchemyService(appDatabase.raw) : null;
const mediaTasks = appDatabase.raw ? createMediaTaskStore(appDatabase.raw, MEDIA_TASK_RETENTION_MS, MEDIA_TASK_ACTIVE_TTL_MS) : null;
mediaTasks?.prune();
const backupManager = appDatabase.raw
    ? createSqliteBackupManager({
          database: appDatabase.raw,
          directory: BACKUP_DIR,
          enabled: BACKUP_ENABLED,
          intervalMs: BACKUP_INTERVAL_HOURS * 60 * 60_000,
          retentionCount: BACKUP_RETENTION_COUNT,
      })
    : null;
for (const user of Object.values(state.users)) cultivation?.ensureUser(user.userId, Boolean(user.admin));
const configuredEncryptionSecret = normalizeEncryptionSecret(process.env.APP_ENCRYPTION_KEY, secureCookies);
const encryptionSecret = configuredEncryptionSecret || state.auth.sessionSecret;
const previousEncryptionSecrets = [
    ...(process.env.APP_ENCRYPTION_KEY_PREVIOUS || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ...(configuredEncryptionSecret ? [state.auth.sessionSecret] : []),
].filter((value, index, values) => value !== encryptionSecret && values.indexOf(value) === index);
const rateBuckets = new Map<string, { count: number; writes: number; resetAt: number }>();
const activeMediaProxyRequests = new Map<string, number>();
const activeMediaProxyUsageIds = new Set<string>();
const activeChatRequestsByUser = new Map<string, number>();
let activeChatRequests = 0;
type ActiveChatTask = {
    userId: string;
    conversationId: string;
    controller: AbortController;
};
const activeChatTasks = new Map<string, ActiveChatTask>();
type ImageRecoveryResult = { recovered: number; remaining: number; lastError?: string };
const imageRecoveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const imageRecoveryRuns = new Map<string, Promise<ImageRecoveryResult>>();
const jobImageMutationExecutor = new KeyedSerialExecutor();
const requestClientIps = new WeakMap<Request, string>();
const requestPeerIps = new WeakMap<Request, string>();
let stateWriteQueued = false;
let nextRateBucketSweepAt = 0;
let authMutation = Promise.resolve();
let assetMutation = Promise.resolve();
let assetGcTimer: ReturnType<typeof setTimeout> | undefined;
const assetGcStatus = {
    enabled: ASSET_GC_ENABLED,
    graceMs: ASSET_GC_GRACE_MS,
    intervalHours: ASSET_GC_INTERVAL_HOURS,
    running: false,
    lastAttemptAt: undefined as number | undefined,
    lastCompletedAt: undefined as number | undefined,
    lastRemovedAssets: 0,
    lastRemovedFiles: 0,
    lastFreedBytes: 0,
    lastError: undefined as string | undefined,
};
let shuttingDown = false;
let shutdownPromise: Promise<void> | null = null;
const geminiImageSemaphore = new AsyncSemaphore(GEMINI_IMAGE_CONCURRENCY);
const uuImageChannelScheduler = new UuImageChannelScheduler();
const uuAsyncCapabilityRegistry = new UuAsyncCapabilityRegistry();
const sadaiUrl26Capability = new UuAsyncCapabilityRegistry();
const sadaiAsyncCapability = new UuAsyncCapabilityRegistry();

const promptAssetProxySemaphore = new AsyncSemaphore(PROMPT_PROXY_CONCURRENCY);
const promptThumbnailProxySemaphore = new AsyncSemaphore(PROMPT_THUMBNAIL_PROXY_CONCURRENCY);
const promptOptimizeSemaphore = new AsyncSemaphore(PROMPT_OPTIMIZE_CONCURRENCY);
const heavyRequestSemaphore = new AsyncSemaphore(HEAVY_REQUEST_CONCURRENCY);
const localEditSemaphore = new AsyncSemaphore(1);
const promptSourceRuntimeCache = new Map<string, {
    signature: string;
    items: ServerPromptSourceItem[];
    expiresAt: number;
    staleUntil: number;
    inFlight?: Promise<ServerPromptSourceItem[]>;
}>();
const promptIndexRefresher = appDatabase.raw
    ? createPromptIndexRefresher(appDatabase.raw, loadPromptSourceItems, (sourceId) => promptSourceRuntimeCache.delete(sourceId))
    : null;
const PROMPT_SOURCE_CACHE_TTL_MS = 5 * 60_000;
const PROMPT_SOURCE_STALE_MS = 30 * 60_000;

const performanceMetrics = new PerformanceMetrics();
const performanceRateLimiter = new PerformanceRateLimiter();
const imageJobPhases = new Map<string, "persisting">();
const uuImageCancellations = new Map<string, Promise<void>>();
const imageQueue = new JobQueue<ImageJobInput, ImageJobOutput>({
    concurrency: JOB_CONCURRENCY,
    worker: runImageJob,
    onChange: async (job) => {
        if (["succeeded", "failed", "canceled"].includes(job.status) && state.jobs[job.id]?.status !== job.status)
            performanceMetrics.recordImage("image_job_outcome", job.status as ImagePerformanceOutcome, 0);
        state.jobs[job.id] = job;
        appDatabase.saveJob(job);
        if (["succeeded", "failed", "canceled"].includes(job.status)) {
            // A diagnostic write must never change the outcome of a paid job.
            if (job.input.dispatch || job.input.retryOf) {
                try {
                    cultivation?.recordGenerationOutcome(job.id, generationOutcome(job, Boolean(hasUnconfirmedImageSubmission(job))));
                } catch {
                    console.warn(JSON.stringify({ event: "job_diagnosis_not_saved", jobId: job.id }));
                }
            }
            pruneTerminalJobs();
        }
        if (job.status === "succeeded" && job.result?.recoveryPending) scheduleJobImageRecovery(job.id);
    },
    onInitializationFailure: (job) => {
        if (!job.input.recoveryOnly) cultivation?.refundGeneration(job.id, "job persistence failed before generation");
    },
});

for (const job of Object.values(state.jobs)) {
    if (job.status === "running") {
        if (hasUuAsyncTask(job.input) || hasSadaiAsyncTask(job.input)) {
            job.status = "queued";
            job.error = undefined;
            job.finishedAt = undefined;
        } else {
            job.status = "failed";
            job.error = job.input.submissionUnconfirmed ? IMAGE_SUBMISSION_UNCONFIRMED : "服务器重启时任务仍在运行，为避免重复扣费，请手动重试";
            job.finishedAt = Date.now();
            cultivation?.refundGeneration(job.id, "server restarted while job was running");
            cleanupJobOutputFilesFor(job.input.userId, job.id);
        }
    }
    imageQueue.restore(job);
    if (job.status === "succeeded" && job.result?.recoveryPending) scheduleJobImageRecovery(job.id);
}
cultivation?.reconcileReservations(
    Object.values(state.jobs)
        .filter((job) => ["queued", "running"].includes(job.status))
        .map((job) => job.id),
);
pruneTerminalJobs();
writeState();
backupManager?.start();
startAssetGarbageCollector();

let server: ReturnType<typeof Bun.serve>;
server = Bun.serve({
    port: PORT,
    hostname: "0.0.0.0",
    idleTimeout: 255,
    maxRequestBodySize: MAX_REQUEST_BYTES,
    async fetch(request) {
        const remoteAddress = server.requestIP(request)?.address || "unknown";
        requestPeerIps.set(request, remoteAddress);
        requestClientIps.set(request, resolveClientIp(request, remoteAddress));
        const startedAt = Date.now();
        const requestId = randomUUID();
        let response: Response;
        try {
            response = await route(request, requestId);
        } catch (error) {
            response = errorResponse(error, requestId);
        }
        const secured = withSecurityHeaders(response, requestId, request);
        logRequest(request, secured, requestId, Date.now() - startedAt);
        return secured;
    },
});

console.info(
    JSON.stringify({
        event: "server_started",
        port: server.port,
        dataDir: DATA_DIR,
        webRoot: WEB_ROOT,
        jobConcurrency: JOB_CONCURRENCY,
        version: APP_VERSION,
        commit: APP_COMMIT,
    }),
);

setTimeout(() => {
    void warmMissingPromptIndexes();
}, 1_000);

async function route(request: Request, requestId: string) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return healthResponse();
    if (shuttingDown) throw new HttpError(503, "服务正在平滑重启，请稍后重试");
    if (url.pathname === "/config.js") return runtimeConfigResponse();
    if (url.pathname.startsWith("/prompt-proxy/")) {
        const session = requireSession(request);
        enforceRateLimit(`${session.userId}:${clientIp(request)}:prompt`, 180);
        return proxyPromptAsset(request, url, requestId);
    }
    if (url.pathname === "/api/auth/status") return authStatus(request);
    if (["/api/auth/register-code", "/api/auth/register"].includes(url.pathname) && request.method === "POST") {
        enforceSameOrigin(request);
        return registerWithEmail(request, url.pathname.endsWith("register-code"));
    }
    if (["/api/auth/password-reset-code", "/api/auth/password-reset"].includes(url.pathname) && request.method === "POST") {
        enforceSameOrigin(request);
        return resetPasswordWithEmail(request, url.pathname.endsWith("-code"), requestId);
    }
    if (url.pathname === "/api/auth/setup" && request.method === "POST") {
        enforceSameOrigin(request);
        if (!isLoopbackSetupRequest(request.url, requestPeerIps.get(request) || "unknown")) throw new HttpError(403, "管理员初始化只能通过服务器回环地址完成");
        return setupAuth(request);
    }
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
        enforceSameOrigin(request);
        return login(request);
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
        enforceSameOrigin(request);
        return logout(request);
    }
    if (url.pathname.startsWith("/api/")) {
        enforceSameOrigin(request);
        const session = requireSession(request);
        const rateKey = `${session.userId}:${clientIp(request)}`;
        if (request.method === "GET") enforceRateLimit(rateKey, 240);
        else enforceRateLimit(rateKey, 240, 90);
        if (url.pathname === "/api/performance" && request.method === "POST") {
            if (!performanceRateLimiter.accept(session.userId)) throw new HttpError(429, "请求过于频繁，请稍后再试");
            const samples = parsePerformanceSamples(await readRequestBytes(request, PERFORMANCE_BODY_BYTES, "请求内容过大"));
            for (const sample of samples) performanceMetrics.recordFrontend(sample);
            console.info(JSON.stringify({ event: "frontend_performance", requestId, samples }));
            return new Response(null, { status: 204 });
        }
        if (url.pathname === "/api/admin/performance" && request.method === "GET") {
            requireAdmin(session);
            return json(performanceMetrics.snapshot(), 200, { "Cache-Control": "private, no-store" });
        }
        if (url.pathname === "/api/admin/metrics" && request.method === "GET") return adminMetrics(session);
        if (url.pathname === "/api/admin/channels/metrics" && request.method === "GET") return adminChannelMetrics(url, session);
        if (url.pathname === "/api/admin/announcements" && request.method === "GET") return adminListAnnouncements(url, session);
        if (url.pathname === "/api/admin/announcements" && request.method === "POST") return adminCreateAnnouncement(request, session);
        const adminAnnouncementMatch = url.pathname.match(/^\/api\/admin\/announcements\/([^/]+)$/);
        if (adminAnnouncementMatch && request.method === "PATCH") return adminUpdateAnnouncement(request, session, adminAnnouncementMatch[1]);
        if (url.pathname === "/api/admin/prompt-optimizer" && request.method === "GET") return adminPromptOptimizationConfiguration(session);
        if (url.pathname === "/api/admin/prompt-optimizer" && request.method === "PUT") return adminUpdatePromptOptimizationConfiguration(request, session);
        if (url.pathname === "/api/prompt-sources" && request.method === "GET") return listPromptSources(session);
        const promptSourceItemsMatch = url.pathname.match(/^\/api\/prompt-sources\/([^/]+)\/items$/);
        if (promptSourceItemsMatch && request.method === "GET") return runPromptSourceItems(request, decodeRouteSegment(promptSourceItemsMatch[1], "提示词来源 ID"));
        if (url.pathname === "/api/prompt-index" && request.method === "GET") return listPromptIndex(url);
        if (url.pathname === "/api/prompt-index/covers" && request.method === "GET") {
            const sourceIds = url.searchParams.getAll("sourceId");
            if (sourceIds.length > MAX_MANAGED_PROMPT_SOURCES + BUILT_IN_PROMPT_SOURCES.length || sourceIds.some((id) => !/^[A-Za-z0-9_-]{1,96}$/.test(id))) throw new HttpError(400, "提示词来源参数无效");
            const enabledIds = new Set(enabledPromptSourceIds());
            const enabledSourceIds = sourceIds.filter((id) => enabledIds.has(id));
            const covers = appDatabase.raw ? queryPromptCovers(appDatabase.raw, enabledSourceIds) : { items: [], indexedSourceIds: [] };
            return json({ ...covers, enabledSourceIds }, 200, { "Cache-Control": "private, no-store" });
        }
        if (url.pathname === "/api/prompt-index" && request.method === "PUT") return savePromptIndex(request, session);
        if (url.pathname === "/api/admin/prompt-index/refresh" && request.method === "POST") return refreshPromptIndexes(request, session);
        if (url.pathname === "/api/admin/prompt-index/status" && request.method === "GET") return listPromptIndexStatus(session);
        const adminPromptSourceMatch = url.pathname.match(/^\/api\/admin\/prompt-sources\/([^/]+)$/);
        if (adminPromptSourceMatch && request.method === "PUT") return savePromptSource(request, session, decodeRouteSegment(adminPromptSourceMatch[1], "提示词来源 ID"));
        if (adminPromptSourceMatch && request.method === "DELETE") return deletePromptSource(session, decodeRouteSegment(adminPromptSourceMatch[1], "提示词来源 ID"));
        if (url.pathname === "/api/admin/users" && request.method === "GET") return listUsers(session);
        const userMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
        if (userMatch && request.method === "PUT") return updateUserAccess(request, session, decodeRouteSegment(userMatch[1], "用户 ID"));
        if (url.pathname === "/api/cultivation/me" && request.method === "GET") return cultivationProfile(session);
        if (url.pathname === "/api/wallet" && request.method === "GET") return walletOverview(url, session);
        if (url.pathname === "/api/admin/wallet/grants" && request.method === "POST") return adminGrantWallet(request, session);
        const profileAvatarMatch = url.pathname.match(/^\/api\/profile\/avatar\/([^/]+)$/);
        if (profileAvatarMatch && ["GET", "HEAD"].includes(request.method)) return serveProfileAvatar(request, session, decodeRouteSegment(profileAvatarMatch[1], "用户 ID"));
        if (url.pathname === "/api/profile/avatar" && request.method === "POST") return heavyRequestSemaphore.run(request.signal, () => uploadProfileAvatar(request, session));
        if (url.pathname === "/api/profile/avatar" && request.method === "DELETE") return deleteProfileAvatar(session);
        if (url.pathname === "/api/auth/sessions/revoke" && request.method === "POST") return revokeAllSessions(session);
        if (url.pathname === "/api/auth/password" && request.method === "POST") return changePersonalPassword(request, session);
        if (url.pathname === "/api/account/export" && request.method === "GET") return exportAccountData(session);
        if (url.pathname === "/api/announcements" && request.method === "GET") return listAnnouncements(url, session);
        if (url.pathname === "/api/announcements/read-all" && request.method === "POST") return markAllAnnouncementsRead(session);
        const announcementReadMatch = url.pathname.match(/^\/api\/announcements\/([^/]+)\/read$/);
        if (announcementReadMatch && request.method === "POST") return markAnnouncementRead(session, announcementReadMatch[1]);
        const seenBreakthroughMatch = url.pathname.match(/^\/api\/cultivation\/breakthroughs\/([^/]+)\/seen$/);
        if (seenBreakthroughMatch && request.method === "POST") return markCultivationBreakthroughSeen(session, seenBreakthroughMatch[1]);
        if (url.pathname === "/api/admin/cultivation/users" && request.method === "GET") return adminCultivationUsers(url, session);
        const cultivationUserMatch = url.pathname.match(/^\/api\/admin\/cultivation\/users\/([^/]+)$/);
        if (cultivationUserMatch && request.method === "PATCH") return adminUpdateCultivationUser(request, session, cultivationUserMatch[1]);
        const cultivationImageBalanceMatch = url.pathname.match(/^\/api\/admin\/cultivation\/users\/([^/]+)\/image-balance$/);
        if (cultivationImageBalanceMatch && request.method === "PUT") return adminSetCultivationImageBalance(request, session, cultivationImageBalanceMatch[1]);
        if (url.pathname === "/api/admin/cultivation/config" && request.method === "GET") return adminCultivationConfiguration(session);
        if (url.pathname === "/api/admin/cultivation/imperial" && request.method === "PUT") {
            requireAdmin(session);
            return json(requireCultivation().updateImperialSettings(session.userId, await readJson<unknown>(request, 4096)));
        }
        const realmMatch = url.pathname.match(/^\/api\/admin\/cultivation\/realms\/([^/]+)$/);
        if (realmMatch && request.method === "PATCH") return adminUpdateRealm(request, session, realmMatch[1]);
        const stageMatch = url.pathname.match(/^\/api\/admin\/cultivation\/stages\/([^/]+)$/);
        if (stageMatch && request.method === "PATCH") return adminUpdateStage(request, session, stageMatch[1]);
        const capabilityMatch = url.pathname.match(/^\/api\/admin\/cultivation\/capabilities\/([^/]+)$/);
        if (capabilityMatch && request.method === "PATCH") return adminUpdateCapability(request, session, capabilityMatch[1]);
        if (url.pathname === "/api/admin/cultivation/rewards" && request.method === "PATCH") return adminUpdateRewards(request, session);
        if (url.pathname === "/api/admin/cultivation/usage/diagnose" && request.method === "POST") return adminDiagnoseGeneration(request, session);
        const recordMatch = url.pathname.match(/^\/api\/admin\/cultivation\/(usage|wallet|ledger|audit-logs|login-logs|breakthroughs)$/);
        if (recordMatch && request.method === "GET") return adminCultivationRecords(url, session, recordMatch[1]);
        if (url.pathname === "/api/channels" && request.method === "GET") return listChannels(session);
        if (url.pathname === "/api/model-defaults" && request.method === "GET") return modelDefaults();
        if (url.pathname === "/api/admin/model-defaults/image" && request.method === "PUT") return updateImageModelDefault(request, session);
        if (url.pathname === "/api/preferences" && request.method === "GET") return userPreferences(session);
        if (url.pathname === "/api/preferences" && request.method === "PUT") return updateUserPreferences(request, session);
        if (url.pathname === "/api/channels/order" && request.method === "PUT") return reorderChannels(request, session);
        const channelTestMatch = url.pathname.match(/^\/api\/channels\/([^/]+)\/test$/);
        if (channelTestMatch && request.method === "POST") return testChannel(request, session, decodeRouteSegment(channelTestMatch[1], "渠道 ID"));
        const channelMatch = url.pathname.match(/^\/api\/channels\/([^/]+)$/);
        if (channelMatch && request.method === "PUT") return saveChannel(request, session, decodeRouteSegment(channelMatch[1], "渠道 ID"));
        if (channelMatch && request.method === "DELETE") return deleteChannel(session, decodeRouteSegment(channelMatch[1], "渠道 ID"));
        if (url.pathname === "/api/prompt/optimize" && request.method === "POST") {
            enforceRateLimit(`${session.userId}:${clientIp(request)}:prompt-optimize`, PROMPT_OPTIMIZE_RATE_LIMIT);
            return promptOptimizeSemaphore.run(request.signal, () => optimizeImagePrompt(request, session, requestId));
        }
        if (url.pathname === "/api/chat/conversations" && request.method === "GET") return listChatConversations(session);
        if (url.pathname === "/api/chat/conversations" && request.method === "POST") return createChatConversation(request, session);
        if (url.pathname === "/api/chat/conversations/import" && request.method === "POST") return importChatConversation(request, session);
        if (url.pathname === "/api/chat/memories" && request.method === "GET") return listChatMemories(session);
        if (url.pathname === "/api/chat/memories" && request.method === "POST") return createChatMemory(request, session);
        const chatMemoryMatch = url.pathname.match(/^\/api\/chat\/memories\/([^/]+)$/);
        if (chatMemoryMatch && request.method === "PATCH") return updateChatMemory(request, session, decodeRouteSegment(chatMemoryMatch[1], "记忆 ID"));
        if (chatMemoryMatch && request.method === "DELETE") return deleteChatMemory(session, decodeRouteSegment(chatMemoryMatch[1], "记忆 ID"));
        if (url.pathname === "/api/chat/usage" && request.method === "GET") return chatUsage(session);
        const chatExportMatch = url.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/export$/);
        if (chatExportMatch && request.method === "GET")
            return exportChatConversation(session, decodeRouteSegment(chatExportMatch[1], "对话 ID"));
        const chatTurnMatch = url.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/turns\/([^/]+)$/);
        if (chatTurnMatch && request.method === "GET")
            return getChatTurn(session, decodeRouteSegment(chatTurnMatch[1], "对话 ID"), decodeRouteSegment(chatTurnMatch[2], "问题消息 ID"));
        const chatCancelMatch = url.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/messages\/([^/]+)\/cancel$/);
        if (chatCancelMatch && request.method === "POST") {
            return cancelChatMessage(session, decodeRouteSegment(chatCancelMatch[1], "对话 ID"), decodeRouteSegment(chatCancelMatch[2], "消息 ID"));
        }
        const chatMessageActionMatch = url.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/messages\/([^/]+)\/truncate$/);
        if (chatMessageActionMatch && request.method === "POST") {
            return truncateChatMessages(session, decodeRouteSegment(chatMessageActionMatch[1], "对话 ID"), decodeRouteSegment(chatMessageActionMatch[2], "消息 ID"));
        }
        const chatMessagesMatch = url.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/messages$/);
        if (chatMessagesMatch && request.method === "POST") {
            enforceRateLimit(`${session.userId}:${clientIp(request)}:chat`, CHAT_RATE_LIMIT);
            return sendChatMessage(request, session, decodeRouteSegment(chatMessagesMatch[1], "对话 ID"), requestId);
        }
        const chatConversationMatch = url.pathname.match(/^\/api\/chat\/conversations\/([^/]+)$/);
        if (chatConversationMatch && request.method === "PATCH")
            return updateChatConversation(request, session, decodeRouteSegment(chatConversationMatch[1], "对话 ID"));
        if (chatConversationMatch && request.method === "GET")
            return getChatConversation(session, decodeRouteSegment(chatConversationMatch[1], "对话 ID"), url.searchParams);
        if (chatConversationMatch && request.method === "DELETE")
            return deleteChatConversation(session, decodeRouteSegment(chatConversationMatch[1], "对话 ID"));
        if (url.pathname === "/api/dou-qi-life/sessions" && request.method === "GET") return listDouQiLifeSessions(session);
        if (url.pathname === "/api/dou-qi-life/sessions" && request.method === "POST") return createDouQiLifeSession(request, session);
        const douQiSessionTurnMatch = url.pathname.match(/^\/api\/dou-qi-life\/sessions\/([^/]+)\/turn$/);
        if (douQiSessionTurnMatch && request.method === "POST") {
            enforceRateLimit(`${session.userId}:${clientIp(request)}:dou-qi-life`, 30);
            return sendDouQiLifeTurn(request, session, decodeRouteSegment(douQiSessionTurnMatch[1], "人生 ID"), requestId);
        }
        const douQiSessionMatch = url.pathname.match(/^\/api\/dou-qi-life\/sessions\/([^/]+)$/);
        if (douQiSessionMatch && request.method === "GET") return getDouQiLifeSession(session, decodeRouteSegment(douQiSessionMatch[1], "人生 ID"));
        if (douQiSessionMatch && request.method === "DELETE") return deleteDouQiLifeSession(session, decodeRouteSegment(douQiSessionMatch[1], "人生 ID"));
        if (url.pathname === "/api/dou-qi-life/saves" && request.method === "GET") return listDouQiLifeSaves(url, session);
        if (url.pathname === "/api/dou-qi-life/saves" && request.method === "POST") return saveDouQiLifeSession(request, session);
        const douQiSaveMatch = url.pathname.match(/^\/api\/dou-qi-life\/saves\/([^/]+)$/);
        if (douQiSaveMatch && request.method === "GET") return getDouQiLifeSave(session, decodeRouteSegment(douQiSaveMatch[1], "存档 ID"));
        if (douQiSaveMatch && request.method === "PATCH") return renameDouQiLifeSave(request, session, decodeRouteSegment(douQiSaveMatch[1], "存档 ID"));
        if (douQiSaveMatch && request.method === "POST") return restoreDouQiLifeSave(session, decodeRouteSegment(douQiSaveMatch[1], "存档 ID"));
        if (douQiSaveMatch && request.method === "DELETE") return deleteDouQiLifeSave(session, decodeRouteSegment(douQiSaveMatch[1], "存档 ID"));
        if (url.pathname === "/api/color-alchemy/documents" && request.method === "GET") return listColorAlchemyDocuments(session);
        const colorAlchemyDocumentMatch = url.pathname.match(/^\/api\/color-alchemy\/documents\/([^/]+)$/);
        if (colorAlchemyDocumentMatch && request.method === "PUT")
            return saveColorAlchemyDocument(request, session, decodeRouteSegment(colorAlchemyDocumentMatch[1], "灵彩草稿 ID"));
        if (colorAlchemyDocumentMatch && request.method === "DELETE")
            return deleteColorAlchemyDocument(session, decodeRouteSegment(colorAlchemyDocumentMatch[1], "灵彩草稿 ID"));
        if (url.pathname === "/api/asset-folders" && request.method === "GET") return json(readAssetFolders(appDatabase, session.userId), 200, { "Cache-Control": "no-store" });
        if (url.pathname === "/api/asset-folders" && request.method === "PUT") return updateAssetFolders(request, session);
        if (url.pathname === "/api/library-assets" && request.method === "GET") return listLibraryAssets(url, session);
        if (url.pathname === "/api/storage" && request.method === "GET") return personalStorageOverview(url, session);
        if (url.pathname === "/api/storage/cleanup" && request.method === "POST") return cleanupPersonalStorage(request, session);
        if (url.pathname === "/api/library-assets" && request.method === "PUT") return heavyRequestSemaphore.run(request.signal, () => replaceLibraryAssets(request, session));
        const libraryAssetMatch = url.pathname.match(/^\/api\/library-assets\/([^/]+)$/);
        if (libraryAssetMatch && request.method === "PATCH") {
            const { folderId } = await readJson<{ folderId?: unknown }>(request, 1024);
            const item = moveLibraryAsset(appDatabase, session.userId, decodeRouteSegment(libraryAssetMatch[1], "资产记录 ID"), folderId);
            if (!item) throw new HttpError(404, "素材已移除，请刷新素材库");
            return json({ item: publicAssetLibraryPayload(item, key => state.assets[assetKey(session.userId, key)], assetUrl) });
        }
        if (libraryAssetMatch && request.method === "PUT") return saveLibraryAsset(request, session, decodeRouteSegment(libraryAssetMatch[1], "资产记录 ID"));
        if (libraryAssetMatch && request.method === "DELETE") return deleteLibraryAsset(session, decodeRouteSegment(libraryAssetMatch[1], "资产记录 ID"));
        const generationHistoryMatch = url.pathname.match(/^\/api\/generation-history\/(image|video)$/);
        if (generationHistoryMatch && request.method === "GET") return listGenerationHistory(url, session, generationHistoryMatch[1] as GenerationHistoryKind);
        if (generationHistoryMatch && request.method === "PUT")
            return heavyRequestSemaphore.run(request.signal, () => mergeGenerationHistory(request, session, generationHistoryMatch[1] as GenerationHistoryKind));
        if (generationHistoryMatch && request.method === "DELETE") return deleteGenerationHistoryItems(request, session, generationHistoryMatch[1] as GenerationHistoryKind);
        const generationHistoryItemMatch = url.pathname.match(/^\/api\/generation-history\/(image|video)\/([^/]+)$/);
        if (generationHistoryItemMatch && request.method === "PUT")
            return saveGenerationHistoryItem(request, session, generationHistoryItemMatch[1] as GenerationHistoryKind, decodeRouteSegment(generationHistoryItemMatch[2], "生成记录 ID"));
        if (generationHistoryItemMatch && request.method === "DELETE")
            return deleteGenerationHistoryItem(session, generationHistoryItemMatch[1] as GenerationHistoryKind, decodeRouteSegment(generationHistoryItemMatch[2], "生成记录 ID"));
        if (url.pathname === "/api/assets/from-job" && request.method === "POST") return heavyRequestSemaphore.run(request.signal, () => promoteJobAsset(request, session));
        if (url.pathname === "/api/assets" && request.method === "POST") return heavyRequestSemaphore.run(request.signal, () => uploadAsset(request, session));
        const assetMatch = url.pathname.match(/^\/api\/assets\/([^/]+)$/);
        if (assetMatch && ["GET", "HEAD"].includes(request.method)) return serveAsset(request, session, decodeRouteSegment(assetMatch[1], "素材 ID"));
        if (assetMatch && request.method === "DELETE") return deleteAsset(session, decodeRouteSegment(assetMatch[1], "素材 ID"));
        if (url.pathname === "/api/jobs/images" && request.method === "POST") return heavyRequestSemaphore.run(request.signal, () => createImageJob(request, session, requestId));
        if (url.pathname === "/api/jobs" && request.method === "GET") return listJobs(session);
        if (url.pathname === "/api/jobs/canvas-receipt" && request.method === "GET") return canvasJobReceipt(url, session);
        const retryMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
        if (retryMatch && request.method === "POST") return retryJob(request, session, retryMatch[1], requestId);
        const recoverMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/recover$/);
        if (recoverMatch && request.method === "POST") return recoverJobResult(session, recoverMatch[1]);
        const archiveImageMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/archive$/);
        if (archiveImageMatch && request.method === "POST") return heavyRequestSemaphore.run(request.signal, () => archiveJobResultImage(request, session, archiveImageMatch[1]));
        const jobMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)$/);
        if (jobMatch && request.method === "GET") return getJob(session, jobMatch[1]);
        if (jobMatch && request.method === "DELETE") return deleteJob(url, session, jobMatch[1]);
        const jobFileMatch = url.pathname.match(/^\/api\/job-files\/([^/]+)\/([^/]+)$/);
        if (jobFileMatch && ["GET", "HEAD"].includes(request.method)) return serveJobFile(request, session, jobFileMatch[1], jobFileMatch[2]);
        if (url.pathname === "/api/projects" && request.method === "GET")
            return json({
                items: Object.values(state.projects[session.userId] || {}),
                deleted: Object.entries(state.projectTombstones[session.userId] || {}).map(([projectId, tombstone]) => ({ projectId, ...tombstone })),
            });
        const projectBranchMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/branch$/);
        if (projectBranchMatch && request.method === "POST") return heavyRequestSemaphore.run(request.signal, () => branchProject(request, session, decodeRouteSegment(projectBranchMatch[1], "项目 ID")));
        const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
        if (projectMatch && request.method === "PUT") return heavyRequestSemaphore.run(request.signal, () => saveProject(request, session, decodeRouteSegment(projectMatch[1], "项目 ID")));
        if (projectMatch && request.method === "DELETE") return deleteProject(url, session, decodeRouteSegment(projectMatch[1], "项目 ID"));
        const proxyMatch = url.pathname.match(/^\/api\/ai\/([^/]+)\/(openai|gemini)\/(.*)$/);
        if (proxyMatch) return proxyAiRequest(request, session, decodeRouteSegment(proxyMatch[1], "渠道 ID"), proxyMatch[2] as ProviderProtocol, `/${proxyMatch[3]}`, requestId);
        return json({ error: { message: "接口不存在" }, requestId }, 404);
    }
    return serveStatic(url.pathname, request.method);
}

async function authStatus(request: Request) {
    const candidate = optionalSession(request);
    const user = candidate ? state.users[candidate.userId] : undefined;
    const session = candidate && user && !isUserDisabled(user) && isCurrentSession(candidate, user) ? candidate : null;
    return json({
        configured: Boolean(state.auth.accessCodeHash),
        authenticated: Boolean(session),
        user: session && user ? publicAuthUser(user) : null,
        publicMode: true,
        emailRegistrationEnabled: ALLOW_NEW_USERS && smtpConfigured() && Boolean(emailRegistration) && Boolean(state.auth.accessCodeHash),
        passwordResetEnabled: smtpConfigured() && Boolean(passwordReset) && Boolean(state.auth.accessCodeHash),
    });
}

async function setupAuth(request: Request) {
    enforceRateLimit(`setup:${clientIp(request)}`, 10);
    const body = await readJson<{
        accessCode?: string;
        displayName?: string;
        personalCode?: string;
    }>(request);
    const accessCode = String(body.accessCode || "").trim();
    const displayName = normalizeDisplayName(body.displayName);
    const personalCode = normalizeNewPersonalCode(body.personalCode, 10);
    if (accessCode.length < 8) return json({ error: { message: "访问口令至少 8 位" } }, 400);
    return withAuthMutation(async () => {
        if (state.auth.accessCodeHash) return json({ error: { message: "访问口令已经设置" } }, 409);
        const userId = randomUUID();
        state.auth.accessCodeHash = await hashAccessCode(accessCode);
        state.auth.adminUserId = userId;
        state.users[userId] = {
            userId,
            displayName,
            admin: true,
            sessionVersion: 1,
            status: "NORMAL",
            createdAt: Date.now(),
            loginHash: await hashAccessCode(personalCode),
        };
        writeState();
        cultivation?.ensureUser(userId, true);
        cultivation?.recordLogin({
            userId,
            displayName,
            result: "setup-success",
            ip: clientIp(request),
            userAgent: request.headers.get("user-agent") || "",
            secret: state.auth.sessionSecret,
        });
        return authenticatedResponse(state.users[userId]);
    });
}

async function registerWithEmail(request: Request, codeOnly: boolean) {
    enforceRateLimit(`register:${clientIp(request)}`, codeOnly ? 5 : 12);
    if (!ALLOW_NEW_USERS || !emailRegistration || !smtpConfigured() || !state.auth.accessCodeHash) throw new HttpError(503, "邮箱注册暂未开放，请联系管理员");
    const body = await readJson<{ email?: unknown; code?: unknown; displayName?: unknown; personalCode?: unknown }>(request, 16 * 1024);
    let email: string;
    try { email = normalizeRegistrationEmail(body.email); } catch { throw new HttpError(400, "请输入有效邮箱"); }
    if (codeOnly) {
        if (Object.keys(state.users).length >= MAX_REGISTERED_USERS) throw new HttpError(403, "站点成员已达到上限，请联系管理员");
        try { await emailRegistration.request(email, clientIp(request)); }
        catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "邮件发送失败"); }
        return json({ ok: true, message: "若邮箱可用于注册，验证码将发送至该邮箱，请查收或检查垃圾邮件", retryAfter: 60 });
    }
    const displayName = normalizeDisplayName(body.displayName);
    const password = normalizeNewPersonalCode(body.personalCode, 8);
    return withAuthMutation(async () => {
        try { emailRegistration.verify(email, body.code); }
        catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "验证码无效"); }
        if (emailRegistration.registered(email)) throw new HttpError(409, "无法注册，请检查邮箱或登录已有账号");
        if (Object.values(state.users).some((user) => sameDisplayName(user.displayName, displayName))) throw new HttpError(409, "用户名已被使用");
        if (Object.keys(state.users).length >= MAX_REGISTERED_USERS) throw new HttpError(403, "站点成员已达到上限，请联系管理员");
        const user: UserRecord = { userId: randomUUID(), displayName, admin: false, sessionVersion: 1, status: "NORMAL", createdAt: Date.now(), loginHash: await hashAccessCode(password) };
        state.users[user.userId] = user;
        try {
            appDatabase.raw!.transaction(() => {
                writeState();
                emailRegistration.bind(user.userId, email);
                cultivation?.ensureUser(user.userId, false);
                requireCultivation().grantRegistrationImages(user.userId);
            })();
        } catch (error) { delete state.users[user.userId]; throw error; }
        return authenticatedResponse(user);
    });
}

async function resetPasswordWithEmail(request: Request, codeOnly: boolean, requestId: string) {
    enforceRateLimit(`password-reset:${codeOnly ? "code" : "confirm"}:${clientIp(request)}`, codeOnly ? 5 : 12);
    if (!passwordReset || !smtpConfigured() || !state.auth.accessCodeHash) throw new HttpError(503, "邮箱找回暂未开放，请联系管理员");
    const body = await readJson<PasswordResetInput>(request, 16 * 1024);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "请求内容无效");
    try {
        const result = codeOnly
            ? await passwordReset.request(body.email, clientIp(request), requestId)
            : await withAuthMutation(() => passwordReset.confirm(body, clientIp(request)));
        return json(result, 200, { "Cache-Control": "no-store" });
    } catch (error) {
        if (!(error instanceof PasswordResetError)) throw error;
        return json({ error: { message: error.message } }, error.status, {
            "Cache-Control": "no-store", ...(error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {}),
        });
    }
}

async function login(request: Request) {
    enforceRateLimit(`login:${clientIp(request)}`, 20);
    const body = await readJson<{
        accessCode?: string;
        displayName?: string;
        personalCode?: string;
    }>(request);
    const rawDisplayName = String(body.displayName || "").trim();
    const displayName = normalizeDisplayName(rawDisplayName);
    const personalCode = normalizePersonalCode(body.personalCode);
    return withAuthMutation(async () => {
        if (!state.auth.accessCodeHash) return json({ error: { message: "站点尚未初始化" } }, 409);
        const passwordAccount = Object.values(state.users).find((user) => sameDisplayName(user.displayName, displayName));
        if (!passwordAccount) return json({ error: { message: "用户名或密码错误，请先注册账号" } }, 401);
        const existing = Object.values(state.users).find((user) => sameDisplayName(user.displayName, displayName));
        if (existing && isUserDisabled(existing)) {
            cultivation?.recordLogin({
                userId: existing.userId,
                displayName,
                result: "disabled",
                ip: clientIp(request),
                userAgent: request.headers.get("user-agent") || "",
                secret: state.auth.sessionSecret,
            });
            return json({ error: { message: "当前账号已停用" } }, 403);
        }
        if (existing?.loginHash && !(await verifyAccessCode(personalCode, existing.loginHash))) {
            cultivation?.recordLogin({
                userId: existing.userId,
                displayName,
                result: "invalid-personal-code",
                ip: clientIp(request),
                userAgent: request.headers.get("user-agent") || "",
                secret: state.auth.sessionSecret,
            });
            return json({ error: { message: "个人密码错误" } }, 401);
        }
        if (!existing) return json({ error: { message: "请先通过邮箱验证码注册账号" } }, 401);
        const user = existing;
        user.sessionVersion = currentSessionVersion(user);
        user.disabled = false;
        user.status = "NORMAL";
        state.users[user.userId] = user;
        writeState();
        cultivation?.ensureUser(user.userId, Boolean(user.admin));
        cultivation?.recordLogin({
            userId: user.userId,
            displayName: user.displayName,
            result: "success",
            ip: clientIp(request),
            userAgent: request.headers.get("user-agent") || "",
            secret: state.auth.sessionSecret,
        });
        return authenticatedResponse(user);
    });
}

function authenticatedResponse(user: UserRecord) {
    const token = createSessionToken(
        {
            userId: user.userId,
            displayName: user.displayName,
            admin: Boolean(user.admin),
            sessionVersion: currentSessionVersion(user),
        },
        state.auth.sessionSecret,
        SESSION_TTL_MS,
    );
    const identity = createIdentityToken(user.userId, state.auth.sessionSecret);
    const headers = new Headers();
    headers.append("Set-Cookie", sessionCookie(token, secureCookies));
    headers.append("Set-Cookie", identityCookie(identity, secureCookies));
    return json({ authenticated: true, user: publicAuthUser(user) }, 200, headers);
}

function publicAuthUser(user: UserRecord) {
    const realmId = cultivation?.getProfile(user.userId).realmId;
    return {
        userId: user.userId,
        displayName: user.displayName,
        admin: Boolean(user.admin),
        avatarUrl: avatarUrlFor(user.userId),
        realmId,
        imperial: realmId === DOU_EMPEROR_REALM_ID ? cultivation?.readImperialSettings() : undefined,
    };
}

function logout(request: Request) {
    const session = optionalSession(request);
    if (session) assertExpectedUser(request, session);
    const headers = new Headers();
    headers.append("Set-Cookie", expiredSessionCookie(secureCookies));
    headers.append("Set-Cookie", expiredIdentityCookie(secureCookies));
    return json({ ok: true }, 200, headers);
}

function optionalSession(request: Request) {
    return readSessionToken(readCookie(request, "canvas_session"), state.auth.sessionSecret);
}

function assertExpectedUser(request: Request, session: SessionPayload) {
    const expectedUserId = request.headers.get("x-expected-user-id")?.trim();
    if (expectedUserId && expectedUserId !== session.userId) throw new HttpError(409, "账号已经切换，本次后台同步已取消");
}

function requireSession(request: Request) {
    const session = optionalSession(request);
    if (!session) throw new HttpError(401, "请先登录");
    const user = state.users[session.userId];
    if (!user || isUserDisabled(user)) throw new HttpError(403, "当前账号已停用");
    if (!isCurrentSession(session, user)) throw new HttpError(401, "登录状态已失效，请重新登录");
    assertExpectedUser(request, session);
    return session;
}

function revokeAllSessions(session: SessionPayload) {
    const user = state.users[session.userId];
    if (!user) throw new HttpError(401, "登录状态已失效，请重新登录");
    user.sessionVersion = currentSessionVersion(user) + 1;
    writeState();
    const token = createSessionToken(
        {
            userId: user.userId,
            displayName: user.displayName,
            admin: Boolean(user.admin),
            sessionVersion: currentSessionVersion(user),
        },
        state.auth.sessionSecret,
        SESSION_TTL_MS,
    );
    const headers = new Headers();
    headers.append("Set-Cookie", sessionCookie(token, secureCookies));
    return json({ ok: true }, 200, headers);
}

async function changePersonalPassword(request: Request, session: SessionPayload) {
    enforceRateLimit(`password:${session.userId}:${clientIp(request)}`, 8);
    const body = await readJson<{ currentPassword?: unknown; newPassword?: unknown }>(request, 16 * 1024);
    const currentPassword = normalizePersonalCode(body.currentPassword);
    const newPassword = normalizeNewPersonalCode(body.newPassword, 8);
    if (currentPassword === newPassword) throw new HttpError(400, "新密码不能与当前密码相同");
    return withAuthMutation(async () => {
        const user = state.users[session.userId];
        if (!user || isUserDisabled(user)) throw new HttpError(403, "当前账号已停用");
        if (!user.loginHash || !(await verifyAccessCode(currentPassword, user.loginHash))) throw new HttpError(403, "当前密码不正确");
        user.loginHash = await hashAccessCode(newPassword);
        user.sessionVersion = currentSessionVersion(user) + 1;
        writeState();
        return authenticatedResponse(user);
    });
}

function currentSessionVersion(user: UserRecord) {
    const version = Number(user.sessionVersion);
    return Number.isInteger(version) && version >= 1 ? version : 1;
}

function isCurrentSession(session: SessionPayload, user: UserRecord) {
    return Number(session.sessionVersion || 1) === currentSessionVersion(user);
}

function listUsers(session: SessionPayload) {
    requireAdmin(session);
    return json({
        items: Object.values(state.users).map(({ userId, displayName, admin, createdAt, disabled }) => ({
            userId,
            displayName,
            admin: Boolean(admin),
            createdAt,
            disabled: Boolean(disabled),
        })),
    });
}

async function updateUserAccess(request: Request, session: SessionPayload, userId: string) {
    requireAdmin(session);
    const user = state.users[userId];
    if (!user) throw new HttpError(404, "成员不存在");
    if (user.admin) throw new HttpError(400, "不能停用管理员账号");
    const body = await readJson<{ disabled?: boolean }>(request);
    user.disabled = Boolean(body.disabled);
    user.status = user.disabled ? "DISABLED" : "NORMAL";
    writeState();
    return json({
        user: {
            userId: user.userId,
            displayName: user.displayName,
            admin: Boolean(user.admin),
            createdAt: user.createdAt,
            disabled: Boolean(user.disabled),
        },
    });
}

function adminMetrics(session: SessionPayload) {
    requireAdmin(session);
    return json({
        users: Object.keys(state.users).length,
        channels: listPlatformChannels(state).length,
        jobs: summarizeJobs(),
        uptimeSeconds: Math.round(process.uptime()),
        memory: process.memoryUsage(),
        backup: backupManager?.status() || null,
        assetGc: { ...assetGcStatus },
    });
}

function adminChannelMetrics(url: URL, session: SessionPayload) {
    requireAdmin(session);
    const days = Math.max(1, Math.min(30, Math.floor(Number(url.searchParams.get("days")) || 7)));
    const usage = requireCultivation().listChannelMetrics(days);
    const usageByChannel = new Map<string, (typeof usage)[number]>();
    for (const metric of usage) {
        const current = usageByChannel.get(metric.channelId);
        if (!current) {
            usageByChannel.set(metric.channelId, { ...metric });
            continue;
        }
        const durationTotal = current.avgDurationMs * current.settledJobs + metric.avgDurationMs * metric.settledJobs;
        current.totalJobs += metric.totalJobs;
        current.settledJobs += metric.settledJobs;
        current.refundedJobs += metric.refundedJobs;
        current.activeJobs += metric.activeJobs;
        current.requestedImages += metric.requestedImages;
        current.successImages += metric.successImages;
        current.failedImages += metric.failedImages;
        current.avgDurationMs = current.settledJobs ? Math.round(durationTotal / current.settledJobs) : 0;
        current.p95DurationMs = Math.max(current.p95DurationMs || 0, metric.p95DurationMs || 0);
        current.lastUsedAt = Math.max(current.lastUsedAt, metric.lastUsedAt);
    }
    const cutoff = Date.now() - days * 24 * 60 * 60_000;
    const recentErrors = new Map<string, string>();
    for (const job of Object.values(state.jobs).sort((left, right) => right.createdAt - left.createdAt)) {
        if (job.createdAt < cutoff || job.status !== "failed" || !job.error) continue;
        const key = job.input.channelId;
        if (!recentErrors.has(key)) recentErrors.set(key, job.error.slice(0, 300));
    }
    const items = listPlatformChannels(state)
        .map((channel) => {
            const key = channel.id;
            const metric = usageByChannel.get(key);
            const completedImages = (metric?.successImages || 0) + (metric?.failedImages || 0);
            const successRate = completedImages ? Math.round(((metric?.successImages || 0) / completedImages) * 100) : null;
            const status = (metric?.activeJobs || 0) > 0 ? "active" : successRate === null ? "idle" : successRate >= 90 ? "healthy" : successRate >= 60 ? "degraded" : "unavailable";
            let host = channel.baseUrl;
            try {
                host = new URL(channel.baseUrl).host;
            } catch {
                host = "地址无效";
            }
            return {
                userId: channel.userId,
                ownerName: state.users[channel.userId]?.displayName || channel.userId,
                channelId: channel.id,
                channelName: channel.name,
                host,
                protocol: channel.apiFormat,
                status,
                successRate,
                totalJobs: metric?.totalJobs || 0,
                activeJobs: metric?.activeJobs || 0,
                requestedImages: metric?.requestedImages || 0,
                successImages: metric?.successImages || 0,
                failedImages: metric?.failedImages || 0,
                avgDurationMs: metric?.avgDurationMs || 0,
                p95DurationMs: metric?.p95DurationMs || 0,
                lastUsedAt: metric?.lastUsedAt || 0,
                lastError: recentErrors.get(key) || "",
            };
        })
        .sort((left, right) => Number(right.activeJobs > 0) - Number(left.activeJobs > 0) || right.lastUsedAt - left.lastUsedAt || left.channelName.localeCompare(right.channelName));
    return json({ days, items });
}

function requireAdmin(session: SessionPayload) {
    if (!state.users[session.userId]?.admin) throw new HttpError(403, "仅管理员可以执行此操作");
}

function listAnnouncements(url: URL, session: SessionPayload) {
    const { page, pageSize } = readPagination(url);
    return json(
        requireAnnouncements().listPublished(session.userId, {
            page,
            pageSize,
            unreadOnly: url.searchParams.get("unreadOnly") === "true",
            sort: url.searchParams.get("sort") === "newest" ? "newest" : undefined,
        }),
    );
}

function markAnnouncementRead(session: SessionPayload, encodedAnnouncementId: string) {
    return json(requireAnnouncements().markRead(session.userId, decodeRouteSegment(encodedAnnouncementId, "公告 ID")));
}

function markAllAnnouncementsRead(session: SessionPayload) {
    return json(requireAnnouncements().markAllRead(session.userId));
}

function adminListAnnouncements(url: URL, session: SessionPayload) {
    requireAdmin(session);
    const { page, pageSize } = readPagination(url);
    return json(
        requireAnnouncements().listAdmin({
            page,
            pageSize,
            search: url.searchParams.get("search") || "",
            type: url.searchParams.get("type") || "",
            status: url.searchParams.get("status") || "",
        }),
    );
}

async function adminCreateAnnouncement(request: Request, session: SessionPayload) {
    requireAdmin(session);
    const input = await readJson<AnnouncementInput>(request, MAX_ANNOUNCEMENT_JSON_BYTES);
    return json({ item: requireAnnouncements().create(session.userId, input) }, 201);
}

async function adminUpdateAnnouncement(request: Request, session: SessionPayload, encodedAnnouncementId: string) {
    requireAdmin(session);
    const input = await readJson<AnnouncementInput>(request, MAX_ANNOUNCEMENT_JSON_BYTES);
    const item = requireAnnouncements().update(session.userId, decodeRouteSegment(encodedAnnouncementId, "公告 ID"), input);
    return json({ item });
}

function cultivationProfile(session: SessionPayload) {
    const service = requireCultivation();
    service.ensureUser(session.userId, Boolean(state.users[session.userId]?.admin));
    const { internalNote: _internalNote, ...profile } = service.getProfile(session.userId);
    return json({
        profile: {
            ...profile,
            imperial: profile.realmId === DOU_EMPEROR_REALM_ID ? service.readImperialSettings() : undefined,
            avatarUrl: avatarUrlFor(session.userId),
        },
    });
}

function walletOverview(url: URL, session: SessionPayload) {
    const { page, pageSize } = readPagination(url);
    return json(requireCultivation().getWallet(session.userId, page, pageSize), 200, { "Cache-Control": "private, no-store" });
}

async function adminGrantWallet(request: Request, session: SessionPayload) {
    requireAdmin(session);
    const body = await readJson<{ userId?: unknown; packageId?: unknown; reason?: unknown }>(request, 4 * 1024);
    const userId = String(body.userId || "");
    const packageId = String(body.packageId || "");
    const reason = String(body.reason || "");
    const result = requireCultivation().grantWalletPackage(session.userId, userId, packageId, requiredIdempotencyKey(request), reason);
    return json(result, 200, { "Cache-Control": "private, no-store" });
}

function markCultivationBreakthroughSeen(session: SessionPayload, breakthroughId: string) {
    requireCultivation().markBreakthroughSeen(session.userId, breakthroughId);
    return new Response(null, { status: 204 });
}

function adminCultivationUsers(url: URL, session: SessionPayload) {
    requireAdmin(session);
    const { page, pageSize } = readPagination(url);
    const result = requireCultivation().listUsers(page, pageSize, url.searchParams.get("search") || "", {
        status: url.searchParams.get("status") || "",
        realmId: url.searchParams.get("realmId") || "",
        userId: url.searchParams.get("userId") || "",
    });
    return json({
        ...result,
        items: result.items.map((item) => ({
            ...item,
            avatarUrl: avatarUrlFor(item.userId),
        })),
    });
}

async function adminUpdateCultivationUser(request: Request, session: SessionPayload, encodedUserId: string) {
    requireAdmin(session);
    const userId = decodeRouteSegment(encodedUserId, "用户 ID");
    const body = await readJson<CultivationUserUpdate & { reason?: string }>(request);
    const profile = requireCultivation().updateUser(session.userId, userId, body, String(body.reason || ""));
    const user = state.users[userId];
    if (user) {
        if (body.status) {
            user.status = body.status;
            user.disabled = body.status !== "NORMAL";
        }
        if (body.internalNote !== undefined) user.internalNote = body.internalNote;
        if (body.publicMessage !== undefined) user.publicMessage = body.publicMessage;
        writeState();
    }
    return json({ profile });
}

async function adminSetCultivationImageBalance(request: Request, session: SessionPayload, encodedUserId: string) {
    requireAdmin(session);
    const userId = decodeRouteSegment(encodedUserId, "用户 ID");
    const body = await readJson<CultivationImageBalanceUpdate>(request, 4 * 1024);
    return json({ profile: requireCultivation().setImageBalance(session.userId, userId, body) }, 200, { "Cache-Control": "private, no-store" });
}

function adminCultivationConfiguration(session: SessionPayload) {
    requireAdmin(session);
    return json(requireCultivation().getConfiguration());
}

async function adminUpdateRealm(request: Request, session: SessionPayload, encodedRealmId: string) {
    requireAdmin(session);
    const body = await readJson<CultivationRealmUpdate & { reason?: string }>(request);
    const { reason, ...input } = body;
    return json(requireCultivation().updateRealm(session.userId, decodeRouteSegment(encodedRealmId, "境界 ID"), input, String(reason || "")));
}

async function adminUpdateStage(request: Request, session: SessionPayload, encodedStageId: string) {
    requireAdmin(session);
    const body = await readJson<CultivationStageUpdate & { reason?: string }>(request);
    const { reason, ...input } = body;
    return json(requireCultivation().updateStage(session.userId, decodeRouteSegment(encodedStageId, "阶段 ID"), input, String(reason || "")));
}

async function adminUpdateCapability(request: Request, session: SessionPayload, encodedCapabilityKey: string) {
    requireAdmin(session);
    const body = await readJson<CultivationCapabilityUpdate & { reason?: string }>(request);
    const { reason, ...input } = body;
    return json(requireCultivation().updateCapability(session.userId, decodeRouteSegment(encodedCapabilityKey, "能力 ID"), input, String(reason || "")));
}

async function adminUpdateRewards(request: Request, session: SessionPayload) {
    requireAdmin(session);
    const body = await readJson<{
        rewards?: Record<string, number>;
        expected?: Record<string, number>;
        reason?: string;
    }>(request);
    return json(requireCultivation().updateRewards(session.userId, body.rewards || {}, String(body.reason || ""), body.expected));
}

async function adminDiagnoseGeneration(request: Request, session: SessionPayload) {
    requireAdmin(session);
    const body = await readJson<{ jobId: string }>(request, 1024);
    const row = requireCultivation().diagnoseGeneration(session.userId, body?.jobId);
    const current = state.jobs[row.jobId];
    if (current?.input.userId === row.userId) row.outcome = generationOutcome(current, Boolean(hasUnconfirmedImageSubmission(current)));
    return json(row, 200, { "Cache-Control": "private, no-store" });
}

function adminCultivationRecords(url: URL, session: SessionPayload, kind: string) {
    requireAdmin(session);
    const { page, pageSize } = readPagination(url);
    const service = requireCultivation();
    const user = url.searchParams.get("userId");
    const filters = {
        days: Number(url.searchParams.get("days")),
        result: url.searchParams.get("result") || "",
        keyword: url.searchParams.get("keyword")?.slice(0, 128),
        model: url.searchParams.get("model") || undefined,
    };
    const headers = { "Cache-Control": "private, no-store" };
    switch (kind) {
        case "usage": return json(service.listGenerationUsage(user, page, pageSize, filters), 200, headers);
        case "wallet": return json(service.listWalletLedger(user, page, pageSize, filters), 200, headers);
        case "ledger": return json(service.listLedger(user, page, pageSize, filters), 200, headers);
        case "breakthroughs": return json(service.listBreakthroughs(user, page, pageSize, filters), 200, headers);
        case "login-logs": return json(service.listLoginLogs(page, pageSize, user, filters), 200, headers);
        case "audit-logs": {
            const logs = service.listAuditLogs(page, pageSize, user, filters);
            return json({ ...logs, items: logs.items.map(auditSummary) }, 200, headers);
        }
        default: throw new HttpError(404, "记录类型不存在");
    }
}

function requireCultivation() {
    if (!cultivation) throw new HttpError(503, "SQLite 迁移尚未完成，修炼系统暂不可用");
    return cultivation;
}

function requireAnnouncements() {
    if (!announcements) throw new HttpError(503, "SQLite 迁移尚未完成，公告系统暂不可用");
    return announcements;
}

function readPagination(url: URL) {
    return {
        page: Math.max(1, Math.floor(Number(url.searchParams.get("page")) || 1)),
        pageSize: Math.max(1, Math.min(50, Math.floor(Number(url.searchParams.get("pageSize")) || 20))),
    };
}

function listChannels(session: SessionPayload) {
    void session;
    return json({
        items: listPlatformChannels(state).map(platformChannelPublicRecord),
    });
}

function modelDefaults() {
    return json({ image: loadPlatformImageDefault(appDatabase, state) }, 200, { "Cache-Control": "no-store" });
}

async function updateImageModelDefault(request: Request, session: SessionPayload) {
    requireAdmin(session);
    const body = await readJson<unknown>(request, 4 * 1024);
    let target: { channelId: string; model: string };
    try {
        target = normalizePlatformImageDefaultTarget(body);
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "默认生图模型配置无效");
    }
    assertPlatformModelAllowed(target.channelId, target.model, "image");
    if (!platformImageDefaultAvailable(state, target)) throw new HttpError(403, "请选择后台已开放的生图模型");
    try {
        return json({ image: savePlatformImageDefault(appDatabase, target) }, 200, { "Cache-Control": "no-store" });
    } catch (error) {
        if (error instanceof RangeError) throw new HttpError(409, error.message);
        throw error;
    }
}

async function saveChannel(request: Request, session: SessionPayload, id: string) {
    requireAdmin(session);
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(id) || ["__proto__", "prototype", "constructor"].includes(id.toLowerCase())) throw new HttpError(400, "渠道 ID 无效");
    const body = await readJson<{
        name?: string;
        baseUrl?: string;
        apiFormat?: ProviderProtocol;
        apiKey?: string;
        models?: unknown;
        sortOrder?: unknown;
    }>(request);
    const baseUrl = String(body.baseUrl || "").trim();
    try {
        const parsed = assertAllowedUpstreamUrl(baseUrl);
        if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("渠道地址不能包含账号、密码、查询参数或片段");
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "渠道地址无效");
    }
    const apiFormat: ProviderProtocol = body.apiFormat === "gemini" ? "gemini" : "openai";
    const adminUserId = state.auth.adminUserId;
    if (!adminUserId) throw new HttpError(409, "Platform administrator is not configured");
    const key = platformChannelKey(adminUserId, id);
    const existing = state.channels[key];
    const currentChannels = listPlatformChannels(state);
    const fallbackSortOrder = existing?.sortOrder ?? (existing ? Math.max(0, currentChannels.findIndex((channel) => channel.id === id)) : currentChannels.length);
    const plaintext = String(body.apiKey || "").trim();
    if (!plaintext && !existing) throw new HttpError(400, "首次保存渠道时必须填写 API Key");
    const models = body.models === undefined ? existing?.models || [] : normalizeChannelModels(body.models);
    const promptOptimizationModel = models.some((model) => model.name === existing?.promptOptimizationModel && model.capability === "text") ? existing?.promptOptimizationModel : undefined;
    state.channels[key] = {
        id,
        userId: adminUserId,
        name: normalizeShortText(body.name || existing?.name || "未命名渠道", 80, "渠道名称"),
        sortOrder: normalizeChannelSortOrder(body.sortOrder, fallbackSortOrder),
        promptOptimizationModel,
        baseUrl,
        apiFormat,
        apiKey: plaintext ? encryptSecret(plaintext, encryptionSecret) : existing.apiKey,
        models,
        updatedAt: Date.now(),
    };
    writeState();
    return json({ ok: true, channel: platformChannelPublicRecord({ ...state.channels[key], models: platformChannelModels(state, id) }) });
}

async function testChannel(request: Request, session: SessionPayload, id: string) {
    requireAdmin(session);
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(id) || ["__proto__", "prototype", "constructor"].includes(id.toLowerCase())) throw new HttpError(400, "渠道 ID 无效");
    const body = await readJson<{ baseUrl?: unknown; apiFormat?: unknown; apiKey?: unknown }>(request);
    const existing = resolvePlatformChannel(state, id);
    const baseUrl = String(body.baseUrl || existing?.baseUrl || "").trim();
    try {
        const parsed = assertAllowedUpstreamUrl(baseUrl);
        if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("渠道地址不能包含账号、密码、查询参数或片段");
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "渠道地址无效");
    }
    const apiFormat: ProviderProtocol = body.apiFormat === "gemini" ? "gemini" : "openai";
    const apiKey = String(body.apiKey || "").trim() || (existing ? decryptChannelApiKey(existing) : "");
    if (!apiKey) throw new HttpError(400, "请填写 API Key 后再测试连接");

    try {
        const headers = new Headers(apiFormat === "gemini" ? { "x-goog-api-key": apiKey } : { Authorization: `Bearer ${apiKey}` });
        const response = await upstreamFetch(buildUpstreamUrl(baseUrl, apiFormat, "/models"), { method: "GET", headers, signal: request.signal }, true, 20_000);
        const payload = await parseUpstreamJson(response);
        const models = upstreamModelNames(payload);
        return json({ ok: true, modelCount: models.length, models });
    } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(502, error instanceof Error ? error.message : "渠道连接失败");
    }
}

function upstreamModelNames(payload: unknown) {
    const source = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const records = Array.isArray(source.data) ? source.data : Array.isArray(source.models) ? source.models : [];
    return Array.from(
        new Set(
            records
                .slice(0, 2_000)
                .map((item) => {
                    if (typeof item === "string") return item;
                    if (!item || typeof item !== "object") return "";
                    const record = item as Record<string, unknown>;
                    return String(record.id || record.name || "").replace(/^models\//, "");
                })
                .map((name) => name.trim().slice(0, 200))
                .filter((name) => Boolean(name) && !/\p{C}/u.test(name)),
        ),
    ).sort((left, right) => left.localeCompare(right));
}

async function reorderChannels(request: Request, session: SessionPayload) {
    requireAdmin(session);
    const body = await readJson<{ channelIds?: unknown }>(request);
    if (!Array.isArray(body.channelIds) || body.channelIds.length > 200) throw new HttpError(400, "渠道排序无效");

    const channelIds = body.channelIds.map((value) => String(value));
    const uniqueIds = new Set(channelIds);
    if (uniqueIds.size !== channelIds.length || channelIds.some((id) => !/^[A-Za-z0-9._-]{1,128}$/.test(id))) throw new HttpError(400, "渠道排序无效");

    const adminUserId = state.auth.adminUserId;
    if (!adminUserId) throw new HttpError(409, "Platform administrator is not configured");
    const existing = listPlatformChannels(state).map((channel) => channel.id);
    if (channelIds.length !== existing.length || existing.some((id) => !uniqueIds.has(id))) throw new HttpError(409, "渠道列表已变化，请刷新后重试");

    const updatedAt = Date.now();
    channelIds.forEach((id, sortOrder) => {
        const channel = state.channels[platformChannelKey(adminUserId, id)];
        if (!channel) throw new HttpError(409, "渠道列表已变化，请刷新后重试");
        channel.sortOrder = sortOrder;
        channel.updatedAt = updatedAt;
    });
    writeState();
    return json({ ok: true });
}

function deleteChannel(session: SessionPayload, id: string) {
    requireAdmin(session);
    const adminUserId = state.auth.adminUserId;
    if (adminUserId) delete state.channels[platformChannelKey(adminUserId, id)];
    writeState();
    return new Response(null, { status: 204 });
}

function adminPromptOptimizationConfiguration(session: SessionPayload) {
    requireAdmin(session);
    return json(promptOptimizationConfigurationPayload());
}

async function adminUpdatePromptOptimizationConfiguration(request: Request, session: SessionPayload) {
    requireAdmin(session);
    if (PROMPT_OPTIMIZE_ENV_LOCKED) throw new HttpError(409, "提示词优化模型已由服务器环境变量锁定");
    const body = await readJson<{ channelId?: unknown; model?: unknown }>(request);
    const channelId = String(body.channelId || "").trim();
    const model = String(body.model || "").trim();
    if (Boolean(channelId) !== Boolean(model)) throw new HttpError(400, "提示词优化渠道和模型必须同时选择");
    if (channelId && !/^[A-Za-z0-9._-]{1,128}$/.test(channelId)) throw new HttpError(400, "提示词优化渠道无效");
    if (model && (model.length > 256 || /\p{C}/u.test(model))) throw new HttpError(400, "提示词优化模型无效");

    const target = channelId && model ? { channelId, model } : null;
    if (!setPlatformPromptOptimizationTarget(state, target)) throw new HttpError(400, "请选择后台已开放的文本模型");
    writeState();
    console.info(
        JSON.stringify({
            event: "prompt_optimizer_configuration_updated",
            adminUserId: session.userId,
            channelId: target?.channelId || "",
            model: target?.model || "",
        }),
    );
    return json(promptOptimizationConfigurationPayload());
}

function promptOptimizationConfigurationPayload() {
    return {
        configured: platformPromptOptimizationTarget(state),
        effective: resolvePromptOptimizationTarget(listPlatformChannels(state), promptOptimizationPreferredTarget()),
        lockedByEnvironment: PROMPT_OPTIMIZE_ENV_LOCKED,
    };
}

function promptOptimizationPreferredTarget() {
    if (PROMPT_OPTIMIZE_ENV_LOCKED) {
        return { channelId: PROMPT_OPTIMIZE_CHANNEL_ID, model: PROMPT_OPTIMIZE_MODEL };
    }
    return platformPromptOptimizationTarget(state) || {};
}

function listPromptSources(session: SessionPayload) {
    const includeScript = Boolean(state.users[session.userId]?.admin);
    return json({
        items: loadManagedPromptSources(appDatabase).map((source) => publicPromptSource(source, includeScript)),
        builtInSources: loadBuiltInPromptSources(appDatabase).map((source) => publicPromptSource(source, false)),
    }, 200, { "Cache-Control": "private, no-store" });
}

function enabledPromptSourceIds() {
    return loadAvailablePromptSources(appDatabase).filter((source) => source.enabled).map((source) => source.id);
}

function loadPromptSourceItems(source: ManagedPromptSource, signal?: AbortSignal) {
    return isReservedPromptSourceId(source.id)
        ? runBuiltInPromptSource(source.id, signal)
        : runPromptSourceScript(source.script, signal);
}

async function runPromptSourceItems(request: Request, sourceId: string) {
    const source = loadAvailablePromptSources(appDatabase).find((item) => item.id === sourceId && item.enabled);
    if (!source) throw new HttpError(404, "提示词来源不存在或已停用");
    const signature = createHash("sha256").update(`${source.name}\n${source.githubUrl}\n${source.script}`).digest("hex");
    const cached = promptSourceRuntimeCache.get(source.id);
    const headers = { "Cache-Control": "private, no-store" };
    const now = Date.now();
    if (cached?.signature === signature && cached.items.length && cached.expiresAt > now) {
        return json({ sourceId: source.id, items: cached.items, cached: true }, 200, { ...headers, "X-Prompt-Cache": "hit" });
    }
    const entry = cached?.signature === signature ? cached : { signature, items: [], expiresAt: 0, staleUntil: 0 };
    const inFlight = entry.inFlight;
    const task = inFlight ?? loadPromptSourceItems(source).then((items) => {
        entry.items = items;
        entry.expiresAt = Date.now() + PROMPT_SOURCE_CACHE_TTL_MS;
        entry.staleUntil = Date.now() + PROMPT_SOURCE_STALE_MS;
        return items;
    }).finally(() => delete entry.inFlight);
    entry.inFlight = task;
    promptSourceRuntimeCache.set(source.id, entry);
    let items: ServerPromptSourceItem[];
    try {
        items = await awaitWithRequestAbort(task, request.signal);
    } catch (error) {
        if (request.signal.aborted) throw error;
        if (promptSourceRuntimeCache.get(source.id) === entry && entry.items.length && entry.staleUntil > Date.now()) {
            return json({ sourceId: source.id, items: entry.items, cached: true, stale: true }, 200, { ...headers, "X-Prompt-Cache": "stale" });
        }
        throw new HttpError(502, error instanceof Error ? error.message : "提示词来源执行失败");
    }
    if (promptSourceRuntimeCache.get(source.id) !== entry) throw new HttpError(409, "提示词来源已更新，请重新读取");
    return json({ sourceId: source.id, items, cached: false }, 200, { ...headers, "X-Prompt-Cache": inFlight ? "coalesced" : "miss" });
}

function awaitWithRequestAbort<T>(task: Promise<T>, signal: AbortSignal) {
    if (signal.aborted) return Promise.reject(signal.reason || new DOMException("请求已取消", "AbortError"));
    return new Promise<T>((resolve, reject) => {
        const cleanup = () => signal.removeEventListener("abort", onAbort);
        const onAbort = () => {
            cleanup();
            reject(signal.reason || new DOMException("请求已取消", "AbortError"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        void task.then(
            (value) => {
                cleanup();
                resolve(value);
            },
            (error) => {
                cleanup();
                reject(error);
            },
        );
    });
}

function listPromptIndex(url: URL) {
    const database = appDatabase.raw;
    if (!database) return json({ items: [], tags: [], categories: [], total: 0, page: 1, pageSize: 20, indexed: false });
    const order = url.searchParams.get("order");
    const media = url.searchParams.get("media");
    return json(queryPromptIndex(database, {
        order: order === "asc" || order === "desc" || order === "relevance" ? order : undefined,
        media: media === "image" || media === "video" ? media : undefined,
        enabledSourceIds: enabledPromptSourceIds(),
        keyword: url.searchParams.get("keyword") || "",
        sourceId: url.searchParams.get("sourceId") || "",
        category: url.searchParams.get("category") || "",
        tags: url.searchParams.getAll("tag"),
        page: Number(url.searchParams.get("page") || 1),
        pageSize: Number(url.searchParams.get("pageSize") || 20),
    }), 200, { "Cache-Control": "private, no-store" });
}

function getRefreshSources(sourceId: string) {
    const sources = loadAvailablePromptSources(appDatabase);
    if (!sourceId) return sources.filter((source) => source.enabled);
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new HttpError(404, "提示词来源不存在");
    if (!source.enabled) throw new HttpError(409, "提示词来源已停用，请先启用");
    return [source];
}

async function refreshPromptIndexes(request: Request, session: SessionPayload) {
    requireAdmin(session);
    if (!promptIndexRefresher) throw new HttpError(503, "提示词索引数据库暂不可用");
    const body = await readJson<{ sourceId?: unknown }>(request, 1024);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "提示词来源参数无效");
    const sourceId = body.sourceId;
    if (sourceId !== undefined && (typeof sourceId !== "string" || !/^[A-Za-z0-9_-]{1,96}$/.test(sourceId))) {
        throw new HttpError(400, "提示词来源 ID 无效");
    }
    const results = await Promise.all(getRefreshSources(sourceId ?? "").map(promptIndexRefresher.refresh));
    return json({ results }, 200, { "Cache-Control": "no-store" });
}

// Older clients use PUT. Refresh from the configured source so partial browser payloads cannot replace the index.
async function savePromptIndex(request: Request, session: SessionPayload) {
    requireAdmin(session);
    if (!promptIndexRefresher) throw new HttpError(503, "提示词索引数据库暂不可用");
    const body = await readJson<{ sourceId?: unknown }>(request, 8 * 1024 * 1024);
    const sourceId = String(body?.sourceId || "").trim();
    if (!sourceId) throw new HttpError(400, "提示词来源 ID 不能为空");
    const result = await promptIndexRefresher.refresh(getRefreshSources(sourceId)[0]);
    if (!result.success) throw new HttpError(502, result.lastError);
    return json({ sourceId, count: result.count });
}

function listPromptIndexStatus(session: SessionPayload) {
    requireAdmin(session);
    const database = appDatabase.raw;
    if (!database) throw new HttpError(503, "提示词索引数据库暂不可用");
    const indexed = new Map(promptIndexStatuses(database).map((status) => [status.sourceId, status]));
    const items = loadAvailablePromptSources(appDatabase).map(({ id }) => ({
        sourceId: id,
        count: 0,
        lastSuccessAt: "",
        lastError: "",
        ...indexed.get(id),
        refreshing: promptIndexRefresher?.isRefreshing(id) ?? false,
    }));
    return json({ items }, 200, { "Cache-Control": "no-store" });
}

async function warmMissingPromptIndexes() {
    if (!appDatabase.raw || !promptIndexRefresher) return;
    const indexed = new Set(promptIndexStatuses(appDatabase.raw).filter((source) => source.lastSuccessAt).map((source) => source.sourceId));
    const sources = getRefreshSources("").filter((source) => !indexed.has(source.id));
    await Promise.allSettled(sources.map(promptIndexRefresher.refresh));
}

async function savePromptSource(request: Request, session: SessionPayload, id: string) {
    requireAdmin(session);
    const body = await readJson<Record<string, unknown>>(request);
    let source: ManagedPromptSource;
    const builtIn = loadBuiltInPromptSources(appDatabase).find((item) => item.id === id);
    if (builtIn) {
        if (typeof body?.enabled !== "boolean" || (body.id !== undefined && body.id !== id)) throw new HttpError(400, "提示词来源状态无效");
        source = { ...builtIn, enabled: body.enabled };
        saveBuiltInPromptSourceEnabled(appDatabase, id, source.enabled);
    } else {
        try {
            source = normalizeManagedPromptSource(body, id);
        } catch (error) {
            throw new HttpError(400, error instanceof Error ? error.message : "提示词来源配置无效");
        }
        const sources = loadManagedPromptSources(appDatabase).filter((item) => item.id !== id);
        if (sources.length >= MAX_MANAGED_PROMPT_SOURCES) throw new HttpError(409, "自定义提示词来源已达到上限");
        saveManagedPromptSources(appDatabase, [...sources, source]);
    }
    promptIndexRefresher?.invalidate(source.id);
    promptSourceRuntimeCache.delete(source.id);
    if (source.enabled) void promptIndexRefresher?.refresh(source).catch((error: unknown) => {
        console.warn(JSON.stringify({ event: "prompt_source_refresh_failed", sourceId: source.id, message: String(error) }));
    });
    console.info(JSON.stringify({ event: "prompt_source_updated", adminUserId: session.userId, sourceId: source.id }));
    return json({ ok: true, source: publicPromptSource(source) });
}

function deletePromptSource(session: SessionPayload, id: string) {
    requireAdmin(session);
    if (isReservedPromptSourceId(id)) throw new HttpError(400, "内置提示词来源只能停用");
    const sources = loadManagedPromptSources(appDatabase);
    saveManagedPromptSources(appDatabase, sources.filter((item) => item.id !== id));
    promptIndexRefresher?.invalidate(id);
    promptSourceRuntimeCache.delete(id);
    const database = appDatabase.raw;
    if (database) {
        database.transaction(() => {
            database.query("DELETE FROM prompt_index WHERE source_id = ?").run(id);
            database.query("DELETE FROM prompt_index_status WHERE source_id = ?").run(id);
        })();
    }
    console.info(JSON.stringify({ event: "prompt_source_deleted", adminUserId: session.userId, sourceId: id }));
    return new Response(null, { status: 204 });
}

function publicPromptSource(source: ManagedPromptSource, includeScript = true) {
    return { ...source, script: includeScript ? source.script : "", trusted: true as const };
}

async function optimizeImagePrompt(request: Request, session: SessionPayload, requestId: string) {
    let input;
    try {
        input = normalizePromptOptimizationInput(await readJson<unknown>(request, MAX_PROMPT_OPTIMIZE_JSON_BYTES));
    } catch (error) {
        if (error instanceof PromptOptimizationInputError) throw new HttpError(400, error.message);
        throw error;
    }

    const target = resolvePromptOptimizationTarget(listPlatformChannels(state), promptOptimizationPreferredTarget());
    if (!target) throw new HttpError(503, "管理员尚未配置可用的提示词优化模型");

    const channel = platformChannel(target.channelId);
    assertPlatformModelAllowed(target.channelId, target.model, "text");
    const apiKey = decryptChannelApiKey(channel);
    const messages = buildImagePromptOptimizationMessages(input);
    const startedAt = Date.now();
    let response: Response | undefined;
    let payload: unknown;

    try {
        if (channel.apiFormat === "gemini") {
            const model = target.model.replace(/^models\//, "");
            response = await upstreamFetch(
                buildUpstreamUrl(channel.baseUrl, "gemini", `/models/${encodeURIComponent(model)}:generateContent`),
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-goog-api-key": apiKey,
                        "Idempotency-Key": upstreamIdempotencyKey(requestId),
                    },
                    body: JSON.stringify(buildGeminiPromptOptimizationBody(messages)),
                    signal: request.signal,
                },
                false,
                PROMPT_OPTIMIZE_TIMEOUT_MS,
            );
        } else {
            response = await upstreamFetch(
                buildUpstreamUrl(channel.baseUrl, "openai", "/responses"),
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${apiKey}`,
                        "Idempotency-Key": upstreamIdempotencyKey(requestId),
                    },
                    body: JSON.stringify(buildOpenAiResponsesPromptOptimizationBody(target.model, messages)),
                    signal: request.signal,
                },
                false,
                PROMPT_OPTIMIZE_TIMEOUT_MS,
            );
            if ([404, 405, 501].includes(response.status)) {
                await response.body?.cancel();
                response = await upstreamFetch(
                    buildUpstreamUrl(channel.baseUrl, "openai", "/chat/completions"),
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${apiKey}`,
                            "Idempotency-Key": upstreamIdempotencyKey(requestId, 1),
                        },
                        body: JSON.stringify(buildOpenAiPromptOptimizationBody(target.model, messages)),
                        signal: request.signal,
                    },
                    false,
                    PROMPT_OPTIMIZE_TIMEOUT_MS,
                );
            }
        }
        payload = await parseUpstreamJson(response, {
            maxBytes: MAX_PROMPT_OPTIMIZE_RESPONSE_BYTES,
            tooLargeMessage: "提示词优化响应过大",
        });
    } catch (error) {
        if (request.signal.aborted) throw error;
        if (error instanceof HttpError && error.status === 504) throw new HttpError(504, "提示词优化响应超时，原提示词未受影响");
        throw new HttpError(502, promptOptimizationFailureMessage(response?.status, error));
    }

    let optimized: string;
    try {
        optimized = cleanOptimizedPrompt(extractPromptOptimizationText(payload));
    } catch (error) {
        throw new HttpError(502, error instanceof Error ? error.message : "文本模型未返回可用的优化结果");
    }

    console.info(
        JSON.stringify({
            event: "prompt_optimized",
            requestId,
            userId: session.userId,
            channelId: target.channelId,
            model: target.model,
            inputCharacters: input.prompt.length,
            outputCharacters: optimized.length,
            durationMs: Date.now() - startedAt,
        }),
    );
    return json({ optimized }, 200, { "Cache-Control": "no-store" });
}

function promptOptimizationFailureMessage(status: number | undefined, error: unknown) {
    if (status === 401 || status === 403) return "提示词优化渠道鉴权失败，请联系管理员检查文本模型配置";
    if (status === 404 || status === 405 || status === 501) return "当前文本渠道不支持提示词优化接口，请联系管理员更换文本模型";
    if (status === 429) return "提示词优化渠道繁忙或额度不足，请稍后重试";
    if (status && status >= 500) return `提示词优化上游服务暂不可用（${status}），请稍后重试`;
    const detail = error instanceof Error ? error.message.replace(/\s+/g, " ").trim().slice(0, 180) : "";
    return detail ? `提示词优化暂不可用：${detail}` : "提示词优化暂不可用，请稍后重试";
}

function requireChat() {
    if (!chat) throw new HttpError(503, "SQLite 迁移尚未完成，问道台暂不可用");
    return chat;
}

function defaultChatTextModel() {
    const target = resolvePromptOptimizationTarget(listPlatformChannels(state), promptOptimizationPreferredTarget());
    if (target) return target;
    throw new HttpError(503, "管理员尚未配置可用的问道台文本模型");
}

function listChatConversations(session: SessionPayload) {
    return json({ items: requireChat().listConversations(session.userId) }, 200, { "Cache-Control": "no-store" });
}

function listChatMemories(session: SessionPayload) {
    return json({ items: requireChat().listMemories(session.userId) }, 200, { "Cache-Control": "no-store" });
}

async function createChatMemory(request: Request, session: SessionPayload) {
    const memory = requireChat().createMemory(session.userId, await readJson<unknown>(request, 16 * 1024));
    return json({ memory }, 201, { "Cache-Control": "no-store" });
}

async function updateChatMemory(request: Request, session: SessionPayload, memoryId: string) {
    const memory = requireChat().updateMemory(session.userId, memoryId, await readJson<unknown>(request, 16 * 1024));
    if (!memory) throw new HttpError(404, "记忆不存在");
    return json({ memory }, 200, { "Cache-Control": "no-store" });
}

function deleteChatMemory(session: SessionPayload, memoryId: string) {
    if (!requireChat().deleteMemory(session.userId, memoryId)) throw new HttpError(404, "记忆不存在");
    return new Response(null, { status: 204 });
}

function requireDouQiLife() {
    if (!douQiLife) throw new HttpError(503, "SQLite 迁移尚未完成，斗气人生暂不可用");
    return douQiLife;
}

function listDouQiLifeSessions(session: SessionPayload) {
    return json({ items: requireDouQiLife().listSessions(session.userId) }, 200, { "Cache-Control": "no-store" });
}

async function createDouQiLifeSession(request: Request, session: SessionPayload) {
    const input = await readJson<Record<string, unknown>>(request, 16 * 1024);
    return json({ session: requireDouQiLife().createSession(session.userId, input) }, 201, { "Cache-Control": "no-store" });
}

function getDouQiLifeSession(session: SessionPayload, sessionId: string) {
    const detail = requireDouQiLife().getSessionWithHistory(session.userId, sessionId);
    if (!detail) throw new HttpError(404, "人生不存在");
    return json(detail, 200, { "Cache-Control": "no-store" });
}

function deleteDouQiLifeSession(session: SessionPayload, sessionId: string) {
    if (!requireDouQiLife().deleteSession(session.userId, sessionId)) throw new HttpError(404, "人生不存在");
    return new Response(null, { status: 204 });
}

function listDouQiLifeSaves(url: URL, session: SessionPayload) {
    return json({ items: requireDouQiLife().listSaves(session.userId, url.searchParams.get("sessionId") || undefined) }, 200, { "Cache-Control": "no-store" });
}

async function saveDouQiLifeSession(request: Request, session: SessionPayload) {
    const input = await readJson<{ sessionId?: unknown; title?: unknown }>(request, 8 * 1024);
    return json({ save: requireDouQiLife().saveSession(session.userId, String(input.sessionId || ""), input.title) }, 201, { "Cache-Control": "no-store" });
}

function getDouQiLifeSave(session: SessionPayload, saveId: string) {
    return json(requireDouQiLife().getSavePreview(session.userId, saveId), 200, { "Cache-Control": "no-store" });
}

async function renameDouQiLifeSave(request: Request, session: SessionPayload, saveId: string) {
    const input = await readJson<{ title?: unknown }>(request, 8 * 1024);
    return json({ save: requireDouQiLife().renameSave(session.userId, saveId, input.title) }, 200, { "Cache-Control": "no-store" });
}

function restoreDouQiLifeSave(session: SessionPayload, saveId: string) {
    return json({ session: requireDouQiLife().restoreSave(session.userId, saveId) }, 201, { "Cache-Control": "no-store" });
}

function deleteDouQiLifeSave(session: SessionPayload, saveId: string) {
    if (!requireDouQiLife().deleteSave(session.userId, saveId)) throw new HttpError(404, "存档不存在");
    return new Response(null, { status: 204 });
}

async function sendDouQiLifeTurn(request: Request, session: SessionPayload, sessionId: string, requestId: string) {
    const input = await readJson<{ action?: unknown }>(request, 12 * 1024);
    const service = requireDouQiLife();
    const action = String(input.action || "").trim();
    const started = service.beginTurn(session.userId, sessionId, action);
    try {
        const target = defaultChatTextModel();
        assertPlatformModelAllowed(target.channelId, target.model, "text");
        const channel = platformChannel(target.channelId);
        const apiKey = decryptChannelApiKey(channel);
        const context = service.context(session.userId, sessionId);
        const messages: ChatProtocolMessage[] = [{
            role: "user",
            content: buildDouQiLifeTurnPrompt(context.state, context.messages, action, started.resolution?.state),
            images: [],
        }];
        return new Response(streamDouQiLifeTurn({
            openUpstream: (signal) => openDouQiLifeUpstream(channel, apiKey, target.model, messages, signal, requestId),
            service,
            userId: session.userId,
            sessionId,
            started,
            action,
            signal: request.signal,
            onComplete: () => console.info(JSON.stringify({ event: "douqi_life_completed", requestId, userId: session.userId, sessionId })),
        }), { headers: chatStreamHeaders() });
    } catch (error) {
        service.failTurn(session.userId, sessionId, started.worldMessage.id, error instanceof Error ? error.message : "世界回应暂未完成");
        throw error;
    }
}

async function openDouQiLifeUpstream(channel: ChannelRecord, apiKey: string, model: string, messages: ChatProtocolMessage[], signal: AbortSignal, requestId: string) {
    if (channel.apiFormat === "gemini") {
        const response = await upstreamFetch(
            buildUpstreamUrl(channel.baseUrl, "gemini", `/models/${encodeURIComponent(model.replace(/^models\//, ""))}:streamGenerateContent`) + "?alt=sse",
            { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey, "Idempotency-Key": upstreamIdempotencyKey(requestId), Accept: "text/event-stream" }, body: JSON.stringify(buildGeminiChatBody(DOU_QI_LIFE_SYSTEM_PROMPT, messages)), signal },
            false,
            CHAT_TIMEOUT_MS,
        );
        return readChatUpstream(response, "gemini");
    }
    let response = await upstreamFetch(
        buildUpstreamUrl(channel.baseUrl, "openai", "/responses"),
        { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Idempotency-Key": upstreamIdempotencyKey(requestId), Accept: "text/event-stream" }, body: JSON.stringify(buildOpenAiResponsesChatBody(model, DOU_QI_LIFE_SYSTEM_PROMPT, messages)), signal },
        false,
        CHAT_TIMEOUT_MS,
    );
    let protocol: ChatProtocol = "responses";
    if ([404, 405, 501].includes(response.status)) {
        await response.body?.cancel();
        protocol = "chat-completions";
        response = await upstreamFetch(
            buildUpstreamUrl(channel.baseUrl, "openai", "/chat/completions"),
            { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Idempotency-Key": upstreamIdempotencyKey(requestId, 1), Accept: "text/event-stream" }, body: JSON.stringify(buildOpenAiChatCompletionBody(model, DOU_QI_LIFE_SYSTEM_PROMPT, messages)), signal },
            false,
            CHAT_TIMEOUT_MS,
        );
    }
    return readChatUpstream(response, protocol);
}

function chatUsage(session: SessionPayload) {
    return json({ usage: requireChat().getChatUsage(session.userId) }, 200, { "Cache-Control": "no-store" });
}

async function createChatConversation(request: Request, session: SessionPayload) {
    const input = await readJson<{ title?: unknown; presetId?: unknown }>(request, 8 * 1024);
    return json({ conversation: requireChat().createConversation(session.userId, { title: input.title, presetId: input.presetId }) }, 201, { "Cache-Control": "no-store" });
}

async function importChatConversation(request: Request, session: SessionPayload) {
    const input = await readJson<unknown>(request, MAX_CHAT_IMPORT_JSON_BYTES);
    const imported = requireChat().importConversation(session.userId, input);
    return json(
        {
            conversation: imported.conversation,
            messages: imported.messages.map((message) => publicChatMessage(session.userId, message)),
            skippedAttachmentCount: imported.skippedAttachmentCount,
        },
        201,
        { "Cache-Control": "no-store" },
    );
}

async function updateChatConversation(request: Request, session: SessionPayload, conversationId: string) {
    const input = await readJson<{ presetId?: unknown }>(request, 8 * 1024);
    return json(
        { conversation: requireChat().updateConversationPreset(session.userId, conversationId, input.presetId) },
        200,
        { "Cache-Control": "no-store" },
    );
}

function getChatConversation(session: SessionPayload, conversationId: string, query: URLSearchParams) {
    const detail = requireChat().getConversationPage(session.userId, conversationId, {
        ...(query.has("before") ? { before: query.get("before")! } : {}),
        ...(query.has("limit") ? { limit: Number(query.get("limit")) } : {}),
    });
    if (!detail) throw new HttpError(404, "对话不存在");
    return json(
        {
            conversation: detail.conversation,
            messages: detail.messages.map((message) => publicChatMessage(session.userId, message)),
            hasMore: detail.hasMore,
            nextBefore: detail.nextBefore,
        },
        200,
        { "Cache-Control": "no-store" },
    );
}

function getChatTurn(session: SessionPayload, conversationId: string, clientMessageId: string) {
    const turn = requireChat().getTurn(session.userId, conversationId, clientMessageId);
    return json({
        turn: turn ? {
            conversation: turn.conversation,
            userMessage: publicChatMessage(session.userId, turn.userMessage),
            assistantMessage: publicChatMessage(session.userId, turn.assistantMessage),
        } : null,
    }, 200, { "Cache-Control": "no-store" });
}

function exportChatConversation(session: SessionPayload, conversationId: string) {
    const detail = requireChat().getConversationWithMessages(session.userId, conversationId);
    if (!detail) throw new HttpError(404, "对话不存在");
    return json({ format: "infinite-canvas.chat", version: 1, exportedAt: new Date().toISOString(), ...detail }, 200, { "Cache-Control": "no-store" });
}

function deleteChatConversation(session: SessionPayload, conversationId: string) {
    cancelActiveChatTasks(session.userId, conversationId);
    if (!requireChat().deleteConversation(session.userId, conversationId)) throw new HttpError(404, "对话不存在");
    return new Response(null, { status: 204 });
}

function truncateChatMessages(session: SessionPayload, conversationId: string, messageId: string) {
    cancelActiveChatTasks(session.userId, conversationId);
    const detail = requireChat().deleteMessagesFrom(session.userId, conversationId, messageId);
    return json(
        {
            conversation: detail.conversation,
            messages: detail.messages.map((message) => publicChatMessage(session.userId, message)),
        },
        200,
        { "Cache-Control": "no-store" },
    );
}

function userPreferences(session: SessionPayload) {
    const storedSystemPrompt = appDatabase.loadUserPreference(session.userId, USER_SYSTEM_PROMPT_KEY);
    const storedChatPresetId = appDatabase.loadUserPreference(session.userId, USER_CHAT_PRESET_KEY);
    const storedChatPersona = appDatabase.loadUserPreference(session.userId, USER_CHAT_PERSONA_KEY);
    const storedCanvasImageToolbar = appDatabase.loadUserPreference(session.userId, USER_CANVAS_IMAGE_TOOLBAR_KEY);
    const storedGenerationPreferences = appDatabase.loadUserPreference(session.userId, USER_GENERATION_PREFERENCES_KEY);
    const chatPresetId = readStoredUserChatPresetId(storedChatPresetId);
    const chatPersona = readStoredUserChatPersona(storedChatPersona) || "";
    const canvasImageToolbar = readStoredUserCanvasImageToolbar(storedCanvasImageToolbar);
    const generationPreferences = readStoredUserGenerationPreferences(storedGenerationPreferences);
    return json(
        {
            systemPrompt: readStoredUserSystemPrompt(storedSystemPrompt) || "",
            systemPromptConfigured: typeof storedSystemPrompt === "string",
            chatPresetId: chatPresetId || defaultUserChatPresetId(),
            chatPresetConfigured: Boolean(chatPresetId),
            chatPersona,
            chatPersonaConfigured: typeof storedChatPersona === "string" && chatPersona.length > 0,
            canvasImageToolbar,
            canvasImageToolbarConfigured: Boolean(canvasImageToolbar),
            generationPreferences,
            generationPreferencesConfigured: Boolean(generationPreferences),
        },
        200,
        { "Cache-Control": "no-store" },
    );
}

async function updateUserPreferences(request: Request, session: SessionPayload) {
    const body = await readJson<{ systemPrompt?: unknown; chatPresetId?: unknown; chatPersona?: unknown; canvasImageToolbar?: unknown; generationPreferences?: unknown }>(request, 64 * 1024);
    const source = body && typeof body === "object" ? body : {};
    const hasSystemPrompt = Object.prototype.hasOwnProperty.call(source, "systemPrompt");
    const hasChatPresetId = Object.prototype.hasOwnProperty.call(source, "chatPresetId");
    const hasChatPersona = Object.prototype.hasOwnProperty.call(source, "chatPersona");
    const hasCanvasImageToolbar = Object.prototype.hasOwnProperty.call(source, "canvasImageToolbar");
    const hasGenerationPreferences = Object.prototype.hasOwnProperty.call(source, "generationPreferences");
    const storedSystemPrompt = appDatabase.loadUserPreference(session.userId, USER_SYSTEM_PROMPT_KEY);
    const storedChatPresetId = appDatabase.loadUserPreference(session.userId, USER_CHAT_PRESET_KEY);
    const storedChatPersona = appDatabase.loadUserPreference(session.userId, USER_CHAT_PERSONA_KEY);
    const storedCanvasImageToolbar = appDatabase.loadUserPreference(session.userId, USER_CANVAS_IMAGE_TOOLBAR_KEY);
    const storedGenerationPreferences = appDatabase.loadUserPreference(session.userId, USER_GENERATION_PREFERENCES_KEY);
    let systemPrompt = readStoredUserSystemPrompt(storedSystemPrompt) || "";
    let chatPresetId = readStoredUserChatPresetId(storedChatPresetId) || defaultUserChatPresetId();
    let chatPersona = readStoredUserChatPersona(storedChatPersona) || "";
    let canvasImageToolbar = readStoredUserCanvasImageToolbar(storedCanvasImageToolbar);
    let generationPreferences = readStoredUserGenerationPreferences(storedGenerationPreferences);

    try {
        if (hasSystemPrompt) systemPrompt = normalizeUserSystemPrompt(source.systemPrompt);
        if (hasChatPresetId) chatPresetId = normalizeUserChatPresetId(source.chatPresetId);
        if (hasChatPersona) chatPersona = normalizeUserChatPersona(source.chatPersona);
        if (hasCanvasImageToolbar) canvasImageToolbar = normalizeUserCanvasImageToolbar(source.canvasImageToolbar);
        if (hasGenerationPreferences) generationPreferences = normalizeUserGenerationPreferences(source.generationPreferences);
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "用户偏好无效");
    }

    if (hasSystemPrompt) appDatabase.saveUserPreference(session.userId, USER_SYSTEM_PROMPT_KEY, systemPrompt);
    if (hasChatPresetId) appDatabase.saveUserPreference(session.userId, USER_CHAT_PRESET_KEY, chatPresetId);
    if (hasChatPersona) appDatabase.saveUserPreference(session.userId, USER_CHAT_PERSONA_KEY, chatPersona);
    if (hasCanvasImageToolbar) appDatabase.saveUserPreference(session.userId, USER_CANVAS_IMAGE_TOOLBAR_KEY, canvasImageToolbar);
    if (hasGenerationPreferences) appDatabase.saveUserPreference(session.userId, USER_GENERATION_PREFERENCES_KEY, generationPreferences);
    return json(
        {
            systemPrompt,
            systemPromptConfigured: hasSystemPrompt || typeof storedSystemPrompt === "string",
            chatPresetId,
            chatPresetConfigured: hasChatPresetId || Boolean(readStoredUserChatPresetId(storedChatPresetId)),
            chatPersona,
            chatPersonaConfigured: hasChatPersona ? chatPersona.length > 0 : Boolean(readStoredUserChatPersona(storedChatPersona)),
            canvasImageToolbar,
            canvasImageToolbarConfigured: hasCanvasImageToolbar || Boolean(readStoredUserCanvasImageToolbar(storedCanvasImageToolbar)),
            generationPreferences,
            generationPreferencesConfigured: hasGenerationPreferences || Boolean(readStoredUserGenerationPreferences(storedGenerationPreferences)),
        },
        200,
        { "Cache-Control": "no-store" },
    );
}

function requireColorAlchemy() {
    if (!colorAlchemy) throw new HttpError(503, "SQLite 迁移尚未完成，灵彩暂不可用");
    return colorAlchemy;
}

function listColorAlchemyDocuments(session: SessionPayload) {
    const documents = requireColorAlchemy().listDocuments(session.userId);
    return json(
        { items: documents.items.map((document) => publicColorAlchemyDocument(session.userId, document)), deleted: documents.deleted.map(publicColorAlchemyTombstone) },
        200,
        { "Cache-Control": "no-store" },
    );
}

async function saveColorAlchemyDocument(request: Request, session: SessionPayload, documentId: string) {
    const body = await readJson<unknown>(request, 224 * 1024);
    try {
        const result = requireColorAlchemy().saveDocument(session.userId, documentId, body);
        return json(
            result.kind === "deleted"
                ? { deleted: publicColorAlchemyTombstone(result.deleted) }
                : { document: publicColorAlchemyDocument(session.userId, result.document) },
            200,
            { "Cache-Control": "no-store" },
        );
    } catch (error) {
        if (error instanceof ColorAlchemyError) throw new HttpError(error.status, error.message);
        throw error;
    }
}

function deleteColorAlchemyDocument(session: SessionPayload, documentId: string) {
    return json({ deleted: publicColorAlchemyTombstone(requireColorAlchemy().deleteDocument(session.userId, documentId)) }, 200, { "Cache-Control": "no-store" });
}

function publicColorAlchemyTombstone(tombstone: { id: string; deletedAt: number }) {
    return { id: tombstone.id, deletedAt: new Date(tombstone.deletedAt).toISOString() };
}

function publicColorAlchemyDocument(
    userId: string,
    document: Extract<ReturnType<ReturnType<typeof createColorAlchemyService>["saveDocument"]>, { kind: "document" }>['document'],
) {
    const sourceAsset = state.assets[assetKey(userId, document.source.storageKey)];
    const referenceAsset = document.reference ? state.assets[assetKey(userId, document.reference.storageKey)] : undefined;
    return {
        ...document,
        createdAt: new Date(document.createdAt).toISOString(),
        updatedAt: new Date(document.updatedAt).toISOString(),
        source: { ...document.source, url: sourceAsset ? assetUrl(sourceAsset.key, sourceAsset.createdAt) : "" },
        ...(document.reference
            ? { reference: { ...document.reference, url: referenceAsset ? assetUrl(referenceAsset.key, referenceAsset.createdAt) : "" } }
            : {}),
    };
}

async function sendChatMessage(request: Request, session: SessionPayload, conversationId: string, requestId: string) {
    const source = await readJson<Record<string, unknown>>(request, MAX_CHAT_JSON_BYTES);
    const content = String(source.content || "").trim();
    const retryAssistantMessageId = String(source.retryAssistantMessageId || "").trim();
    const editUserMessageId = String(source.editUserMessageId || "").trim();
    const continueAssistantMessageId = String(source.continueAssistantMessageId || "").trim();
    const clientMessageId = String(source.clientMessageId || "").trim();
    const canvasContext = retryAssistantMessageId || continueAssistantMessageId ? undefined : normalizeChatCanvasContext(source.canvasContext);
    if ((retryAssistantMessageId && editUserMessageId) || (continueAssistantMessageId && (retryAssistantMessageId || editUserMessageId))) {
        throw new HttpError(400, "一次只能执行一种消息操作");
    }
    const accepted = clientMessageId ? requireChat().getTurn(session.userId, conversationId, clientMessageId) : null;
    const { channelId, model } = accepted ? accepted.conversation : defaultChatTextModel();
    const attachments = normalizeChatAttachmentInput(source.attachments);
    if (!accepted) {
        if (!continueAssistantMessageId) prepareChatAttachments(session.userId, attachments);
        assertPlatformModelAllowed(channelId, model, "text");
        reserveChatRequest(session.userId);
    }

    const abortController = new AbortController();
    // The upstream task belongs to the server, not to the browser's SSE subscription.
    // A closed tab may cancel the response stream, but it must not cancel a submitted turn.
    const signal = abortController.signal;
    let releasePending = !accepted;
    const release = () => {
        if (!releasePending) return;
        releasePending = false;
        releaseChatRequest(session.userId);
    };

    let turn: ReturnType<ReturnType<typeof createChatService>["beginTurn"]> | ReturnType<ReturnType<typeof createChatService>["beginContinuation"]> | undefined;
    let continuationPrefix = "";
    try {
        turn = continueAssistantMessageId
            ? requireChat().beginContinuation(session.userId, conversationId, continueAssistantMessageId, channelId, model, clientMessageId)
            : requireChat().beginTurn(session.userId, conversationId, {
                content,
                attachments,
                channelId,
                model,
                ...(clientMessageId ? { clientMessageId } : {}),
                ...(canvasContext ? { canvasContext } : {}),
                ...(retryAssistantMessageId ? { retryAssistantMessageId } : {}),
                ...(editUserMessageId ? { editUserMessageId } : {}),
            });
        if (turn.isReplay) {
            release();
            const assistantMessage = publicChatMessage(session.userId, turn.assistantMessage);
            return chatEventResponse([
                ["started", { conversation: turn.conversation, userMessage: publicChatMessage(session.userId, turn.userMessage), assistantMessage }],
                ...(turn.assistantMessage.status === "completed" ? [["done", { conversation: turn.conversation, message: assistantMessage }] as [string, unknown]] : []),
                ...(turn.assistantMessage.status === "failed" ? [["error", { messageId: turn.assistantMessage.id, message: turn.assistantMessage.error || "这次回答暂未完成" }] as [string, unknown]] : []),
            ]);
        }
        activeChatTasks.set(turn.assistantMessage.id, {
            userId: session.userId,
            conversationId,
            controller: abortController,
        });
        continuationPrefix = "contextMessages" in turn ? turn.assistantMessage.content : "";
        const preset = resolveChatPreset(turn.conversation.presetId);
        const preparedAttachments = "contextMessages" in turn ? [] : prepareChatAttachments(session.userId, turn.userMessage.attachments);
        const context = "contextMessages" in turn
            ? (turn.contextMessages as ChatMessage[])
            : requireChat().contextMessages(session.userId, conversationId, 24, MAX_CHAT_CONTEXT_CHARACTERS);
        const canvasAttachments = prepareChatCanvasAttachments(
            session.userId,
            canvasContext,
            Math.max(0, MAX_CHAT_CONTEXT_ATTACHMENT_BYTES - preparedAttachments.reduce((total, attachment) => total + attachment.bytes, 0)),
        );
        const messages = chatProtocolMessages(
            session.userId,
            context,
            "contextMessages" in turn ? "" : turn.userMessage.id,
            preparedAttachments,
            preset,
            canvasContext,
            canvasAttachments,
        );
        if ("contextMessages" in turn) {
            messages.push({ role: "user", content: "请从上一条回答自然中断处继续，保留已有结论，不要重复已经说过的内容。", images: [] });
        }
        const channel = platformChannel(channelId);
        const apiKey = decryptChannelApiKey(channel);
        const chatPersona = readStoredUserChatPersona(appDatabase.loadUserPreference(session.userId, USER_CHAT_PERSONA_KEY)) || "";
        const memoryContext = requireChat().memoryContext(session.userId, conversationId);
        const upstream = await openChatUpstream(channel, apiKey, model, messages, signal, requestId, preset, chatPersona, memoryContext);
        const publicUserMessage = publicChatMessage(session.userId, turn.userMessage);
        const publicAssistantMessage = publicChatMessage(session.userId, turn.assistantMessage);

        if (!upstream.stream) {
            const completed = requireChat().completeAssistant(session.userId, turn.assistantMessage.id, `${continuationPrefix}${upstream.text}`, upstream.text.length);
            if (activeChatTasks.get(turn.assistantMessage.id)?.controller === abortController) activeChatTasks.delete(turn.assistantMessage.id);
            release();
            return chatEventResponse([
                ["started", { conversation: turn.conversation, userMessage: publicUserMessage, assistantMessage: publicAssistantMessage }],
                ["delta", { messageId: turn.assistantMessage.id, delta: upstream.text }],
                ["done", { conversation: turn.conversation, message: publicChatMessage(session.userId, completed) }],
            ]);
        }

        const encoder = new TextEncoder();
        let canceled = false;
        let completedMessage: ChatMessage | undefined;
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode(chatEvent("started", { conversation: turn!.conversation, userMessage: publicUserMessage, assistantMessage: publicAssistantMessage })));
                void (async () => {
                    const reader = upstream.response.body!.getReader();
                    const decoder = new TextDecoder();
                    const state: ChatStreamState = { buffer: "", text: "", completed: false };
                    let lastPersistedAt = 0;
                    let lastPersistedCharacters = 0;
                    const persistProgress = (force = false) => {
                        const content = `${continuationPrefix}${state.text}`;
                        const now = Date.now();
                        if (!force && content.length - lastPersistedCharacters < 160 && now - lastPersistedAt < 800) return;
                        requireChat().updateAssistantProgress(session.userId, turn!.assistantMessage.id, content);
                        lastPersistedAt = now;
                        lastPersistedCharacters = content.length;
                    };
                    try {
                        for (;;) {
                            const next = await reader.read();
                            if (next.done) break;
                            consumeChatStream(upstream.protocol, state, decoder.decode(next.value, { stream: true }), (delta) => {
                                if (!canceled) controller.enqueue(encoder.encode(chatEvent("delta", { messageId: turn!.assistantMessage.id, delta })));
                            });
                            persistProgress();
                            if (state.error) throw new Error(state.error);
                        }
                        consumeChatStream(upstream.protocol, state, decoder.decode(), (delta) => {
                            if (!canceled) controller.enqueue(encoder.encode(chatEvent("delta", { messageId: turn!.assistantMessage.id, delta })));
                        }, true);
                        if (state.error) throw new Error(state.error);
                        if (!state.completed) throw new Error("上游流式回应提前中断，请重试");
                        if (!state.text.trim()) throw new Error("文本模型没有返回可用内容");
                        persistProgress(true);
                        const completed = requireChat().completeAssistant(session.userId, turn!.assistantMessage.id, `${continuationPrefix}${state.text}`, state.text.length);
                        completedMessage = completed;
                        if (!canceled) {
                            controller.enqueue(encoder.encode(chatEvent("done", { conversation: turn!.conversation, message: publicChatMessage(session.userId, completed) })));
                            controller.close();
                        }
                        console.info(JSON.stringify({ event: "chat_completed", requestId, userId: session.userId, conversationId, channelId, model, outputCharacters: state.text.length }));
                    } catch (error) {
                        const message = chatFailureMessage(upstream.response.status, error);
                        const terminal = completedMessage || requireChat().failAssistant(session.userId, turn!.assistantMessage.id, `${continuationPrefix}${state.text}`, message, state.text.length);
                        if (!canceled) {
                            try {
                                if (terminal?.status === "completed") {
                                    controller.enqueue(encoder.encode(chatEvent("done", { conversation: turn!.conversation, message: publicChatMessage(session.userId, terminal) })));
                                } else {
                                    controller.enqueue(encoder.encode(chatEvent("error", { message, messageId: turn!.assistantMessage.id })));
                                }
                                controller.close();
                            } catch {
                                // The browser may have closed the stream after the terminal database write.
                            }
                        }
                    } finally {
                        try {
                            reader.releaseLock();
                        } catch {}
                        if (activeChatTasks.get(turn!.assistantMessage.id)?.controller === abortController) activeChatTasks.delete(turn!.assistantMessage.id);
                        release();
                    }
                })();
            },
            cancel(reason) {
                canceled = true;
            },
        });
        return new Response(stream, { headers: chatStreamHeaders() });
    } catch (error) {
        if (turn && activeChatTasks.get(turn.assistantMessage.id)?.controller === abortController) activeChatTasks.delete(turn.assistantMessage.id);
        if (turn && !signal.aborted) {
            const failureMessage = chatFailureMessage(undefined, error);
            const failed = requireChat().failAssistant(session.userId, turn.assistantMessage.id, continuationPrefix, failureMessage, 0);
            release();
            return chatEventResponse([
                ["started", {
                    conversation: turn.conversation,
                    userMessage: publicChatMessage(session.userId, turn.userMessage),
                    assistantMessage: publicChatMessage(session.userId, failed || turn.assistantMessage),
                }],
                ["error", { message: failureMessage, messageId: turn.assistantMessage.id }],
            ]);
        }
        if (turn) requireChat().failAssistant(session.userId, turn.assistantMessage.id, continuationPrefix, chatFailureMessage(undefined, error), 0);
        release();
        throw error;
    }
}

function normalizeChatAttachmentInput(value: unknown): ChatAttachment[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => {
        const source = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : {};
        return { assetKey: String(source.assetKey || "").trim(), mimeType: String(source.mimeType || "").trim(), name: String(source.name || "").trim() };
    });
}

function prepareChatAttachments(userId: string, attachments: ChatAttachment[], maxBytes = MAX_CHAT_ATTACHMENT_TOTAL_BYTES) {
    if (attachments.length > 4) throw new HttpError(400, "每次最多上传 4 张图片");
    let totalBytes = 0;
    return attachments.map((attachment) => {
        const asset = ownedAsset(userId, attachment.assetKey);
        if (!isAllowedImageMimeType(asset.mimeType)) throw new HttpError(400, "问道台附件只支持图片");
        const path = existingAssetPath(userId, asset.key);
        if (!path) throw new HttpError(404, "图片附件文件不存在");
        const bytes = readFileSync(path);
        totalBytes += bytes.byteLength;
        if (totalBytes > maxBytes) throw new HttpError(413, `图片附件总量不能超过 ${Math.floor(maxBytes / 1024 / 1024)} MB`);
        return { assetKey: asset.key, mimeType: asset.mimeType, name: attachment.name.slice(0, 160), bytes: bytes.byteLength, base64: bytes.toString("base64") };
    });
}

function exportAccountData(session: SessionPayload) {
    const userId = session.userId;
    const user = state.users[userId];
    const conversations = chat?.exportConversations(userId) || [];
    const projects = Object.values(state.projects[userId] || {});
    const jobs = imageQueue.list().filter((job) => job.input.userId === userId).map(publicJob);
    const library = appDatabase.loadAssetLibrary(userId).items.map((item) => ({
        id: item.id,
        updatedAt: item.updatedAt,
        payload: exportAssetPayload(item.payload),
    }));
    const assets = Object.values(state.assets)
        .filter((asset) => asset.userId === userId)
        .map((asset) => ({ key: asset.key, mimeType: asset.mimeType, bytes: asset.bytes, createdAt: asset.createdAt }));
    const payload = {
        format: "infinite-canvas.account-export",
        version: 1,
        exportedAt: new Date().toISOString(),
        user: user ? { userId: user.userId, displayName: user.displayName, createdAt: user.createdAt } : { userId },
        preferences: {
            systemPrompt: appDatabase.loadUserPreference(userId, USER_SYSTEM_PROMPT_KEY),
            chatPresetId: appDatabase.loadUserPreference(userId, USER_CHAT_PRESET_KEY),
            chatPersona: appDatabase.loadUserPreference(userId, USER_CHAT_PERSONA_KEY),
            canvasImageToolbar: appDatabase.loadUserPreference(userId, USER_CANVAS_IMAGE_TOOLBAR_KEY),
            generationPreferences: appDatabase.loadUserPreference(userId, USER_GENERATION_PREFERENCES_KEY),
        },
        projects,
        conversations,
        memories: chat?.listMemories(userId) || [],
        announcementReads: announcements?.listReadReceipts(userId) || [],
        imageHistory: appDatabase.loadGenerationHistory(userId, "image").map((item) => item.payload),
        videoHistory: appDatabase.loadGenerationHistory(userId, "video").map((item) => item.payload),
        jobs,
        assets,
        library,
        note: "导出文件不包含渠道 API Key 和素材二进制文件；资产清单中的 key 可用于服务端重新关联素材。",
    };
    return json(payload, 200, {
        "Cache-Control": "no-store",
        "Content-Disposition": 'attachment; filename="infinite-canvas-account-export.json"',
    });
}

function exportAssetPayload(payload: Record<string, unknown>) {
    if (payload.kind !== "image" || !payload.data || typeof payload.data !== "object" || Array.isArray(payload.data)) return payload;
    const data = { ...(payload.data as Record<string, unknown>) };
    delete data.dataUrl;
    delete data.thumbnailUrl;
    return { ...payload, coverUrl: "", data };
}

function cancelChatMessage(session: SessionPayload, conversationId: string, messageId: string) {
    const service = requireChat();
    const conversation = service.getConversation(session.userId, conversationId);
    if (!conversation) throw new HttpError(404, "对话不存在");
    const task = activeChatTasks.get(messageId);
    if (task && task.userId === session.userId && task.conversationId === conversationId) {
        task.controller.abort(new DOMException("回答已停止", "AbortError"));
        markChatTaskCanceled(messageId, task);
        return json({ ok: true });
    }
    const message = service.getConversationWithMessages(session.userId, conversationId)?.messages.find((item) => item.id === messageId);
    if (!message) throw new HttpError(404, "回答消息不存在");
    if (message.status === "streaming") service.failAssistant(session.userId, messageId, message.content, "本次回答已停止", message.content.length);
    return json({ ok: true });
}

function cancelActiveChatTasks(userId: string, conversationId: string) {
    for (const [messageId, task] of activeChatTasks) {
        if (task.userId !== userId || task.conversationId !== conversationId) continue;
        task.controller.abort(new DOMException("回答已停止", "AbortError"));
        markChatTaskCanceled(messageId, task);
        activeChatTasks.delete(messageId);
    }
}

function markChatTaskCanceled(messageId: string, task: ActiveChatTask) {
    const message = requireChat().getConversationWithMessages(task.userId, task.conversationId)?.messages.find((item) => item.id === messageId);
    if (message?.status === "streaming") requireChat().failAssistant(task.userId, messageId, message.content, "本次回答已停止", message.content.length);
}

function prepareChatCanvasAttachments(userId: string, context: ChatCanvasContext | undefined, maxBytes = MAX_CHAT_CONTEXT_ATTACHMENT_BYTES) {
    const prepared: ReturnType<typeof prepareChatAttachments> = [];
    let totalBytes = 0;
    for (const storageKey of canvasContextImageKeys(context).slice(0, 4)) {
        if (totalBytes >= maxBytes) break;
        try {
            const attachment = prepareChatAttachments(
                userId,
                [{ assetKey: storageKey, mimeType: "", name: "画布参考图" }],
                maxBytes - totalBytes,
            )[0];
            if (!attachment) continue;
            prepared.push(attachment);
            totalBytes += attachment.bytes;
        } catch {
            // 画布中已被删除或不可读取的旧图片不应阻塞问道台文字回答。
        }
    }
    return prepared;
}

function chatProtocolMessages(
    userId: string,
    messages: ChatMessage[],
    latestUserMessageId: string,
    attachments: ReturnType<typeof prepareChatAttachments>,
    preset: ChatPreset,
    canvasContext?: ChatCanvasContext,
    canvasAttachments: ReturnType<typeof prepareChatAttachments> = [],
): ChatProtocolMessage[] {
    const latestAttachments = [...attachments, ...canvasAttachments];
    let contextAttachmentBytes = latestAttachments.reduce((total, attachment) => total + attachment.bytes, 0);
    const historicalImages = new Map<string, Array<{ mimeType: string; base64: string }>>();
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (message.id === latestUserMessageId || !message.attachments.length) continue;
        if (contextAttachmentBytes >= MAX_CHAT_CONTEXT_ATTACHMENT_BYTES) break;
        try {
            const prepared = prepareChatAttachments(userId, message.attachments, MAX_CHAT_CONTEXT_ATTACHMENT_BYTES - contextAttachmentBytes);
            historicalImages.set(message.id, prepared.map((attachment) => ({ mimeType: attachment.mimeType, base64: attachment.base64 })));
            contextAttachmentBytes += prepared.reduce((total, attachment) => total + attachment.bytes, 0);
        } catch {
            // An old attachment that no longer exists or exceeds the context budget should not block text chat.
        }
    }
    return messages.map((message) => ({
        role: message.role,
        content:
            message.id === latestUserMessageId
                ? [
                      canvasContext ? formatChatCanvasContext(canvasContext) : "",
                      formatChatPresetUserMessage(preset, message.content, latestAttachments.length > 0),
                  ]
                      .filter(Boolean)
                      .join("\n\n")
                : message.content,
        images:
            message.id === latestUserMessageId
                ? latestAttachments.map((attachment) => ({ mimeType: attachment.mimeType, base64: attachment.base64 }))
                : historicalImages.get(message.id) || [],
    }));
}

async function openChatUpstream(channel: ChannelRecord, apiKey: string, model: string, messages: ChatProtocolMessage[], signal: AbortSignal, requestId: string, preset: ChatPreset, chatPersona = "", memoryContext = "") {
    const system = buildChatSystemPrompt(preset, chatPersona, memoryContext);
    if (channel.apiFormat === "gemini") {
        const response = await upstreamFetch(
            buildUpstreamUrl(channel.baseUrl, "gemini", `/models/${encodeURIComponent(model.replace(/^models\//, ""))}:streamGenerateContent`) + "?alt=sse",
            { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey, "Idempotency-Key": upstreamIdempotencyKey(requestId), Accept: "text/event-stream" }, body: JSON.stringify(buildGeminiChatBody(system, messages)), signal },
            false,
            CHAT_TIMEOUT_MS,
        );
        return readChatUpstream(response, "gemini");
    }

    let response = await upstreamFetch(
        buildUpstreamUrl(channel.baseUrl, "openai", "/responses"),
        { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Idempotency-Key": upstreamIdempotencyKey(requestId), Accept: "text/event-stream" }, body: JSON.stringify(buildOpenAiResponsesChatBody(model, system, messages)), signal },
        false,
        CHAT_TIMEOUT_MS,
    );
    let protocol: ChatProtocol = "responses";
    if ([404, 405, 501].includes(response.status)) {
        await response.body?.cancel();
        protocol = "chat-completions";
        response = await upstreamFetch(
            buildUpstreamUrl(channel.baseUrl, "openai", "/chat/completions"),
            { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Idempotency-Key": upstreamIdempotencyKey(requestId, 1), Accept: "text/event-stream" }, body: JSON.stringify(buildOpenAiChatCompletionBody(model, system, messages)), signal },
            false,
            CHAT_TIMEOUT_MS,
        );
    }
    return readChatUpstream(response, protocol);
}

async function readChatUpstream(response: Response, protocol: ChatProtocol) {
    if (!response.ok) {
        const text = new TextDecoder().decode(await readResponseBytes(response, MAX_CHAT_UPSTREAM_ERROR_BYTES, "问道台上游错误响应过大"));
        let payload: unknown = {};
        try {
            payload = text ? JSON.parse(text) : {};
        } catch {}
        throw new HttpError(502, chatFailureMessage(response.status, new Error(chatPayloadError(payload) || readUpstreamNonJsonError(response.status, text))));
    }
    const contentType = response.headers.get("content-type") || "";
    if (response.body && contentType.includes("text/event-stream")) return { stream: true as const, response, protocol };
    const payload = await parseUpstreamJson(response, { maxBytes: 2 * 1024 * 1024, tooLargeMessage: "问道台响应过大" });
    const text = chatPayloadText(protocol, payload).trim();
    if (!text) throw new HttpError(502, "文本模型没有返回可用内容");
    return { stream: false as const, response, protocol, text };
}

function reserveChatRequest(userId: string) {
    if (activeChatRequests >= CHAT_GLOBAL_CONCURRENCY) throw new HttpError(429, "问道台当前较为繁忙，请稍后再问");
    const userActive = activeChatRequestsByUser.get(userId) || 0;
    if (userActive >= CHAT_USER_CONCURRENCY) throw new HttpError(429, "请等待当前回答完成后再发起新的提问");
    activeChatRequests += 1;
    activeChatRequestsByUser.set(userId, userActive + 1);
}

function releaseChatRequest(userId: string) {
    activeChatRequests = Math.max(0, activeChatRequests - 1);
    const remaining = Math.max(0, (activeChatRequestsByUser.get(userId) || 0) - 1);
    if (remaining) activeChatRequestsByUser.set(userId, remaining);
    else activeChatRequestsByUser.delete(userId);
}

function publicChatMessage(userId: string, message: ChatMessage) {
    return {
        ...message,
        attachments: message.attachments.map((attachment) => {
            const asset = state.assets[assetKey(userId, attachment.assetKey)];
            return { ...attachment, url: asset ? assetUrl(asset.key, asset.createdAt) : "" };
        }),
    };
}

function chatEventResponse(events: Array<[string, unknown]>) {
    return new Response(events.map(([event, payload]) => chatEvent(event, payload)).join(""), { headers: chatStreamHeaders() });
}

function chatEvent(event: string, payload: unknown) {
    return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function chatStreamHeaders() {
    return { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" };
}

function chatFailureMessage(status: number | undefined, error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") return "本次回答已停止";
    if (status === 400 || status === 422) return "当前文本模型无法理解本次请求，请调整问题或图片后重试";
    if (status === 401 || status === 403) return "问道台渠道鉴权失败，请联系管理员检查文本模型配置";
    if (status === 429) return "问道台上游繁忙或额度不足，请稍后再试";
    if (status && status >= 500) return `问道台上游服务暂不可用（${status}），请稍后再试`;
    const detail = error instanceof Error ? error.message.replace(/\s+/g, " ").trim().slice(0, 240) : "";
    return detail || "此次问道未能得到回应，请稍后再试";
}

function jobImagePath(userId: string, jobId: string, dataUrl: string) {
    const match = dataUrl.match(/^\/api\/job-files\/([^/?#]+)\/([^/?#]+)$/);
    if (!match) return "";
    try {
        const decodedJobId = decodeURIComponent(match[1]);
        const filename = decodeURIComponent(match[2]);
        if (decodedJobId !== jobId) return "";
        return join(JOB_FILE_ROOT, safeSegment(userId), safeSegment(jobId), safeSegment(filename));
    } catch {
        return "";
    }
}

async function updateAssetFolders(request: Request, session: SessionPayload) {
    const body = await readJson<{ folders?: unknown; revision?: number }>(request, 256 * 1024);
    try {
        return json(saveAssetFolders(appDatabase, session.userId, body.folders, body.revision ?? -1));
    } catch (error) {
        throw new HttpError((error as { status?: number }).status || 400, error instanceof Error ? error.message : "文件夹保存失败");
    }
}

function listLibraryAssets(url: URL, session: SessionPayload) {
    const pageSize = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get("pageSize") || 24)) || 24));
    const requestedPage = Math.max(1, Math.floor(Number(url.searchParams.get("page") || 1)) || 1);
    const keyword = (url.searchParams.get("keyword") || "").trim().toLowerCase();
    const kind = (url.searchParams.get("kind") || "").trim().toLowerCase();
    const tags = url.searchParams.getAll("tag").map((tag) => tag.trim()).filter(Boolean);
    const category = url.searchParams.has("category") ? url.searchParams.get("category")!.trim() : undefined;
    const folderId = url.searchParams.has("folderId") ? url.searchParams.get("folderId")! : undefined;
    const library = appDatabase.queryAssetLibrary(session.userId, { page: requestedPage, pageSize, keyword, kind, category, folderId, tags });
    return json({
        initialized: library.initialized,
        items: library.items.map((item) => publicAssetLibraryPayload(item.payload, (storageKey) => state.assets[assetKey(session.userId, storageKey)], assetUrl)),
        total: library.total,
        facets: library.facets,
        page: library.page,
        pageSize: library.pageSize,
        hasMore: library.hasMore,
    }, 200, { "Cache-Control": "private, max-age=5, stale-while-revalidate=30" });
}

async function replaceLibraryAssets(request: Request, session: SessionPayload) {
    const body = await readJson<{ items?: unknown; initializeOnly?: boolean }>(request);
    if (body.initializeOnly) {
        const current = appDatabase.loadAssetLibrary(session.userId);
        if (current.initialized)
            return json({
                initialized: true,
                items: current.items.map((item) => publicAssetLibraryPayload(item.payload, (storageKey) => state.assets[assetKey(session.userId, storageKey)], assetUrl)),
            });
    }
    const items = normalizeAssetLibrary(body.items, (storageKey) => state.assets[assetKey(session.userId, storageKey)]);
    const folderIds = new Set(readAssetFolders(appDatabase, session.userId).folders.map(folder => folder.id));
    if (items.some(item => item.payload.folderId && !folderIds.has(String(item.payload.folderId)))) throw new AssetLibraryInputError("目标文件夹已移除，请重新选择文件夹");
    appDatabase.replaceAssetLibrary(session.userId, items);
    return json({ initialized: true, items: items.map((item) => publicAssetLibraryPayload(item.payload, (storageKey) => state.assets[assetKey(session.userId, storageKey)], assetUrl)) });
}

async function saveLibraryAsset(request: Request, session: SessionPayload, id: string) {
    const body = await readJson<{ item?: unknown }>(request);
    const item = normalizeAssetLibraryItem(body.item, id, (storageKey) => state.assets[assetKey(session.userId, storageKey)]);
    assertAssetFolder(appDatabase, session.userId, item.payload);
    appDatabase.upsertAssetLibraryItem(session.userId, item);
    return json({ item: publicAssetLibraryPayload(item.payload, (storageKey) => state.assets[assetKey(session.userId, storageKey)], assetUrl) });
}

function deleteLibraryAsset(session: SessionPayload, id: string) {
    appDatabase.deleteAssetLibraryItem(session.userId, id);
    return new Response(null, { status: 204 });
}

function listGenerationHistory(url: URL, session: SessionPayload, kind: GenerationHistoryKind) {
    if (url.searchParams.has("recoveryJobId")) {
        const ids = [...new Set(url.searchParams.getAll("recoveryJobId"))];
        if (kind !== "image" || ids.length > 50 || ids.some((id) => !/^[A-Za-z0-9:_-]{1,180}$/.test(id))) throw new HttpError(400, "图片历史恢复查询无效");
        const jobs = ids.map((id) => {
            const job = ownedJob(session.userId, id);
            if (job.input.source?.route !== "/image" || !["succeeded", "failed", "canceled"].includes(job.status)) throw new HttpError(400, "任务不可用于图片历史恢复");
            return {
                id,
                prompt: job.input.prompt,
                model: job.input.channelId ? `${job.input.channelId}::${job.input.model}` : job.input.model,
                createdAt: job.createdAt,
                imageIds: (job.result?.images || []).map((image) => image.id),
            };
        });
        return json({
            items: appDatabase.queryImageHistoryRecovery(session.userId, jobs),
            recoveryJobIds: ids,
            hasMore: false,
        });
    }
    const pageSize = Math.max(1, Math.min(200, Math.floor(Number(url.searchParams.get("pageSize") || 100)) || 100));
    const page = Math.max(1, Math.floor(Number(url.searchParams.get("page") || 1)) || 1);
    const search = (url.searchParams.get("search") || "").trim();
    const model = (url.searchParams.get("model") || "").trim();
    const statusFilter = (url.searchParams.get("status") || "").trim().toLowerCase();
    if (search.length > 200) throw new HttpError(400, "提示词搜索内容过长");
    if (model.length > 300) throw new HttpError(400, "模型筛选内容过长");
    if (statusFilter && statusFilter !== "success" && statusFilter !== "failure") throw new HttpError(400, "生成状态筛选无效");
    const result = appDatabase.queryGenerationHistory(session.userId, kind, {
        page,
        pageSize,
        search,
        model,
        status: statusFilter === "success" ? "成功" : statusFilter === "failure" ? "失败" : undefined,
        includeDeleted: url.searchParams.get("activeOnly") !== "true",
    });
    return json({
        items: result.records.map((record) =>
            record.type === "item"
                ? record.item.payload
                : {
                      id: record.tombstone.id,
                      createdAt: record.tombstone.deletedAt,
                      updatedAt: record.tombstone.deletedAt,
                      deletedAt: record.tombstone.deletedAt,
                  },
        ),
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        hasMore: result.hasMore,
        models: result.models,
    });
}

async function mergeGenerationHistory(request: Request, session: SessionPayload, kind: GenerationHistoryKind) {
    const body = await readJson<{ items?: unknown }>(request, 16 * 1024 * 1024);
    const items = normalizeGenerationHistory(kind, body.items, (storageKey) => state.assets[assetKey(session.userId, storageKey)]);
    appDatabase.upsertGenerationHistoryItems(session.userId, kind, items);
    return listGenerationHistory(new URL(request.url), session, kind);
}

async function deleteGenerationHistoryItems(request: Request, session: SessionPayload, kind: GenerationHistoryKind) {
    const deletion = normalizeGenerationHistoryDeletion(await readJson<unknown>(request, 512 * 1024));
    const existing = appDatabase.loadGenerationHistory(session.userId, kind);
    const allHistory = [...(kind === "image" ? existing : appDatabase.loadGenerationHistory(session.userId, "image")), ...(kind === "video" ? existing : appDatabase.loadGenerationHistory(session.userId, "video"))];
    const selectedIds = new Set(deletion.ids);
    const remainingJobIds = new Set(
        allHistory
            .filter((item) => item.kind !== kind || !selectedIds.has(item.id))
            .flatMap((item) => (Array.isArray(item.payload.serverJobIds) ? item.payload.serverJobIds : []))
            .map((id) => String(id || "").trim())
            .filter(Boolean),
    );
    const relatedJobIds = generationHistoryJobIdsForDeletion(kind, deletion.ids, allHistory);
    const hiddenJobIds = new Set(relatedJobIds);
    for (const id of deletion.jobIds) {
        if (remainingJobIds.has(id)) continue;
        const job = imageQueue.get(id);
        if (!job || job.input.userId !== session.userId || job.input.source?.route !== "/image" || ["queued", "running"].includes(job.status)) continue;
        hiddenJobIds.add(id);
    }
    const deletedAt = Date.now();
    const tombstoneIds = new Set(deletion.ids);
    for (const id of hiddenJobIds) {
        const fallbackId = `server-job:${id}`;
        if (fallbackId.length <= 180) tombstoneIds.add(fallbackId);
    }
    appDatabase.deleteGenerationHistoryItems(
        session.userId,
        kind,
        Array.from(tombstoneIds).map((id) => ({ id, kind, deletedAt, jobIds: Array.from(hiddenJobIds) })),
    );

    let removedJobs = 0;
    for (const id of relatedJobIds) {
        const job = imageQueue.get(id);
        if (!job || job.input.userId !== session.userId || ["queued", "running"].includes(job.status)) continue;
        if (!imageQueue.remove(id)) continue;
        clearJobImageRecovery(id);
        delete state.jobs[id];
        appDatabase.deleteJob(id);
        cleanupJobFiles(job);
        removedJobs += 1;
    }

    return json({ deleted: deletion.ids.length, removedJobs });
}

async function saveGenerationHistoryItem(request: Request, session: SessionPayload, kind: GenerationHistoryKind, id: string) {
    const body = await readJson<{ item?: unknown }>(request, 1024 * 1024);
    const tombstone = appDatabase.loadGenerationHistoryTombstones(session.userId, kind).find((item) => item.id === id);
    if (tombstone) return json({ item: { id, createdAt: tombstone.deletedAt, updatedAt: tombstone.deletedAt, deletedAt: tombstone.deletedAt } });
    const item = normalizeGenerationHistoryItem(kind, body.item, id, (storageKey) => state.assets[assetKey(session.userId, storageKey)]);
    appDatabase.upsertGenerationHistoryItems(session.userId, kind, [item]);
    return json({ item: item.payload });
}

function deleteGenerationHistoryItem(session: SessionPayload, kind: GenerationHistoryKind, id: string) {
    const deletedAt = Date.now();
    appDatabase.deleteGenerationHistoryItems(session.userId, kind, [{ id, kind, deletedAt, jobIds: [] }]);
    return new Response(null, { status: 204 });
}

async function uploadAsset(request: Request, session: SessionPayload) {
    const { form, file } = await readAssetUploadForm(request, MAX_ASSET_UPLOAD_BYTES, MAX_ASSET_BYTES, "上传请求不能超过 32 MB", "单个素材不能超过 32 MB");
    const prefix = normalizeAssetPrefix(form.get("prefix"));
    const requestedKey = String(form.get("storageKey") || "").trim();
    const key = requestedKey || `${prefix}:${randomUUID()}`;
    if (!new RegExp(`^${escapeRegExp(prefix)}:[A-Za-z0-9._:-]{1,180}$`).test(key)) throw new HttpError(400, "素材标识无效");
    if (key === AVATAR_ASSET_KEY) throw new HttpError(400, "请通过个人头像入口上传头像");
    const kind = assetKindForPrefix(prefix);
    const maxBytes = assetByteLimit(kind);
    if (file.size > maxBytes) throw new HttpError(413, `${assetKindLabel(kind)}不能超过 ${Math.floor(maxBytes / 1024 / 1024)} MB`);
    const mimeType =
        kind === "image"
            ? await resolveImageMimeType(file)
            : kind === "audio" || kind === "video"
              ? await resolveMediaMimeType(file, kind)
              : "application/octet-stream";
    if (kind === "image" && !isAllowedImageMimeType(mimeType)) throw new HttpError(400, "图片素材格式无效，仅支持 PNG、JPEG、WebP 或 AVIF");
    if ((kind === "audio" || kind === "video") && !isAllowedMediaMimeType(mimeType, kind)) throw new HttpError(400, `${assetKindLabel(kind)}格式无效或文件内容与扩展名不一致`);
    const { asset, replaced } = await storeAsset(session, key, file, mimeType);
    return json({ asset: publicAsset(asset) }, replaced ? 200 : 201);
}

async function promoteJobAsset(request: Request, session: SessionPayload) {
    const body = await readJson<{ sourceUrl?: string }>(request, 4 * 1024);
    const sourceUrl = String(body.sourceUrl || "").trim();
    const match = sourceUrl.match(/^\/api\/job-files\/([^/?#]+)\/([^/?#]+)$/);
    if (!match) throw new HttpError(400, "任务图片地址无效");
    let jobId: string;
    let filename: string;
    try {
        jobId = decodeURIComponent(match[1]);
        filename = decodeURIComponent(match[2]);
    } catch {
        throw new HttpError(400, "任务图片地址无效");
    }
    const job = ownedJob(session.userId, jobId);
    const image = job.result?.images.find((item) => item.dataUrl === sourceUrl);
    if (!image) throw new HttpError(404, "任务图片不存在");
    const path = join(JOB_FILE_ROOT, safeSegment(session.userId), safeSegment(jobId), safeSegment(filename));
    if (!existsSync(path)) throw new HttpError(404, "任务图片文件不存在");
    const file = Bun.file(path);
    const mimeType = isAllowedImageMimeType(image.mimeType) ? image.mimeType : await resolveImageMimeType(file);
    if (!isAllowedImageMimeType(mimeType)) throw new HttpError(400, "图片素材格式无效");
    const dimensions =
        Number.isSafeInteger(image.width) && Number.isSafeInteger(image.height) && (image.width || 0) > 0 && (image.height || 0) > 0
            ? { width: image.width!, height: image.height! }
            : readImageDimensions(new Uint8Array(await file.arrayBuffer()), mimeType);
    const { asset } = await storeAsset(session, `image:${randomUUID()}`, file, mimeType);
    return json({ asset: publicAsset(asset), sourceUrl, ...(dimensions || {}) }, 201);
}

async function uploadProfileAvatar(request: Request, session: SessionPayload) {
    const { file } = await readAssetUploadForm(request, MAX_AVATAR_UPLOAD_BYTES, MAX_AVATAR_BYTES, "头像文件不能超过 2 MB", "头像文件不能超过 2 MB");
    const mimeType = await resolveImageMimeType(file);
    if (!isAllowedImageMimeType(mimeType)) throw new HttpError(400, "头像格式无效，仅支持 PNG、JPEG、WebP 或 AVIF");
    const { asset, replaced } = await storeAsset(session, AVATAR_ASSET_KEY, file, mimeType);
    return json({ asset: publicAsset(asset), avatarUrl: avatarUrlFor(session.userId) }, replaced ? 200 : 201);
}

async function deleteProfileAvatar(session: SessionPayload) {
    await removeAsset(session, AVATAR_ASSET_KEY, true);
    return json({ avatarUrl: "" });
}

async function readAssetUploadForm(request: Request, maxUploadBytes: number, maxFileBytes: number, uploadLimitMessage: string, fileLimitMessage: string) {
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxUploadBytes) throw new HttpError(413, uploadLimitMessage);
    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        throw new HttpError(400, "上传请求格式无效");
    }
    const file = form.get("file");
    if (!file || typeof file === "string" || file.size <= 0) throw new HttpError(400, "请选择需要上传的文件");
    if (file.size > maxFileBytes) throw new HttpError(413, fileLimitMessage);
    return { form, file };
}

async function storeAsset(session: SessionPayload, key: string, file: Blob, mimeType: string) {
    return storeAssetForUser(session.userId, key, file, mimeType);
}

async function storeAssetForUser(userId: string, key: string, file: Blob, mimeType: string) {
    return withAssetMutation(async () => {
        const recordKey = assetKey(userId, key);
        const existing = state.assets[recordKey];
        const usedBytes = assetBytesByUser.get(userId) || 0;
        if (usedBytes - (existing?.bytes || 0) + file.size > MAX_USER_ASSET_BYTES) throw new HttpError(413, "服务端素材空间不足，请删除不再使用的素材");
        assertDiskCapacity(Math.max(0, file.size - (existing?.bytes || 0)));
        const directory = assetDirectory(userId);
        mkdirSync(directory, { recursive: true });
        const finalPath = assetPath(userId, key);
        const temporaryPath = `${finalPath}.${randomUUID()}.tmp`;
        const backupPath = `${finalPath}.${randomUUID()}.bak`;
        let installed = false;
        let priorMoved = false;
        let databaseSaved = false;
        const asset: StoredAsset = {
            key,
            userId,
            mimeType,
            bytes: file.size,
            createdAt: nextAssetVersion(existing?.createdAt),
        };
        try {
            await Bun.write(temporaryPath, file);
            if (existsSync(finalPath)) {
                renameSync(finalPath, backupPath);
                priorMoved = true;
            }
            renameSync(temporaryPath, finalPath);
            installed = true;
            appDatabase.saveAsset(asset);
            databaseSaved = true;
            state.assets[recordKey] = asset;
            assetBytesByUser.set(userId, usedBytes - (existing?.bytes || 0) + asset.bytes);
            removeAssetFileBestEffort(backupPath, asset, "asset_backup_cleanup_failed");
            const legacyPath = legacyAssetPath(userId, key);
            if (legacyPath !== finalPath) removeAssetFileBestEffort(legacyPath, asset, "legacy_asset_cleanup_failed");
            return { asset, replaced: Boolean(existing) };
        } catch (error) {
            rmSync(temporaryPath, { force: true });
            if (!databaseSaved) {
                if (installed) rmSync(finalPath, { force: true });
                if (priorMoved && existsSync(backupPath)) renameSync(backupPath, finalPath);
            }
            throw error;
        }
    });
}

function serveAsset(request: Request, session: SessionPayload, key: string) {
    const asset = ownedAsset(session.userId, key);
    return serveStoredAsset(request, asset);
}

function serveProfileAvatar(request: Request, session: SessionPayload, userId: string) {
    const requesterIsAdmin = Boolean(state.users[session.userId]?.admin);
    if (!canAccessUserAvatar(session.userId, userId, requesterIsAdmin)) throw new HttpError(403, "无权查看该用户头像");
    return serveStoredAsset(request, ownedAsset(userId, AVATAR_ASSET_KEY));
}

function serveStoredAsset(request: Request, asset: StoredAsset) {
    const path = existingAssetPath(asset.userId, asset.key);
    if (!path) throw new HttpError(404, "素材文件不存在");
    const etag = `"${createHash("sha256").update(`${asset.key}:${asset.createdAt}:${asset.bytes}`).digest("hex").slice(0, 24)}"`;
    const file = Bun.file(path);
    const size = file.size;
    const cacheControl = assetCacheControl(request.url, asset.createdAt);
    const rangeHeader = request.headers.get("if-range") && request.headers.get("if-range") !== etag ? null : request.headers.get("range");
    const range = parseSingleByteRange(rangeHeader, size);
    if (range === "invalid")
        return new Response(null, {
            status: 416,
            headers: {
                "Content-Range": `bytes */${size}`,
                "Accept-Ranges": "bytes",
                ETag: etag,
                "Cache-Control": cacheControl,
                Vary: "Cookie",
            },
        });
    if (!range && request.headers.get("if-none-match") === etag)
        return new Response(null, {
            status: 304,
            headers: { ETag: etag, "Accept-Ranges": "bytes", "Cache-Control": cacheControl, Vary: "Cookie" },
        });
    const headers = new Headers({
        "Content-Type": asset.mimeType,
        "Content-Length": String(range ? range.end - range.start + 1 : size),
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControl,
        Vary: "Cookie",
        ETag: etag,
    });
    if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    return new Response(request.method === "HEAD" ? null : range ? file.slice(range.start, range.end + 1, asset.mimeType) : file, {
        status: range ? 206 : 200,
        headers,
    });
}

async function deleteAsset(session: SessionPayload, key: string) {
    await removeAsset(session, key);
    return new Response(null, { status: 204 });
}

function personalStorageInput(userId: string) {
    const roots: StorageReferenceRoot[] = [
        ...Object.values(state.projects[userId] || {}).map(({ project }) => ({ label: `画布：${String(project.title || "未命名画布")}`, value: project })),
        { label: "藏卷阁收藏", value: appDatabase.loadAssetLibrary(userId).items.map(item => item.payload) },
        { label: "丹青台生成历史", value: appDatabase.loadGenerationHistory(userId, "image").map(item => item.payload) },
        { label: "流光阁生成历史", value: appDatabase.loadGenerationHistory(userId, "video").map(item => item.payload) },
        { label: "历史商品项目", value: legacyProductAssetReferenceRoots(userId) },
        { label: "问道台对话", value: chat?.assetReferenceRoots(userId) || [] },
        { label: "灵彩草稿", value: colorAlchemy?.assetReferenceRoots(userId) || [] },
        { label: "个人头像", value: { storageKey: AVATAR_ASSET_KEY } },
    ];
    return { assets: Object.values(state.assets), userId, references: indexStorageReferences(roots), now: Date.now(), graceMs: ASSET_GC_GRACE_MS };
}

function personalStorageOverview(url: URL, session: SessionPayload) {
    enforceRateLimit(`${session.userId}:storage-overview`, 30);
    const overview = buildStorageOverview({
        ...personalStorageInput(session.userId), limitBytes: MAX_USER_ASSET_BYTES,
        page: Number(url.searchParams.get("page") || 1), pageSize: 20, filter: url.searchParams.get("filter") || "all",
    });
    return json({ ...overview, generationOutputs: { usedBytes: jobFileBytesByUser.get(session.userId) || 0, limitBytes: MAX_USER_JOB_FILE_BYTES } }, 200, { "Cache-Control": "private, no-store" });
}

async function cleanupPersonalStorage(request: Request, session: SessionPayload) {
    enforceRateLimit(`${session.userId}:storage-cleanup`, 10);
    const body = await readJson<{ keys?: unknown; confirmed?: unknown }>(request, 32 * 1024);
    if (!body || body.confirmed !== true || !Array.isArray(body.keys) || !body.keys.length || body.keys.length > 50 || body.keys.some(key => typeof key !== "string" || key.length > 200)) {
        throw new HttpError(400, "请确认并选择 1–50 个待清理文件");
    }
    return withAssetMutation(async () => {
        // Re-read references inside the mutation gate; the preview is never deletion authority.
        const plan = planStorageCleanup({ ...personalStorageInput(session.userId), keys: body.keys as string[] });
        let freedBytes = 0;
        for (const asset of plan.removable) freedBytes += removeStoredAssetRecord(asset).freedBytes;
        return json({ deletedCount: plan.removable.length, freedBytes, skippedCount: plan.skipped.length }, 200, { "Cache-Control": "private, no-store" });
    });
}

async function removeAsset(session: SessionPayload, key: string, allowReferenced = false) {
    return withAssetMutation(async () => {
        const asset = ownedAsset(session.userId, key);
        if (!allowReferenced && collectLiveAssetReferences().has(assetReferenceId(asset.userId, asset.key))) throw new HttpError(409, "素材仍被画布、历史商品项目、藏卷阁或生成历史使用，请先移除相关引用");
        removeStoredAssetRecord(asset);
    });
}

function removeStoredAssetRecord(asset: StoredAsset) {
    const paths = [assetPath(asset.userId, asset.key)];
    const legacyPath = legacyAssetPath(asset.userId, asset.key);
    if (!legacyAssetPathShared(asset.userId, asset.key)) paths.push(legacyPath);
    appDatabase.deleteAsset(asset.userId, asset.key);
    delete state.assets[assetKey(asset.userId, asset.key)];
    assetBytesByUser.set(asset.userId, Math.max(0, (assetBytesByUser.get(asset.userId) || 0) - asset.bytes));
    let removedFiles = 0;
    let freedBytes = 0;
    for (const path of new Set(paths)) {
        if (!existsSync(path)) continue;
        try {
            const bytes = statSync(path).size;
            unlinkSync(path);
            removedFiles += 1;
            freedBytes += bytes;
        } catch (error) {
            console.warn(
                JSON.stringify({
                    event: "asset_file_cleanup_failed",
                    userId: asset.userId,
                    key: asset.key,
                    message: error instanceof Error ? error.message : "unknown error",
                }),
            );
        }
    }
    return { removedFiles, freedBytes };
}

function startAssetGarbageCollector() {
    if (!ASSET_GC_ENABLED) return;
    scheduleAssetGarbageCollection(ASSET_GC_START_DELAY_MS);
}

function scheduleAssetGarbageCollection(delayMs: number) {
    if (!ASSET_GC_ENABLED || shuttingDown) return;
    if (assetGcTimer) clearTimeout(assetGcTimer);
    assetGcTimer = setTimeout(() => {
        assetGcTimer = undefined;
        void runAssetGarbageCollection();
    }, delayMs);
}

async function runAssetGarbageCollection() {
    if (assetGcStatus.running || shuttingDown) return;
    assetGcStatus.running = true;
    assetGcStatus.lastAttemptAt = Date.now();
    assetGcStatus.lastError = undefined;
    try {
        const result = await withAssetMutation(async () => {
            const now = Date.now();
            const referenced = collectLiveAssetReferences();
            const candidates = garbageCollectableAssets(Object.values(state.assets), referenced, now, ASSET_GC_GRACE_MS);
            let removedFiles = 0;
            let freedBytes = 0;
            for (const asset of candidates) {
                const removed = removeStoredAssetRecord(asset);
                removedFiles += removed.removedFiles;
                freedBytes += removed.freedBytes;
            }
            const untracked = pruneUntrackedAssetFiles(now);
            return {
                removedAssets: candidates.length,
                removedFiles: removedFiles + untracked.removedFiles,
                freedBytes: freedBytes + untracked.freedBytes,
            };
        });
        assetGcStatus.lastCompletedAt = Date.now();
        assetGcStatus.lastRemovedAssets = result.removedAssets;
        assetGcStatus.lastRemovedFiles = result.removedFiles;
        assetGcStatus.lastFreedBytes = result.freedBytes;
        console.info(JSON.stringify({ event: "asset_gc_completed", ...result }));
    } catch (error) {
        assetGcStatus.lastError = error instanceof Error ? error.message : "unknown error";
        console.error(JSON.stringify({ event: "asset_gc_failed", message: assetGcStatus.lastError }));
    } finally {
        assetGcStatus.running = false;
        scheduleAssetGarbageCollection(ASSET_GC_INTERVAL_HOURS * 60 * 60_000);
    }
}

function collectLiveAssetReferences() {
    const referenced = new Set<string>();
    const userIds = new Set([
        ...Object.keys(state.users),
        ...Object.keys(state.projects),
        ...Object.values(state.assets).map((asset) => asset.userId),
    ]);
    for (const userId of userIds) {
        const roots: unknown[] = [
            ...Object.values(state.projects[userId] || {}).map((project) => project.project),
            ...appDatabase.loadAssetLibrary(userId).items.map((item) => item.payload),
            ...appDatabase.loadGenerationHistory(userId, "image").map((item) => item.payload),
            ...appDatabase.loadGenerationHistory(userId, "video").map((item) => item.payload),
            ...legacyProductAssetReferenceRoots(userId),
            ...(chat?.assetReferenceRoots(userId) || []),
            ...(colorAlchemy?.assetReferenceRoots(userId) || []),
        ];
        const avatarKey = state.assets[assetKey(userId, AVATAR_ASSET_KEY)] ? AVATAR_ASSET_KEY : undefined;
        for (const id of collectReferencedAssetIds(userId, roots, avatarKey)) referenced.add(id);
    }
    return referenced;
}

function legacyProductAssetReferenceRoots(userId: string) {
    if (!appDatabase.raw) return [];
    try {
        return appDatabase.raw
            .query(
                "SELECT source_asset_key AS storageKey FROM product_projects WHERE user_id = ? UNION ALL SELECT asset_key AS storageKey FROM product_generations WHERE user_id = ? AND asset_key IS NOT NULL",
            )
            .all(userId, userId) as Array<{ storageKey: string }>;
    } catch {
        return [];
    }
}

function pruneUntrackedAssetFiles(now: number) {
    const expectedPaths = new Set<string>();
    for (const asset of Object.values(state.assets)) {
        expectedPaths.add(resolve(assetPath(asset.userId, asset.key)));
        expectedPaths.add(resolve(legacyAssetPath(asset.userId, asset.key)));
    }
    const cutoff = now - ASSET_GC_GRACE_MS;
    let removedFiles = 0;
    let freedBytes = 0;
    for (const directory of readdirSync(ASSET_ROOT, { withFileTypes: true })) {
        if (!directory.isDirectory()) continue;
        const directoryPath = join(ASSET_ROOT, directory.name);
        for (const entry of readdirSync(directoryPath, { withFileTypes: true })) {
            if (!entry.isFile()) continue;
            const path = resolve(directoryPath, entry.name);
            if (expectedPaths.has(path)) continue;
            try {
                const stats = statSync(path);
                if (stats.mtimeMs > cutoff) continue;
                unlinkSync(path);
                removedFiles += 1;
                freedBytes += stats.size;
            } catch (error) {
                console.warn(
                    JSON.stringify({
                        event: "untracked_asset_file_cleanup_failed",
                        path,
                        message: error instanceof Error ? error.message : "unknown error",
                    }),
                );
            }
        }
    }
    return { removedFiles, freedBytes };
}

function publicAsset(asset: StoredAsset) {
    return {
        key: asset.key,
        url: assetUrl(asset.key, asset.createdAt),
        mimeType: asset.mimeType,
        bytes: asset.bytes,
        createdAt: asset.createdAt,
    };
}

function avatarUrlFor(userId: string) {
    const asset = state.assets[assetKey(userId, AVATAR_ASSET_KEY)];
    return asset ? `/api/profile/avatar/${encodeURIComponent(userId)}?v=${asset.createdAt}` : "";
}

function assetUrl(key: string, version?: number) {
    return `/api/assets/${encodeURIComponent(key)}${version ? `?v=${version}` : ""}`;
}

type ImageJobRequestBody = Omit<Partial<ImageJobInput>, "references" | "mask" | "dispatch"> & {
    clientReport?: ImageClientReport;
    references?: unknown;
    mask?: unknown;
};

type PreparedImageJobReference =
    | { kind: "data"; dataUrl: string; bytes: number }
    | { kind: "asset"; sourcePath: string; mimeType: string; bytes: number };

async function createImageJob(request: Request, session: SessionPayload, requestId: string) {
    const idempotencyKey = requiredIdempotencyKey(request);
    const jobId = imageSubmissionJobId(session.userId, idempotencyKey);
    const existingBeforeRead = state.jobs[jobId];
    if (existingBeforeRead) return json({ job: publicJob(existingBeforeRead) }, 200);
    assertUnusedImageJobId(jobId);
    const body = await readJson<ImageJobRequestBody>(request, MAX_IMAGE_JOB_JSON_BYTES);
    const channelId = String(body.channelId || "");
    const channel = platformChannel(channelId);
    const count = Math.max(1, Math.min(10, Math.floor(Number(body.count) || 1)));
    const references = Array.isArray(body.references) ? body.references.map((reference) => prepareImageJobReference(session.userId, reference)) : [];
    if (references.length > 16) throw new HttpError(400, "参考图最多 16 张");
    const mask = body.mask ? prepareImageJobReference(session.userId, body.mask) : undefined;
    const preserveOutsideMask = body.preserveOutsideMask === true ? true : undefined;
    const referenceBytes = imageJobReferenceTotalBytes(references, mask);
    if (referenceBytes > MAX_IMAGE_REFERENCE_TOTAL_BYTES)
        throw new HttpError(413, `参考图与蒙版总大小不能超过 ${Math.floor(MAX_IMAGE_REFERENCE_TOTAL_BYTES / 1024 / 1024)} MB`);
    const prompt = String(body.prompt || "").trim();
    if (!prompt) throw new HttpError(400, "提示词不能为空");
    if (prompt.length > MAX_PROMPT_CHARS) throw new HttpError(400, `提示词不能超过 ${MAX_PROMPT_CHARS.toLocaleString()} 个字符`);
    assertDiskCapacity(referenceBytes);
    const existing = state.jobs[jobId];
    if (existing) return json({ job: publicJob(existing) }, 200);
    assertUnusedImageJobId(jobId);
    const model = String(body.model || "").trim();
    if (!model) throw new HttpError(400, "模型不能为空");
    const configuredModel = assertPlatformModelAllowed(channelId, model, "image");
    const resolution = optionalString(body.quality);
    const isUuGptImage2 = isUuAsyncGptImage2Channel(channel.baseUrl, model);
    const requestedImageQuality = normalizeImageQuality(body.imageQuality);
    const requestedImageOutputFormat = normalizeImageOutputFormat(body.imageOutputFormat);
    const size = optionalString(body.size);
    const background = optionalString(body.background);
    try {
        validateImageRequest(resolveImageModelCapabilityProfile(model, channel.apiFormat, channel.baseUrl, configuredModel.imageCapabilities).capabilities, {
            resolution,
            imageQuality: requestedImageQuality,
            imageOutputFormat: requestedImageOutputFormat,
            size,
            background,
            referenceCount: references.length,
            count,
        });
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "生图参数超出渠道能力范围");
    }
    if (preserveOutsideMask) {
        if (!references[0] || !mask || count !== 1) throw new HttpError(400, "局部编辑需要原图和选区蒙版，每次生成一张");
        const file = (reference: PreparedImageJobReference) => reference.kind === "asset" ? reference.sourcePath : Buffer.from(parseDataUrl(reference.dataUrl).base64, "base64");
        try {
            await assertLocalEditInputs(file(references[0]), file(mask));
        } catch {
            throw new HttpError(400, "请选择可读取的原图和同尺寸的透明选区蒙版");
        }
        const existingAfterValidation = state.jobs[jobId];
        if (existingAfterValidation) return json({ job: publicJob(existingAfterValidation) }, 200);
        assertUnusedImageJobId(jobId);
    }
    const imageQuality = requestedImageQuality;
    const imageOutputFormat = isUuGptImage2 ? undefined : requestedImageOutputFormat;
    cultivation?.reserveGeneration({
        jobId,
        userId: session.userId,
        channelId,
        model,
        count,
        allowPaidImages: true,
        quality: resolution,
        referenceCount: references.length,
        hasMask: Boolean(body.mask),
        activeJobs: activeUserJobs(session.userId),
    });
    try {
        const input: ImageJobInput = {
            userId: session.userId,
            channelId,
            apiFormat: channel.apiFormat,
            model,
            prompt,
            count,
            quality: resolution,
            imageQuality,
            imageOutputFormat,
            size,
            background,
            references: references.map((reference, index) => persistPreparedImageJobReference(session.userId, jobId, index, reference)),
            mask: mask ? persistPreparedImageJobReference(session.userId, jobId, 10_000, mask) : undefined,
            preserveOutsideMask,
            source: normalizeJobSource(body.source),
            dispatch: newDispatch(requestId, references.length, body.clientReport),
        };
        const job = imageQueue.add(input, jobId);
        return json({ job: publicJob(job) }, 202);
    } catch (error) {
        cleanupJobFilesFor(session.userId, jobId);
        cultivation?.refundGeneration(jobId, "job creation failed");
        throw error;
    }
}

function prepareImageJobReference(userId: string, value: unknown): PreparedImageJobReference {
    let parsed: ReturnType<typeof parseClientImageJobReference>;
    try {
        parsed = parseClientImageJobReference(value);
    } catch (error) {
        if (error instanceof ImageJobReferenceInputError) throw new HttpError(400, error.message);
        throw error;
    }
    if (parsed.kind === "data") return { kind: "data", dataUrl: parsed.dataUrl, bytes: assertSafeDataImage(parsed.dataUrl) };

    const asset = ownedAsset(userId, parsed.assetKey);
    if (!isAllowedImageMimeType(asset.mimeType)) throw new HttpError(400, "参考图素材格式无效");
    const sourcePath = existingAssetPath(userId, asset.key);
    if (!sourcePath) throw new HttpError(404, "参考图素材文件不存在");
    const bytes = statSync(sourcePath).size;
    if (!bytes) throw new HttpError(400, "参考图素材文件为空");
    if (bytes > MAX_IMAGE_ASSET_BYTES) throw new HttpError(413, "单张参考图不能超过 16 MB");
    return { kind: "asset", sourcePath, mimeType: asset.mimeType, bytes };
}

function persistPreparedImageJobReference(userId: string, jobId: string, index: number, reference: PreparedImageJobReference): StoredImageReference {
    if (reference.kind === "data") return persistReference(DATA_DIR, userId, jobId, index, reference.dataUrl);
    const relativePath = join("job-references", safeSegment(userId), safeSegment(jobId), `${index}.bin`);
    const absolutePath = join(DATA_DIR, relativePath);
    mkdirSync(join(DATA_DIR, "job-references", safeSegment(userId), safeSegment(jobId)), { recursive: true });
    copyFileSync(reference.sourcePath, absolutePath);
    return { path: relativePath.replaceAll("\\", "/"), mimeType: reference.mimeType, bytes: reference.bytes };
}

function listJobs(session: SessionPayload) {
    const hiddenJobIds = new Set([
        ...appDatabase.loadGenerationHistoryTombstones(session.userId, "image").flatMap((item) => item.jobIds),
        ...appDatabase.loadGenerationHistoryTombstones(session.userId, "video").flatMap((item) => item.jobIds),
    ]);
    return json({
        items: imageQueue
            .list()
            .filter((job) => job.input.userId === session.userId && !hiddenJobIds.has(job.id))
            .map(publicJob),
    });
}

function canvasJobReceipt(url: URL, session: SessionPayload) {
    const projectId = url.searchParams.get("projectId");
    const nodeId = url.searchParams.get("nodeId");
    const after = url.searchParams.get("after") || "";
    if (!projectId || !nodeId || [projectId, nodeId, after].some((id) => id.length > 256)) throw new HttpError(400, "画布任务信息无效");
    const idempotencyKey = createHash("sha256").update(JSON.stringify(["canvas-image-v1", projectId, nodeId, after])).digest("hex");
    const jobId = imageSubmissionJobId(session.userId, idempotencyKey);
    return json({ idempotencyKey, jobId: state.jobs[jobId]?.input.userId === session.userId ? jobId : null }, 200, { "Cache-Control": "private, no-store" });
}

function imageSubmissionJobId(userId: string, key: string) {
    return createHash("sha256").update(`${userId}:${key}`).digest("hex");
}

function getJob(session: SessionPayload, id: string) {
    const job = ownedJob(session.userId, id);
    return json({ job: publicJob(job) });
}

async function retryJob(request: Request, session: SessionPayload, id: string, requestId: string) {
    const source = ownedJob(session.userId, id);
    if (source.status === "queued" || source.status === "running") throw new HttpError(409, "任务仍在运行");
    const idempotencyKey = requiredIdempotencyKey(request);
    if (source.input.preserveOutsideMask && source.status === "succeeded") return json({ job: publicJob(source) }, 200);
    const jobId = createHash("sha256").update(`${session.userId}:retry:${id}:${idempotencyKey}`).digest("hex");
    const existing = state.jobs[jobId];
    if (existing) return json({ job: publicJob(existing) }, 200);
    assertUnusedImageJobId(jobId);
    const originalId = source.input.retryOf || id;
    const attempts = imageQueue.list().filter((job) => job.input.userId === session.userId && (job.id === originalId || job.input.retryOf === originalId));
    const activeRetry = attempts.find((job) => job.status === "queued" || job.status === "running");
    if (activeRetry) return json({ job: publicJob(activeRetry) }, 200);
    const upstream = reusableImageTask(source.input);
    if (!upstream && (hasUnconfirmedImageSubmission(source) || attempts.some(hasUnconfirmedImageSubmission))) throw new HttpError(409, IMAGE_SUBMISSION_UNCONFIRMED);
    const sameTask = upstream ? attempts.filter((job) => job.input.upstream?.provider === upstream.provider && job.input.upstream.taskId === upstream.taskId) : [];
    const recovered = sameTask.find((job) => job.status === "succeeded" && job.result);
    if (recovered) return json({ job: publicJob(recovered) }, 200);
    const referenceBytes = imageJobReferenceTotalBytes(
        source.input.references.map((reference) => ({ bytes: storedImageReferenceBytes(reference) })),
        source.input.mask ? { bytes: storedImageReferenceBytes(source.input.mask) } : undefined,
    );
    if (referenceBytes > MAX_IMAGE_REFERENCE_TOTAL_BYTES)
        throw new HttpError(413, `参考图与蒙版总大小不能超过 ${Math.floor(MAX_IMAGE_REFERENCE_TOTAL_BYTES / 1024 / 1024)} MB`);
    assertDiskCapacity(referenceBytes);
    // A result can have settled before the completed job was durably saved.
    const recoveryOnly = sameTask.some((job) => (cultivation?.getGenerationUsage(job.id)?.successCount || 0) > 0);
    if (!recoveryOnly)
        cultivation?.reserveGeneration({
            jobId,
            userId: session.userId,
            channelId: source.input.channelId,
            model: source.input.model,
            count: source.input.count,
            allowPaidImages: true,
            quality: source.input.quality,
            referenceCount: source.input.references.length,
            hasMask: Boolean(source.input.mask),
            activeJobs: activeUserJobs(session.userId),
        });
    try {
        const input = copyImageJobInputForRetry(source.input, jobId, id, recoveryOnly);
        if (!input.upstream) input.dispatch = newDispatch(requestId, input.references.length);
        const job = imageQueue.add(input, jobId);
        return json({ job: publicJob(job) }, 202);
    } catch (error) {
        cleanupJobFilesFor(session.userId, jobId);
        if (!recoveryOnly) cultivation?.refundGeneration(jobId, "retry job creation failed");
        throw error;
    }
}

function assertUnusedImageJobId(jobId: string) {
    // Usage survives task removal and refunds, so a consumed key cannot submit again.
    if (cultivation?.getGenerationUsage(jobId)) throw new HttpError(409, "该生图请求已处理，请重新发起生成");
}

async function recoverJobResult(session: SessionPayload, id: string) {
    const source = ownedJob(session.userId, id);
    if (source.status !== "succeeded" || !source.result) throw new HttpError(409, "任务尚未生成可恢复的结果");
    if (!hasDeferredImageResults(source.result.images)) return json({ job: publicJob(source), recovered: 0, recoveryPending: false });
    clearJobImageRecovery(id);
    const outcome = await recoverJobImages(id);
    const job = imageQueue.get(id) || source;
    if (outcome.remaining) scheduleJobImageRecovery(id);
    return json({ job: publicJob(job), recovered: outcome.recovered, recoveryPending: outcome.remaining > 0, lastError: outcome.lastError }, outcome.remaining ? 202 : 200);
}

async function archiveJobResultImage(request: Request, session: SessionPayload, id: string) {
    const { form, file } = await readAssetUploadForm(request, MAX_REQUEST_BYTES, MAX_UPSTREAM_IMAGE_BYTES, "归档图片请求过大", "归档图片不能超过 32 MB");
    const imageId = String(form.get("imageId") || "").trim();
    if (!imageId) throw new HttpError(400, "归档图片 ID 缺失");
    return jobImageMutationExecutor.run(id, async () => {
        const job = ownedJob(session.userId, id);
        if (job.status !== "succeeded" || !job.result) throw new HttpError(409, "任务尚未生成可归档的结果");
        const imageIndex = job.result.images.findIndex((image) => image.id === imageId);
        if (imageIndex < 0) throw new HttpError(404, "待归档图片不存在");
        const current = job.result.images[imageIndex];
        if (current.persisted !== false) return json({ job: publicJob(job), image: current, archived: false });
        if (!isRelayEligibleResultUrl(current.dataUrl)) throw new HttpError(409, "该图片不支持浏览器归档");

        clearJobImageRecovery(job.id);
        const persisted = await persistJobImageBlob(session.userId, job.id, file, current.durationMs, request.signal, job.input);
        const archived = { ...persisted, id: current.id, persisted: true, expiresAt: undefined };
        job.result = {
            ...job.result,
            images: job.result.images.map((image, index) => (index === imageIndex ? archived : image)),
            recoveryPending: job.result.images.some((image, index) => index !== imageIndex && image.persisted === false),
        };
        await imageQueue.touch(job.id);
        return json({ job: publicJob(job), image: archived, archived: true });
    });
}

function scheduleJobImageRecovery(jobId: string, attempt = 0) {
    if (attempt >= RESULT_IMAGE_RECOVERY_DELAYS_MS.length || imageRecoveryTimers.has(jobId)) return;
    const job = imageQueue.get(jobId);
    if (!job?.result || !hasServerRecoverableDeferredImages(job.result.images)) return;
    const timer = setTimeout(() => {
        imageRecoveryTimers.delete(jobId);
        void recoverJobImages(jobId).then((outcome) => {
            if (outcome.remaining) scheduleJobImageRecovery(jobId, attempt + 1);
        });
    }, RESULT_IMAGE_RECOVERY_DELAYS_MS[attempt]);
    (timer as ReturnType<typeof setTimeout> & { unref?: () => void }).unref?.();
    imageRecoveryTimers.set(jobId, timer);
}

function clearJobImageRecovery(jobId: string) {
    const timer = imageRecoveryTimers.get(jobId);
    if (timer) clearTimeout(timer);
    imageRecoveryTimers.delete(jobId);
}

function recoverJobImages(jobId: string) {
    const existing = imageRecoveryRuns.get(jobId);
    if (existing) return existing;
    const operation = jobImageMutationExecutor.run(jobId, () => performJobImageRecovery(jobId)).finally(() => imageRecoveryRuns.delete(jobId));
    imageRecoveryRuns.set(jobId, operation);
    return operation;
}

async function performJobImageRecovery(jobId: string): Promise<ImageRecoveryResult> {
    const job = imageQueue.get(jobId);
    if (!job?.result || job.status !== "succeeded" || !hasDeferredImageResults(job.result.images)) return { recovered: 0, remaining: 0 };
    const remainingBeforeRecovery = job.result.images.filter((image) => image.persisted === false).length;
    if (!hasServerRecoverableDeferredImages(job.result.images)) {
        return { recovered: 0, remaining: remainingBeforeRecovery, lastError: "等待浏览器完成结果归档" };
    }
    const useSadaiUrlResult = job.input.apiFormat === "openai" && (isSadaiImage25Channel(resolvePlatformChannel(state, job.input.channelId)?.baseUrl || "", job.input.model) || sadaiUrl26Enabled(job.input.apiFormat, sadaiUrl26Capability, job.input.channelId, resolvePlatformChannel(state, job.input.channelId)?.baseUrl || "", job.input.model));
    let lastError = "";
    const outcome = await recoverDeferredImageResults(job.result.images, async (image) => {
        const url = assertAllowedUpstreamUrl(image.dataUrl);
        if (url.protocol !== "https:") throw new Error("临时图片地址不安全");
        const usesRelay = Boolean(RESULT_IMAGE_RELAY_CONFIG && isRelayEligibleResultUrl(url));
        try {
            if (usesRelay && !RESULT_IMAGE_RELAY_SERVER_DOWNLOAD) throw new Error("等待浏览器完成结果归档");
            return await persistJobImage(job.input.userId, job.id, url.toString(), image.durationMs, new AbortController().signal, {
                downloadTimeoutMs: usesRelay ? RESULT_IMAGE_RELAY_DOWNLOAD_TIMEOUT_MS : useSadaiUrlResult ? 180_000 : RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS,
                downloadAttempts: 1,
                ...(job.input.preserveOutsideMask ? { input: job.input } : {}),
            });
        } catch (error) {
            lastError = error instanceof Error ? error.message : "结果图片仍无法连接";
            throw error;
        }
    });
    if (outcome.recovered) {
        job.result = { ...job.result, images: outcome.images, recoveryPending: outcome.remaining > 0 };
        await imageQueue.touch(job.id);
        console.info(JSON.stringify({ event: "job_image_recovered", jobId, recovered: outcome.recovered, remaining: outcome.remaining }));
    }
    return { recovered: outcome.recovered, remaining: outcome.remaining, ...(lastError ? { lastError } : {}) };
}

function hasServerRecoverableDeferredImages(images: ImageJobImage[]) {
    return images.some((image) => {
        if (image.persisted !== false || !/^https:\/\//i.test(image.dataUrl)) return false;
        return !(RESULT_IMAGE_RELAY_CONFIG && isRelayEligibleResultUrl(image.dataUrl) && !RESULT_IMAGE_RELAY_SERVER_DOWNLOAD);
    });
}

function storedImageReferenceBytes(reference: string | StoredImageReference) {
    return typeof reference === "string" ? assertSafeDataImage(reference) : reference.bytes;
}

function reusableImageTask(input: ImageJobInput) {
    const upstream = input.upstream;
    return upstream?.taskId && upstream.status !== "failed" && upstream.status !== "canceled" ? upstream : undefined;
}

function hasUnconfirmedImageSubmission(job: StoredImageJob) {
    const localEditTimedOut = job.error === "上游接口响应超时" && job.input.preserveOutsideMask && Boolean(job.input.mask);
    return !job.input.upstream?.taskId && (job.input.submissionUnconfirmed || isImageSubmissionUnconfirmed(job.error) || job.error === "The operation timed out." || localEditTimedOut);
}

function copyImageJobInputForRetry(input: ImageJobInput, jobId: string, retryOf: string, recoveryOnly = false): ImageJobInput {
    const references: StoredImageReference[] = [];
    for (const [index, reference] of input.references.entries()) references.push(copyStoredImageReferenceForRetry(input.userId, jobId, index, reference));
    const mask = input.mask ? copyStoredImageReferenceForRetry(input.userId, jobId, 10_000, input.mask) : undefined;
    const upstream = reusableImageTask(input);
    return { ...input, references, mask, dispatch: undefined, retryOf: input.retryOf || retryOf, recoveryOnly: recoveryOnly || undefined, submissionUnconfirmed: undefined, upstream: upstream && { ...upstream } };
}

function copyStoredImageReferenceForRetry(userId: string, jobId: string, index: number, reference: string | StoredImageReference) {
    if (typeof reference === "string") return persistReference(DATA_DIR, userId, jobId, index, reference);
    const sourcePath = resolve(DATA_DIR, reference.path);
    if (!(sourcePath === DATA_DIR || sourcePath.startsWith(`${DATA_DIR}${sep}`)) || !existsSync(sourcePath)) throw new HttpError(404, "参考图文件不存在");
    return persistPreparedImageJobReference(userId, jobId, index, {
        kind: "asset",
        sourcePath,
        mimeType: reference.mimeType,
        bytes: reference.bytes,
    });
}

async function deleteJob(url: URL, session: SessionPayload, id: string) {
    const job = ownedJob(session.userId, id);
    if (["queued", "running"].includes(job.status)) {
        if (job.input.submissionUnconfirmed && !job.input.upstream?.taskId) throw new HttpError(409, "渠道还在确认提交，请等任务开始生成后再取消");
        if (hasUuAsyncTask(job.input)) {
            if (job.input.upstream.status === "succeeded") throw new HttpError(409, "图片已经生成，请等待结果保存");
            let cancellation = uuImageCancellations.get(id);
            if (!cancellation) {
                cancellation = cancelUuImageJob(job).finally(() => uuImageCancellations.delete(id));
                uuImageCancellations.set(id, cancellation);
            }
            await cancellation;
        } else cancelImageJob(job);
        return json({ job: publicJob(job) });
    }
    if (url.searchParams.get("remove") === "1") {
        if (!imageQueue.remove(id)) throw new HttpError(409, "任务仍在运行，无法移除");
        clearJobImageRecovery(id);
        delete state.jobs[id];
        appDatabase.deleteJob(id);
        cleanupJobFiles(job);
        return new Response(null, { status: 204 });
    }
    return json({ job: publicJob(job) });
}

function cancelImageJob(job: StoredImageJob, refundReason?: string) {
    const previousStatus = job.status;
    if (!imageQueue.cancel(job.id) || job.input.recoveryOnly) return;
    if (refundReason || previousStatus === "queued") cultivation?.refundGeneration(job.id, refundReason || "user canceled before submission");
    else cultivation?.consumeGeneration(job.id, Math.max(0, Date.now() - (job.startedAt || Date.now())));
}

function publicJob(job: StoredImageJob) {
    const channel = resolvePlatformChannel(state, job.input.channelId);
    const usesUuAsync =
        job.input.apiFormat === "openai" &&
        (hasUuAsyncTask(job.input) ||
            (uuAsyncCapabilityRegistry.canSubmit(uuAsyncCapabilityKey(job.input.channelId, job.input.model)) &&
                Boolean(channel && supportsUuAsyncRequest(channel.baseUrl, job.input))));
    const phase = job.status === "queued" ? "queued" : job.status !== "running" ? "completed" : imageJobPhases.get(job.id) || (job.input.submissionUnconfirmed || (usesUuAsync && !hasUuAsyncTask(job.input)) ? "submitting" : "waiting_upstream");
    const result = job.result
        ? {
              ...job.result,
              images: job.result.images.map((image) => ({
                  ...image,
                  ...(image.persisted === false && RESULT_IMAGE_RELAY_CONFIG && isRelayEligibleResultUrl(image.dataUrl)
                      ? { recoveryUrl: resultImageDownloadUrl(image.dataUrl, RESULT_IMAGE_RELAY_CONFIG) }
                      : {}),
              })),
          }
        : undefined;
    return {
        id: job.id,
        status: job.status,
        phase,
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        error: (job.status === "failed" || job.status === "canceled") && hasUnconfirmedImageSubmission(job) ? IMAGE_SUBMISSION_UNCONFIRMED : job.error,
        prompt: job.input.prompt,
        model: job.input.model,
        count: job.input.count,
        channelId: job.input.channelId,
        quality: job.input.quality,
        imageQuality: job.input.imageQuality,
        imageOutputFormat: job.input.imageOutputFormat,
        size: job.input.size,
        background: job.input.background,
        hasMask: job.input.mask ? true : undefined,
        preserveOutsideMask: job.input.preserveOutsideMask,
        source: job.input.source,
        previewImages: ["queued", "running"].includes(job.status) ? job.input.upstream?.previewImages : undefined,
        result,
    };
}

async function runImageJob(input: ImageJobInput, signal: AbortSignal, job: QueueJob<ImageJobInput, ImageJobOutput>) {
    const startedAt = Date.now();
    let upstreamFinishedAt: number | undefined;
    let outcome: ImagePerformanceOutcome = "failed";
    let useSadaiAsync = false;
    const upstreamRequestId = input.retryOf || job.id;
    try {
        const channel = platformChannel(input.channelId);
        const apiKey = decryptChannelApiKey(channel);
        const useUuAsync =
            input.apiFormat === "openai" &&
            !hasSadaiAsyncTask(input) &&
            (hasUuAsyncTask(input) ||
                (uuAsyncCapabilityRegistry.canSubmit(uuAsyncCapabilityKey(input.channelId, input.model)) &&
                    supportsUuAsyncRequest(channel.baseUrl, input)));
        useSadaiAsync =
            input.apiFormat === "openai" &&
            (hasSadaiAsyncTask(input) || (!input.mask &&
                isSadaiImage26Channel(channel.baseUrl, input.model) &&
                sadaiAsyncCapability.canSubmit(`sadai:${input.channelId}:${input.model.trim().toLowerCase()}`)));
        const rawImages =
            input.apiFormat === "gemini"
                ? await generateGeminiImages(channel, apiKey, await materializeImageInput(input), signal, upstreamRequestId)
                : useUuAsync
                  ? isUuAsyncUrlChannel(channel.baseUrl, input.model)
                      ? await generateUuAsyncImages(channel, apiKey, input, job, signal, upstreamRequestId)
                      : await uuImageChannelScheduler.run(input.channelId, signal, () => generateUuAsyncImages(channel, apiKey, input, job, signal, upstreamRequestId))
                  : useSadaiAsync
                    ? await generateSadaiAsyncImages(channel, apiKey, input, job, signal, upstreamRequestId)
                    : await generateOpenAiImages(channel, apiKey, await materializeImageInput(input), signal, upstreamRequestId);
        upstreamFinishedAt = Date.now();
        imageJobPhases.set(job.id, "persisting");
        const images: ImageJobImage[] = [];
        const uuDimensions = useUuAsync && isUuAsyncGptImage2Channel(channel.baseUrl, input.model) ? resolveUuAsyncImageSize(input.size, input.quality) : undefined;
        const useSadaiUrlResult = input.apiFormat === "openai" && (isSadaiImage25Channel(channel.baseUrl, input.model) || sadaiUrl26Enabled(input.apiFormat, sadaiUrl26Capability, input.channelId, channel.baseUrl, input.model));
        for (const raw of input.preserveOutsideMask ? rawImages.slice(0, 1) : rawImages) {
            if (signal.aborted || job.status === "canceled") throw abortError(signal);
            const durationMs = Date.now() - startedAt;
            if (isRelayEligibleResultUrl(raw) || (useSadaiUrlResult && /^https?:\/\//i.test(raw))) {
                const url = assertAllowedUpstreamUrl(raw);
                const preview = hasSadaiAsyncTask(input) ? input.upstream.previewImages?.find(image => image.dataUrl === url.toString()) : undefined;
                images.push(
                    preview ? { ...preview, durationMs } : createDeferredImageResult({
                        id: randomUUID(),
                        url: url.toString(),
                        durationMs,
                        ...(uuDimensions || {}),
                        ...(input.upstream?.expiresAt ? { expiresAt: input.upstream.expiresAt } : {}),
                    }),
                );
                continue;
            }
            try {
                images.push(
                    await persistJobImage(
                        input.userId,
                        job.id,
                        raw,
                        durationMs,
                        signal,
                        raw.startsWith("data:") && !input.preserveOutsideMask ? undefined : {
                            downloadTimeoutMs: RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS,
                            downloadAttempts: 1,
                            ...(input.preserveOutsideMask ? { input } : {}),
                        },
                    ),
                );
            } catch (error) {
                if (!/^https:\/\//i.test(raw) || !isRecoverableImageResultError(error)) throw error;
                const url = assertAllowedUpstreamUrl(raw);
                if (url.protocol !== "https:") throw error;
                images.push(
                    createDeferredImageResult({
                        id: randomUUID(),
                        url: url.toString(),
                        durationMs,
                        ...(uuDimensions || {}),
                        ...(useUuAsync && input.upstream?.expiresAt ? { expiresAt: input.upstream.expiresAt } : {}),
                    }),
                );
            }
        }
        if (!images.length) throw new Error("上游接口没有返回图片");
        const recoveryPending = hasDeferredImageResults(images);
        const result = {
            images,
            successCount: images.length,
            failCount: Math.max(0, input.count - images.length),
            durationMs: Date.now() - startedAt,
            ...(recoveryPending ? { recoveryPending: true } : {}),
        };
        if (!input.recoveryOnly)
            cultivation?.settleGeneration({
                jobId: job.id,
                successCount: result.successCount,
                failCount: result.failCount,
                durationMs: result.durationMs,
            });
        outcome = "succeeded";
        return result;
    } catch (error) {
        cleanupJobOutputFilesFor(input.userId, job.id);
        if (job.status !== "canceled" && !input.recoveryOnly) cultivation?.refundGeneration(job.id, error instanceof Error ? error.message : "generation failed");
        throw error;
    } finally {
        imageJobPhases.delete(job.id);
        if (signal.aborted || job.status === "canceled") outcome = "canceled";
        const finishedAt = Date.now();
        const timing = { queueMs: Math.max(0, (job.startedAt || startedAt) - job.createdAt),
            upstreamMs: Math.max(0, (upstreamFinishedAt ?? finishedAt) - startedAt),
            persistenceMs: upstreamFinishedAt === undefined ? 0 : Math.max(0, finishedAt - upstreamFinishedAt),
            totalMs: Math.max(0, finishedAt - startedAt) };
        performanceMetrics.recordImage("image_job_queue", outcome, timing.queueMs);
        performanceMetrics.recordImage("image_job_upstream", outcome, timing.upstreamMs);
        if (upstreamFinishedAt !== undefined) performanceMetrics.recordImage("image_job_persistence", outcome, timing.persistenceMs);
        performanceMetrics.recordImage("image_job_total", outcome, timing.totalMs);
        console.info(JSON.stringify({ event: "image_job_timing", jobId: job.id, channelId: input.channelId, model: input.model,
            mode: hasUuAsyncTask(input) || useSadaiAsync ? "async" : "sync", outcome, ...timing }));
    }
}

async function materializeImageInput(input: ImageJobInput): Promise<RuntimeImageJobInput> {
    const references: string[] = [];
    if (input.dispatch) input.dispatch.loaded = 0;
    for (const reference of input.references) {
        references.push(await materializeStoredImage(reference));
        if (input.dispatch) input.dispatch.loaded = references.length;
    }
    return {
        ...input,
        references,
        mask: input.mask ? await materializeStoredImage(input.mask) : undefined,
    };
}

async function materializeStoredImage(reference: string | StoredImageReference) {
    if (typeof reference === "string") return reference;
    const bytes = Buffer.from(await Bun.file(storedImageReferencePath(reference)).arrayBuffer());
    return `data:${reference.mimeType};base64,${bytes.toString("base64")}`;
}

function storedImageReferencePath(reference: StoredImageReference) {
    const path = resolve(DATA_DIR, reference.path);
    if (!(path === DATA_DIR || path.startsWith(`${DATA_DIR}${sep}`)) || !existsSync(path)) throw new HttpError(404, "参考图文件不存在");
    return path;
}

type RuntimeImageJobInput = Omit<ImageJobInput, "references" | "mask"> & {
    references: string[];
    mask?: string;
};

async function recordImageSubmission(
    job: StoredImageJob,
    signal: AbortSignal,
    submit: () => Promise<NonNullable<ImageJobInput["upstream"]>>,
    rejected: (error: unknown) => boolean,
    prepare: () => ImageAttempt | undefined,
) {
    signal.throwIfAborted();
    const attempt = prepare();
    job.input.submissionUnconfirmed = true;
    try {
        await imageQueue.touch(job.id);
    } catch (error) {
        delete job.input.submissionUnconfirmed;
        throw error;
    }
    try {
        signal.throwIfAborted();
        job.input.upstream = await submit();
        if (attempt) attempt.status = "accepted";
    } catch (error) {
        if (rejected(error)) {
            if (attempt) attempt.status = "rejected";
            delete job.input.submissionUnconfirmed;
        } else if (!signal.aborted) throw new Error(IMAGE_SUBMISSION_UNCONFIRMED, { cause: error });
        throw error;
    }
    delete job.input.submissionUnconfirmed;
    await imageQueue.touch(job.id);
}

function isImageSubmissionRejection(status: number) {
    return status >= 400 && status < 500 && ![408, 409, 425].includes(status);
}

async function generateSadaiAsyncImages(channel: ChannelRecord, apiKey: string, input: ImageJobInput, job: QueueJob<ImageJobInput, ImageJobOutput>, signal: AbortSignal, upstreamRequestId: string) {
    const imageBaseUrl = sadaiImageBaseUrl(dragonImageBaseUrl(channel.baseUrl, input.model), input.model);
    const capabilityKey = `sadai:${input.channelId}:${input.model.trim().toLowerCase()}`;
    if (!hasSadaiAsyncTask(input)) {
        const runtimeInput = await materializeImageInput(input);
        const body = {
            model: input.model,
            prompt: input.prompt,
            ...buildSadaiImageRequestOptions({ model: input.model, count: input.count, size: input.size, outputResolution: input.quality || "low",
                generationQuality: input.imageQuality, references: runtimeInput.references, responseFormat: "url" }),
            ...(input.imageQuality ? { quality: input.imageQuality } : {}),
            ...(input.background ? { background: input.background } : {}),
            ...(input.imageOutputFormat ? { output_format: input.imageOutputFormat } : {}),
        };
        try {
            await recordImageSubmission(job, signal, async () => ({
                provider: "sadai-image",
                taskId: await submitSadaiAsyncTask(imageBaseUrl, apiKey, body, signal, undefined, {
                    idempotencyKey: upstreamIdempotencyKey(job.id),
                    requestTimeoutMs: runtimeInput.references.length ? REQUEST_TIMEOUT_MS : undefined,
                }),
                status: "pending",
            }), (error) => error instanceof SadaiTaskHttpError && isImageSubmissionRejection(error.status),
                () => input.dispatch && recordReferences(input.dispatch, "images", runtimeInput.references, body.images || []));
        } catch (error) {
            // Only an explicit submission endpoint 404 can safely fall back. Polling must never generate again.
            if (!(error instanceof SadaiTaskHttpError) || error.stage !== "submit" || error.status !== 404) throw error;
            sadaiAsyncCapability.disable(capabilityKey);
            console.info(JSON.stringify({ event: "sadai_async_unavailable", channelId: input.channelId, model: input.model }));
            return generateOpenAiImages(channel, apiKey, runtimeInput, signal, upstreamRequestId);
        }
    }
    const upstream = input.upstream!;
    const result = await waitForSadaiAsyncTask(imageBaseUrl, apiKey, upstream.taskId, signal, undefined, undefined, undefined, {
        onStatus: async (status) => {
            if (upstream.status === status) return;
            upstream.status = status;
            await imageQueue.touch(job.id);
        },
        onImages: async (images) => {
            if (signal.aborted || job.status !== "running") return;
            const previous = upstream.previewImages || [];
            const previews = images.map(image => {
                const key = createHash("sha256").update(`${upstream.taskId}:${image.id || image.url}`).digest("hex");
                const known = previous.find(item => item.id === key || (!image.id && item.dataUrl === image.url));
                const id = known?.id || key;
                const durationMs = known?.durationMs ?? Date.now() - (job.startedAt || Date.now());
                return { ...createDeferredImageResult({ id, url: image.url, durationMs, width: image.width || known?.width, height: image.height || known?.height }),
                    bytes: image.bytes || known?.bytes || 0, mimeType: image.mimeType || known?.mimeType || "image/png" };
            });
            if (JSON.stringify(previous) === JSON.stringify(previews)) return;
            upstream.previewImages = previews;
            await imageQueue.touch(job.id);
        },
    });
    return result.urls;
}

async function generateOpenAiImages(channel: ChannelRecord, apiKey: string, input: RuntimeImageJobInput, signal: AbortSignal, upstreamRequestId: string) {
    const requestStartedAt = Date.now();
    const headers = {
        Authorization: `Bearer ${apiKey}`,
        "Idempotency-Key": upstreamIdempotencyKey(upstreamRequestId),
    };
    // Compatible gateways do not consistently honor idempotency keys. Never replay a paid synchronous generation automatically.
    const retryPaidRequest = false;
    const imageBaseUrl = sadaiImageBaseUrl(dragonImageBaseUrl(channel.baseUrl, input.model), input.model);
    const size = resolveOpenAiImageSize(input.size, input.quality, input.model, channel.baseUrl);
    const prompt = dragonPromptWithSize(input.prompt, input.size, size, input.model, channel.baseUrl);
    const sadaiUrl26 = sadaiUrl26Enabled("openai", sadaiUrl26Capability, input.channelId, channel.baseUrl, input.model);
    const requestOptions = buildOpenAiImageRequestOptions({
        count: input.count,
        quality: input.imageQuality,
        outputFormat: input.imageOutputFormat,
        size,
        background: input.background,
        responseFormat: isDragonGptImageModel(channel.baseUrl, input.model) ? null : isUuAsyncUrlChannel(channel.baseUrl, input.model) || isSadaiImage25Channel(channel.baseUrl, input.model) || sadaiUrl26 ? "url" : undefined,
    });
    if (isDragonChatImageModel(channel.baseUrl, input.model)) {
        const outputs = await Promise.all(
            Array.from({ length: input.count }, async (_, index) => {
                return geminiImageSemaphore.run(signal, async () => {
                    const body = buildDragonChatImageRequest({ model: input.model, prompt: input.prompt, size: input.size, references: input.references });
                    const attempt = input.dispatch && recordParts(input.dispatch, "image_url", body.messages[0].content);
                    const response = await upstreamFetch(
                        buildUpstreamUrl(imageBaseUrl, "openai", "/chat/completions"),
                        {
                            method: "POST",
                            headers: { ...headers, "Content-Type": "application/json", "Idempotency-Key": upstreamIdempotencyKey(upstreamRequestId, index) },
                            body: JSON.stringify(body),
                            signal,
                        },
                        retryPaidRequest,
                    );
                    if (attempt && isImageSubmissionRejection(response.status)) attempt.status = "rejected";
                    const urls = dragonChatImageUrls(
                        await parseUpstreamJson(response, {
                            maxBytes: MAX_UPSTREAM_INLINE_IMAGE_JSON_BYTES,
                            tooLargeMessage: "上游图片响应过大，请降低单次生成数量后重试",
                        }),
                    );
                    if (attempt && urls.length) attempt.status = "accepted";
                    return urls;
                });
            }),
        );
        return outputs.flat();
    }
    let headersReceivedAt: number | undefined;
    let responseStatus: number | null = null;
    let responseType = "unknown";
    let responseBytes = 0;
    let stage = "waiting_headers";
    let outcome = "failed";
    try {
        let response: Response;
        let attempt: ImageAttempt | undefined;
        if (isSadaiImage2Channel(channel.baseUrl, input.model) && !input.mask) {
            const body = {
                model: input.model, prompt,
                ...buildSadaiImageRequestOptions({
                    count: input.count, size: input.size, outputResolution: input.quality,
                    generationQuality: input.imageQuality, references: input.references,
                }),
            };
            if (input.dispatch) attempt = recordReferences(input.dispatch, "images", input.references, body.images || []);
            response = await upstreamFetch(
                buildUpstreamUrl(imageBaseUrl, "openai", input.references.length ? "/images/edits" : "/images/generations"),
                {
                    method: "POST",
                    headers: { ...headers, "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                    signal,
                },
                retryPaidRequest,
            );
        } else if (usesJsonReferenceGeneration(channel.baseUrl, input.model, input.references.length, Boolean(input.mask))) {
            const body = { model: input.model, prompt, image: input.references, ...requestOptions };
            if (input.dispatch) attempt = recordReferences(input.dispatch, "image", input.references, body.image);
            response = await upstreamFetch(
                buildUpstreamUrl(imageBaseUrl, "openai", "/images/generations"),
                {
                    method: "POST",
                    headers: { ...headers, "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                    signal,
                },
                retryPaidRequest,
            );
        } else if (input.references.length) {
            const form = new FormData();
            form.set("model", input.model);
            form.set("prompt", prompt);
            Object.entries(requestOptions).forEach(([key, value]) => form.set(key, String(value)));
            input.references.forEach((dataUrl, index) => {
                const image = dataUrlBlob(dataUrl);
                form.append(imageEditReferenceField(input.references.length), image, `reference-${index + 1}${imageExtension(image.type)}`);
            });
            if (input.mask) {
                const mask = dataUrlBlob(input.mask);
                form.set("mask", mask, `mask${imageExtension(mask.type)}`);
            }
            if (input.dispatch) attempt = recordForm(input.dispatch, form);
            const init: UpstreamFetchInit = { method: "POST", headers, body: form, signal };
            // A masked SADAI edit can take longer than Bun's idle timeout. upstreamFetch applies the configured deadline.
            if (input.mask && input.preserveOutsideMask && isSadaiImage26Channel(channel.baseUrl, input.model)) init.timeout = false;
            response = await upstreamFetch(buildUpstreamUrl(imageBaseUrl, "openai", "/images/edits"), init, retryPaidRequest);
        } else {
            if (input.dispatch) attempt = recordReferences(input.dispatch, "image", input.references, []);
            response = await upstreamFetch(
                buildUpstreamUrl(imageBaseUrl, "openai", "/images/generations"),
                {
                    method: "POST",
                    headers: { ...headers, "Content-Type": "application/json" },
                    body: JSON.stringify({
                        model: input.model,
                        prompt,
                        ...requestOptions,
                    }),
                    signal,
                },
                retryPaidRequest,
            );
        }
        headersReceivedAt = Date.now();
        responseStatus = response.status;
        if (attempt && isImageSubmissionRejection(responseStatus)) attempt.status = "rejected";
        const mime = (response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
        responseType = !mime ? "unknown" : mime === "application/json" || mime.endsWith("+json") ? "json" : mime === "text/event-stream" ? "event-stream" : ["text/html", "application/xhtml+xml"].includes(mime) ? "html" : "other";
        stage = "reading_body";
        const payload = await parseUpstreamJson(response, {
            maxBytes: MAX_UPSTREAM_INLINE_IMAGE_JSON_BYTES,
            tooLargeMessage: "上游内嵌图片响应过大，请将单次生成张数调低后重试",
            onProgress: (bytes) => { responseBytes = bytes; },
        });
        const data = imageResponseItems(payload);
        const mimeType = imageOutputFormatMimeType(input.imageOutputFormat);
        const images = data.map((item) => imageResponseItemValue(item, mimeType)).filter(Boolean);
        if (attempt && images.length) attempt.status = "accepted";
        stage = "completed";
        outcome = "succeeded";
        return images;
    } catch (error) {
        // 2.6 的链接模式若被上游以参数/模型类错误拒绝（尚未开始生成、不产生扣费），
        // 记住该组合并自动回退 base64 重发一次，避免整次任务失败。
        if (sadaiUrl26 && responseStatus !== null && [400, 404, 422].includes(responseStatus)) {
            sadaiUrl26Capability.disable(`sadai:${input.channelId}:${input.model.trim().toLowerCase()}`);
            console.info(JSON.stringify({ event: "sadai_url_fallback", jobId: upstreamRequestId, channelId: input.channelId, model: input.model, status: responseStatus }));
            return await generateOpenAiImages(channel, apiKey, input, signal, upstreamRequestId);
        }
        throw error;
    } finally {
        const finishedAt = Date.now();
        console.info(JSON.stringify({ event: "image_upstream_timing", jobId: upstreamRequestId, channelId: input.channelId, model: input.model,
            outcome: signal.aborted ? "canceled" : outcome, stage, status: responseStatus, responseType, responseBytes,
            responseHeadersMs: headersReceivedAt === undefined ? null : headersReceivedAt - requestStartedAt,
            responseBodyMs: headersReceivedAt === undefined ? null : finishedAt - headersReceivedAt, totalMs: finishedAt - requestStartedAt }));
    }
}

async function generateUuAsyncImages(channel: ChannelRecord, apiKey: string, input: ImageJobInput, job: QueueJob<ImageJobInput, ImageJobOutput>, signal: AbortSignal, upstreamRequestId: string) {
    if (!hasUuAsyncTask(input)) {
        const runtimeInput = await materializeImageInput(input);
        const fallbackImages = await uuAsyncCapabilityRegistry.runWithFallback<string[] | undefined>(
            uuAsyncCapabilityKey(input.channelId, input.model),
            async () => {
                const submission = buildUuAsyncImageSubmission({
                    model: input.model,
                    prompt: input.prompt,
                    size: input.size,
                    resolution: input.quality,
                    generationQuality: input.imageQuality,
                    references: runtimeInput.references.map((reference) => dataUrlBlob(reference)),
                    count: input.count,
                    outputFormat: input.imageOutputFormat,
                    background: input.background,
                    mask: runtimeInput.mask ? dataUrlBlob(runtimeInput.mask) : undefined,
                });
                const submissionUrl = buildUpstreamUrl(channel.baseUrl, "openai", submission.path);
                let responseStatus: number | undefined;
                await recordImageSubmission(job, signal, async () => {
                    const response = await upstreamFetch(
                        submissionUrl,
                        {
                            method: "POST",
                            headers: {
                                Authorization: `Bearer ${apiKey}`,
                                "Idempotency-Key": upstreamIdempotencyKey(job.id),
                                ...(submission.contentType ? { "Content-Type": submission.contentType } : {}),
                            },
                            body: submission.body,
                            signal,
                        },
                        false,
                        runtimeInput.references.length || runtimeInput.mask ? REQUEST_TIMEOUT_MS : UU_ASYNC_REQUEST_TIMEOUT_MS,
                    );
                    responseStatus = response.status;
                    const task = readUuAsyncTask(await parseUpstreamJson(response));
                    if (!task.taskId) throw new Error(task.message || "UU 异步任务创建成功，但没有返回任务 ID");
                    return { provider: "uu-image", taskId: task.taskId, expiresAt: task.expiresAt, status: task.status };
                }, (error) => responseStatus !== undefined && (isImageSubmissionRejection(responseStatus) || (responseStatus >= 200 && responseStatus < 300 && isUuAsyncTasksDisabledError(error))),
                    () => input.dispatch && (submission.body instanceof FormData ? recordForm(input.dispatch, submission.body)
                        : recordReferences(input.dispatch, "images", runtimeInput.references, [])));
                return undefined;
            },
            () => generateOpenAiImages(channel, apiKey, runtimeInput, signal, `${upstreamRequestId}:uu-sync-fallback`),
        );
        if (fallbackImages) return fallbackImages;
    }
    return pollUuImageTask(channel, apiKey, input, signal, job);
}

async function pollUuImageTask(channel: ChannelRecord, apiKey: string, input: ImageJobInput, signal: AbortSignal, job: StoredImageJob) {
    if (!hasUuAsyncTask(input)) throw new Error("UU 异步任务 ID 丢失");
    const taskUrl = buildUpstreamUrl(channel.baseUrl, "openai", buildUuAsyncTaskPath(input.upstream.taskId));
    const expiresAt = Date.parse(input.upstream.expiresAt || "");
    const deadline = Math.min(Date.now() + UU_ASYNC_MAX_WAIT_MS, Number.isFinite(expiresAt) ? expiresAt : Number.POSITIVE_INFINITY);
    while (!signal.aborted) {
        if (Date.now() >= deadline) throw new Error("UU 异步生图等待超时，请稍后在任务中心重试");
        const response = await upstreamFetch(taskUrl, { headers: { Authorization: `Bearer ${apiKey}` }, signal }, true, UU_ASYNC_REQUEST_TIMEOUT_MS);
        const task = readUuAsyncTask(await parseUpstreamJson(response));
        input.upstream.status = task.status;
        input.upstream.expiresAt = task.expiresAt || input.upstream.expiresAt;
        if (task.status === "succeeded") {
            if (!task.imageUrls.length) throw new Error(task.message || "UU 异步任务完成，但没有返回图片");
            return task.imageUrls;
        }
        if (task.status === "failed") throw new Error(task.message || "UU 异步任务失败");
        if (task.status === "canceled") {
            cancelImageJob(job, uuImageCancellations.has(job.id) ? undefined : "UU 异步任务已取消");
            throw abortError(signal);
        }
        if (task.status === "unknown") throw new Error(task.message || "UU 异步任务返回了无法识别的状态");
        await waitForAbortableDelay(uuTaskPollDelay(response.headers.get("retry-after")), signal);
    }
    throw abortError(signal);
}

async function cancelUuImageJob(job: StoredImageJob) {
    try {
        await cancelUuImageTask(job.input);
    } catch (error) {
        console.warn(JSON.stringify({ event: "uu_async_cancel_failed", jobId: job.id, message: error instanceof Error ? error.message : "unknown error" }));
        if (job.status === "queued" || job.status === "running") throw new HttpError(502, "渠道未确认取消，可继续查看任务进度或稍后重试取消");
        return;
    }
    if ((job.status !== "queued" && job.status !== "running") || job.input.upstream?.status === "succeeded") return;
    if (job.input.upstream) job.input.upstream.status = "canceled";
    cancelImageJob(job);
}

async function cancelUuImageTask(input: ImageJobInput) {
    if (!hasUuAsyncTask(input)) return;
    const channel = platformChannel(input.channelId);
    const apiKey = decryptChannelApiKey(channel);
    const response = await upstreamFetch(
        buildUpstreamUrl(channel.baseUrl, "openai", buildUuAsyncTaskPath(input.upstream.taskId)),
        { method: "DELETE", headers: { Authorization: `Bearer ${apiKey}` } },
        false,
        UU_ASYNC_REQUEST_TIMEOUT_MS,
    );
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok || response.status === 202) throw new Error(`UU 取消响应 HTTP ${response.status}`);
}

function waitForAbortableDelay(milliseconds: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        let settled = false;
        let timeout: ReturnType<typeof setTimeout>;
        const finish = (callback: () => void) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            signal.removeEventListener("abort", onAbort);
            callback();
        };
        const onAbort = () => finish(() => reject(abortError(signal)));
        timeout = setTimeout(() => finish(resolve), milliseconds);
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
    });
}

function abortError(signal: AbortSignal) {
    return signal.reason instanceof Error ? signal.reason : new Error("任务已取消");
}

async function generateGeminiImages(channel: ChannelRecord, apiKey: string, input: RuntimeImageJobInput, signal: AbortSignal, upstreamRequestId: string) {
    const outputs = await Promise.all(
        Array.from({ length: input.count }, async (_, index) => {
            return geminiImageSemaphore.run(signal, async () => {
                const parts: Array<Record<string, unknown>> = [{ text: input.prompt }];
                input.references.forEach((dataUrl) => {
                    const parsed = parseDataUrl(dataUrl);
                    parts.push({
                        inlineData: { mimeType: parsed.mimeType, data: parsed.base64 },
                    });
                });
                const image: Record<string, string> = {};
                if (input.size) image.aspectRatio = normalizeAspectRatio(input.size);
                if (input.quality && input.quality !== "auto") image.imageSize = ({ low: "1K", medium: "2K", high: "4K" } as Record<string, string>)[input.quality] || input.quality;
                const attempt = input.dispatch && recordParts(input.dispatch, "inlineData", parts);
                const response = await upstreamFetch(
                    buildUpstreamUrl(channel.baseUrl, "gemini", `/models/${encodeURIComponent(input.model.replace(/^models\//, ""))}:generateContent`),
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-goog-api-key": apiKey,
                            "Idempotency-Key": upstreamIdempotencyKey(upstreamRequestId, index),
                        },
                        body: JSON.stringify({
                            contents: [{ role: "user", parts }],
                            generationConfig: geminiImageGenerationConfig(image),
                        }),
                        signal,
                    },
                    true,
                );
                if (attempt && isImageSubmissionRejection(response.status)) attempt.status = "rejected";
                const payload = await parseUpstreamJson(response, {
                    maxBytes: MAX_UPSTREAM_INLINE_IMAGE_JSON_BYTES,
                    tooLargeMessage: "上游内嵌图片响应过大，请将单次生成张数调低后重试",
                });
                const candidates: Array<{ content?: { parts?: Array<Record<string, any>> } }> = Array.isArray(payload.candidates) ? payload.candidates : [];
                const images = candidates
                    .flatMap((candidate) => candidate.content?.parts || [])
                    .map((part) => {
                        const inline = part?.inlineData || part?.inline_data;
                        if (inline?.data) return `data:${inline.mimeType || inline.mime_type || "image/png"};base64,${inline.data}`;
                        return part?.fileData?.fileUri || "";
                    })
                    .filter(Boolean);
                if (attempt && images.length) attempt.status = "accepted";
                return images;
            });
        }),
    );
    return outputs.flat();
}

async function persistJobImage(
    userId: string,
    jobId: string,
    value: string,
    durationMs: number,
    signal: AbortSignal,
    options: { downloadTimeoutMs?: number; downloadAttempts?: number; input?: ImageJobInput } = {},
): Promise<ImageJobImage> {
    if (signal.aborted) throw abortError(signal);
    let bytes: Uint8Array;
    let mimeType = "image/png";
    if (value.startsWith("data:")) {
        const parsed = parseDataUrl(value);
        bytes = Buffer.from(parsed.base64, "base64");
        mimeType = parsed.mimeType;
    } else {
        assertAllowedUpstreamUrl(value);
        assertDiskCapacity();
        const downloadUrl = resultImageDownloadUrl(value, RESULT_IMAGE_RELAY_CONFIG);
        const response = await upstreamFetch(downloadUrl, { signal }, false, options.downloadTimeoutMs ?? REQUEST_TIMEOUT_MS, options.downloadAttempts);
        if (!response.ok) throw new Error(`下载生成图片失败：${response.status}`);
        bytes = await readResponseBytes(response, MAX_UPSTREAM_IMAGE_BYTES, "上游返回图片过大");
        mimeType = response.headers.get("content-type")?.split(";")[0]?.toLowerCase() || "";
        if (!isAllowedImageMimeType(mimeType)) mimeType = detectImageMimeFromBytes(bytes);
    }
    const detectedMimeType = detectImageMimeFromBytes(bytes);
    if (!isAllowedImageMimeType(detectedMimeType) || bytes.byteLength > MAX_UPSTREAM_IMAGE_BYTES) {
        // 记录被拒载荷的特征，便于区分"上游返回错误页"与"输出了未支持格式（如动图）"。
        console.info(JSON.stringify({
            event: "image_payload_rejected", jobId, contentType: mimeType || null,
            detectedMimeType: detectedMimeType || null, bytes: bytes.byteLength,
            head: Buffer.from(bytes.slice(0, 24)).toString("hex"),
        }));
        throw new Error("上游返回的图片格式或大小不受支持");
    }
    return persistJobImageBytes(userId, jobId, bytes, detectedMimeType, durationMs, signal, options.input);
}

async function persistJobImageBlob(userId: string, jobId: string, file: Blob, durationMs: number, signal: AbortSignal, input: ImageJobInput) {
    if (signal.aborted) throw abortError(signal);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mimeType = detectImageMimeFromBytes(bytes);
    if (!isAllowedImageMimeType(mimeType) || !bytes.byteLength || bytes.byteLength > MAX_UPSTREAM_IMAGE_BYTES) throw new HttpError(400, "归档图片格式或大小不受支持");
    return persistJobImageBytes(userId, jobId, bytes, mimeType, durationMs, signal, input);
}

async function persistJobImageBytes(userId: string, jobId: string, bytes: Uint8Array, mimeType: string, durationMs: number, signal: AbortSignal, input?: ImageJobInput): Promise<ImageJobImage> {
    if (signal.aborted) throw abortError(signal);
    if (input?.preserveOutsideMask && input.mask && input.references[0]) {
        const file = (reference: string | StoredImageReference) => typeof reference === "string" ? Buffer.from(parseDataUrl(reference).base64, "base64") : storedImageReferencePath(reference);
        const source = file(input.references[0]);
        const mask = file(input.mask);
        bytes = await localEditSemaphore.run(signal, () => finalizeLocalEdit(source, mask, bytes, signal, input.background === "transparent"));
        mimeType = "image/png";
        signal.throwIfAborted();
        if (bytes.byteLength > MAX_UPSTREAM_IMAGE_BYTES) throw new Error("局部编辑结果超过 32 MB，请使用体积更小的原图");
    }
    const extension = imageExtension(mimeType);
    const filename = `${randomUUID()}${extension}`;
    const directory = join(JOB_FILE_ROOT, safeSegment(userId), safeSegment(jobId));
    const outputPath = join(directory, filename);
    assertDiskCapacity(bytes.byteLength);
    mkdirSync(directory, { recursive: true });
    reserveJobOutputBytes(userId, jobId, bytes.byteLength);
    let persisted = false;
    try {
        await Bun.write(outputPath, bytes);
        if (signal.aborted) throw abortError(signal);
        const dimensions = readImageDimensions(bytes, mimeType);
        persisted = true;
        return {
            id: randomUUID(),
            dataUrl: `/api/job-files/${encodeURIComponent(jobId)}/${encodeURIComponent(filename)}`,
            bytes: bytes.byteLength,
            durationMs,
            mimeType,
            ...(dimensions || {}),
        };
    } finally {
        if (!persisted) {
            rmSync(outputPath, { force: true });
            releaseJobOutputBytes(userId, jobId, bytes.byteLength);
        }
    }
}

function serveJobFile(request: Request, session: SessionPayload, jobId: string, filename: string) {
    ownedJob(session.userId, jobId);
    const safeName = safeSegment(filename);
    const path = join(JOB_FILE_ROOT, safeSegment(session.userId), safeSegment(jobId), safeName);
    const file = Bun.file(path);
    if (!existsSync(path)) throw new HttpError(404, "图片不存在");
    return new Response(request.method === "HEAD" ? null : file, {
        headers: {
            "Content-Type": file.type || "application/octet-stream",
            "Content-Length": String(file.size),
            "Cache-Control": "private, max-age=31536000, immutable",
            Vary: "Cookie",
        },
    });
}

async function proxyAiRequest(request: Request, session: SessionPayload, channelId: string, protocol: ProviderProtocol, path: string, requestId: string) {
    const channel = platformChannel(channelId);
    if (channel.apiFormat !== protocol) throw new HttpError(400, "渠道协议不匹配");
    const requestKind = proxyRequestKind(request.method, protocol, path);
    if (!requestKind) throw new HttpError(403, "该渠道请求必须通过受控任务接口执行");
    const mediaTaskRead = readMediaTaskRoute(request.method, protocol, path);
    if (mediaTaskRead && !mediaTasks?.isOwnedBy(session.userId, channelId, mediaTaskRead.kind, mediaTaskRead.taskId)) {
        throw new HttpError(404, "媒体任务不存在");
    }
    const apiKey = decryptChannelApiKey(channel);
    let target: string;
    try {
        target = buildUpstreamUrl(channel.baseUrl, protocol, path);
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "渠道地址无效");
    }
    const headers = new Headers();
    for (const name of ["content-type", "accept", "idempotency-key"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
    }
    const idempotencyKey = headers.get("idempotency-key");
    if (idempotencyKey && !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new HttpError(400, "幂等键格式无效");
    if (protocol === "gemini") headers.set("x-goog-api-key", apiKey);
    else headers.set("authorization", `Bearer ${apiKey}`);
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : await readRequestBytes(request, MAX_PROXY_BODY_BYTES, "代理请求内容过大");
    let model = "";
    if (body) {
        const metadata = await readProxyRequestMetadata(headers.get("content-type") || "", body, proxyPathModel(protocol, path));
        model = metadata.model;
        if (metadata.promptCharacters > MAX_PROMPT_CHARS) throw new HttpError(400, `提示词不能超过 ${MAX_PROMPT_CHARS.toLocaleString()} 个字符`);
        assertPlatformModelAllowed(channelId, model, requestKind === "read" ? undefined : requestKind);
    }
    const isGenerationSubmission = request.method === "POST" && requestKind !== "read";
    const mediaTaskKind = mediaTaskSubmissionKind(protocol, path);
    const usageId = isGenerationSubmission ? createHash("sha256").update(`${session.userId}:media:${requiredIdempotencyKey(request)}`).digest("hex") : "";
    const cultivationService = isGenerationSubmission ? requireCultivation() : null;
    if (usageId && cultivationService?.getGenerationUsage(usageId)) {
        const existingTask = mediaTaskKind ? mediaTasks?.getByUsageId(usageId) : null;
        if (existingTask && existingTask.userId === session.userId && existingTask.channelId === channelId && existingTask.kind === mediaTaskKind) {
            return json({ id: existingTask.taskId, status: "queued", recovered: true }, 200, { "x-request-id": requestId });
        }
        throw new HttpError(409, "该生成请求已处理，请勿重复提交");
    }
    if (usageId && cultivationService) {
        cultivationService.reserveGeneration({
            kind: "proxy",
            jobId: usageId,
            userId: session.userId,
            channelId,
            model,
            count: 1,
            referenceCount: 0,
            hasMask: false,
            activeJobs: activeUserJobs(session.userId),
        });
        activeMediaProxyRequests.set(session.userId, (activeMediaProxyRequests.get(session.userId) || 0) + 1);
        activeMediaProxyUsageIds.add(usageId);
    }
    const startedAt = Date.now();
    let submitted = false;
    let response: Response;
    try {
        submitted = true;
        response = await upstreamFetch(`${target}${new URL(request.url).search}`, { method: request.method, headers, body, signal: request.signal }, Boolean(headers.get("idempotency-key")));
        if (response.ok && mediaTaskRead && request.method === "GET") {
            response = await trackMediaTaskResponse(response, channelId, mediaTaskRead, path);
        }
        if (usageId && cultivationService) {
            if (response.ok && mediaTaskKind) {
                if (!mediaTasks) throw new HttpError(503, "媒体任务归属存储暂不可用");
                const captured = await captureMediaTaskResponse(response);
                response = captured.response;
                mediaTasks.register({
                    usageId,
                    userId: session.userId,
                    channelId,
                    kind: mediaTaskKind,
                    taskId: captured.taskId,
                });
            }
            if (response.ok) cultivationService.consumeGeneration(usageId, Date.now() - startedAt);
            else cultivationService.refundGeneration(usageId, `upstream rejected media request (${response.status})`);
        }
    } catch (error) {
        if (usageId && cultivationService) {
            if (submitted) cultivationService.consumeGeneration(usageId, Date.now() - startedAt);
            else cultivationService.refundGeneration(usageId, "media request failed before submission");
        }
        throw error;
    } finally {
        if (usageId) {
            const next = Math.max(0, (activeMediaProxyRequests.get(session.userId) || 1) - 1);
            if (next) activeMediaProxyRequests.set(session.userId, next);
            else activeMediaProxyRequests.delete(session.userId);
            activeMediaProxyUsageIds.delete(usageId);
        }
    }
    const responseHeaders = new Headers();
    for (const name of ["content-type", "content-disposition", "cache-control"]) {
        const value = response.headers.get(name);
        if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("x-request-id", requestId);
    responseHeaders.set("x-upstream-status", String(response.status));
    return new Response(response.body, {
        status: response.status,
        headers: responseHeaders,
    });
}

function mediaTaskSubmissionKind(protocol: ProviderProtocol, path: string): MediaTaskKind | null {
    if (protocol !== "openai") return null;
    const normalizedPath = `/${path.replace(/^\/+/, "")}`;
    if (normalizedPath === "/videos") return "video";
    if (normalizedPath === "/contents/generations/tasks") return "content";
    return null;
}

function readMediaTaskRoute(method: string, protocol: ProviderProtocol, path: string): { kind: MediaTaskKind; taskId: string } | null {
    if (protocol !== "openai" || !["GET", "HEAD"].includes(method.toUpperCase())) return null;
    const normalizedPath = `/${path.replace(/^\/+/, "")}`;
    const video = normalizedPath.match(/^\/videos\/([^/]+)(?:\/content)?$/);
    const content = normalizedPath.match(/^\/contents\/generations\/tasks\/([^/]+)$/);
    const match = video || content;
    if (!match) return null;
    let taskId: string;
    try {
        taskId = decodeURIComponent(match[1]).trim();
    } catch {
        throw new HttpError(400, "媒体任务 ID 无效");
    }
    if (!taskId || taskId.length > 512 || /\p{C}/u.test(taskId)) throw new HttpError(400, "媒体任务 ID 无效");
    return { kind: video ? "video" : "content", taskId };
}

async function captureMediaTaskResponse(response: Response) {
    const bytes = await readResponseBytes(response, MAX_UPSTREAM_JSON_BYTES, "上游媒体任务响应过大");
    let payload: unknown;
    try {
        payload = bytes.byteLength ? JSON.parse(new TextDecoder().decode(bytes)) : {};
    } catch {
        throw new HttpError(502, "上游媒体接口未返回有效任务信息");
    }
    const root = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
    const data = root.data && typeof root.data === "object" && !Array.isArray(root.data) ? (root.data as Record<string, unknown>) : {};
    const taskId = String(root.id || data.id || "").trim();
    if (!taskId || taskId.length > 512 || /\p{C}/u.test(taskId)) throw new HttpError(502, "上游媒体接口未返回有效任务 ID");
    return {
        taskId,
        response: responseWithBytes(response, bytes),
    };
}

async function trackMediaTaskResponse(response: Response, channelId: string, task: { kind: MediaTaskKind; taskId: string }, path: string) {
    if (task.kind === "video" && /\/content\/?$/.test(path)) {
        mediaTasks?.markFinished(channelId, task.kind, task.taskId);
        return response;
    }
    const bytes = await readResponseBytes(response, MAX_UPSTREAM_JSON_BYTES, "上游媒体任务响应过大");
    try {
        const payload = bytes.byteLength ? JSON.parse(new TextDecoder().decode(bytes)) : {};
        if (isTerminalMediaTaskPayload(payload)) mediaTasks?.markFinished(channelId, task.kind, task.taskId);
    } catch {
        // Preserve an unusual but successful provider response; the next poll may still expose a terminal state.
    }
    return responseWithBytes(response, bytes);
}

function isTerminalMediaTaskPayload(payload: unknown) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
    const root = payload as Record<string, unknown>;
    const data = root.data && typeof root.data === "object" && !Array.isArray(root.data) ? (root.data as Record<string, unknown>) : {};
    const status = String(data.status || data.state || root.status || root.state || "")
        .trim()
        .toLowerCase();
    if (["succeeded", "success", "completed", "done", "failed", "error", "cancelled", "canceled", "expired"].includes(status)) return true;
    const content = data.content && typeof data.content === "object" && !Array.isArray(data.content) ? (data.content as Record<string, unknown>) : {};
    return [data.video_url, data.result_url, data.url, content.video_url, content.url, root.video_url, root.result_url, root.url].some((value) => typeof value === "string" && value.trim());
}

function responseWithBytes(response: Response, bytes: Uint8Array) {
    return new Response(requestBody(bytes), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
    });
}

async function readProxyRequestMetadata(contentType: string, body: Uint8Array, fallbackModel = "") {
    try {
        let model = "";
        let promptCharacters = 0;
        if (contentType.includes("application/json")) {
            const payload = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
            model = String(payload.model || fallbackModel).trim();
            promptCharacters = proxyPromptCharacterCount(payload);
        } else if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) {
            const form = await new Request("http://localhost", {
                method: "POST",
                headers: { "Content-Type": contentType },
                body: requestBody(body),
            }).formData();
            model = String(form.get("model") || fallbackModel).trim();
            promptCharacters = ["prompt", "input", "instructions"].reduce((total, key) => {
                const value = form.get(key);
                return total + (typeof value === "string" ? value.length : 0);
            }, 0);
        } else {
            throw new HttpError(400, "代理请求格式不受支持");
        }
        if (!model) throw new HttpError(400, "模型不能为空");
        return { model, promptCharacters };
    } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, "代理请求内容格式无效");
    }
}

function proxyPromptCharacterCount(value: unknown, key = ""): number {
    if (typeof value === "string") return ["prompt", "input", "instructions", "text"].includes(key) ? value.length : 0;
    if (Array.isArray(value)) return value.reduce((total, item) => total + proxyPromptCharacterCount(item, key), 0);
    if (!value || typeof value !== "object") return 0;
    return Object.entries(value as Record<string, unknown>).reduce((total, [entryKey, item]) => total + proxyPromptCharacterCount(item, entryKey), 0);
}

function assertPlatformModelAllowed(channelId: string, model: string, capability?: "image" | "video" | "text" | "audio"): ChannelModelRecord {
    const configured = platformChannelModels(state, channelId).find((item) => item.name === model);
    if (!configured) throw new ModelUnavailableError(403, "该模型未在当前平台渠道中开放");
    if (capability && configured.capability !== capability) throw new ModelUnavailableError(403, "该模型未开放当前生成能力");
    return configured;
}

async function saveProject(request: Request, session: SessionPayload, id: string) {
    const body = await readJson<{
        project?: Record<string, unknown>;
        revision?: number;
    }>(request, MAX_JSON_BYTES);
    const title = body.project?.title;
    if (!isValidProjectPayload(body.project, id)) throw new HttpError(400, (typeof title === "string" && canvasProjectTitleError(title)) || "项目数据无效");
    const projects = (state.projects[session.userId] ||= {});
    const tombstone = state.projectTombstones[session.userId]?.[id];
    if (tombstone)
        return json(
            {
                error: {
                    message: "画布已删除，请新建画布后继续编辑",
                    code: "PROJECT_DELETED",
                },
                tombstone,
            },
            409,
        );
    const current = projects[id];
    if (current && Number(body.revision) !== current.revision)
        return json(
            {
                error: { message: "项目已在其他标签页更新", code: "REVISION_CONFLICT" },
                current,
            },
            409,
        );
    return json(persistProject(session.userId, id, body.project));
}

async function branchProject(request: Request, session: SessionPayload, sourceId: string) {
    const body = await readJson<{ project?: Record<string, unknown>; revision?: number }>(request, MAX_JSON_BYTES);
    const projects = (state.projects[session.userId] ||= {});
    const source = projects[sourceId];
    if (!source) throw new HttpError(404, "源画布不存在");
    if (body.project !== undefined) {
        if (Number(body.revision) !== source.revision) {
            return json({ error: { message: "源画布已在其他位置更新", code: "REVISION_CONFLICT" }, current: source }, 409);
        }
        if (!isValidProjectPayload(body.project, sourceId)) throw new HttpError(400, "源画布数据无效");
    }
    const branchId = randomUUID();
    const branchProject = { ...(body.project || source.project) };
    branchProject.id = branchId;
    branchProject.title = canvasBranchTitle(String(branchProject.title || ""));
    branchProject.createdAt = branchProject.updatedAt = new Date().toISOString();
    delete branchProject.serverRevision;
    if (!isValidProjectPayload(branchProject, branchId)) throw new HttpError(400, "分支数据无效");
    return json(persistProject(session.userId, branchId, branchProject), 201);
}

function projectBytes(project: Record<string, unknown>) {
    const cached = projectSizes.get(project);
    if (cached !== undefined) return cached;
    const bytes = Buffer.byteLength(JSON.stringify(project), "utf8");
    projectSizes.set(project, bytes);
    return bytes;
}

function persistProject(userId: string, id: string, project: Record<string, unknown>) {
    const projects = state.projects[userId];
    const current = projects[id];
    const bytes = projectBytes(project);
    if (bytes > MAX_JSON_BYTES) throw new HttpError(413, "单个画布数据不能超过 8 MB");
    const stored = Object.values(projects);
    if (!current && stored.length >= MAX_PROJECTS_PER_USER) throw new HttpError(413, `每个用户最多保存 ${MAX_PROJECTS_PER_USER} 个画布`);
    const delta = bytes - (current ? projectBytes(current.project) : 0);
    const total = stored.reduce((sum, item) => sum + projectBytes(item.project), delta);
    if (total > MAX_PROJECT_BYTES_PER_USER) throw new HttpError(413, `个人画布数据总量不能超过 ${Math.floor(MAX_PROJECT_BYTES_PER_USER / 1024 / 1024)} MB`);
    assertDiskCapacity(Math.max(0, delta));
    const next = { project, revision: (current?.revision || 0) + 1, updatedAt: Date.now() };
    appDatabase.saveProject(userId, id, next);
    projects[id] = next;
    return next;
}

function deleteProject(url: URL, session: SessionPayload, id: string) {
    const projects = state.projects[session.userId];
    const current = projects?.[id];
    const requestedRevision = Number(url.searchParams.get("revision") || 0);
    if (current && requestedRevision !== current.revision)
        return json(
            {
                error: { message: "画布已在其他位置更新", code: "REVISION_CONFLICT" },
                current,
            },
            409,
        );
    const tombstones = (state.projectTombstones[session.userId] ||= {});
    const previous = tombstones[id];
    if (!current && previous) return new Response(null, { status: 204 });
    const nextTombstone = {
        revision: Math.max(current?.revision || 0, previous?.revision || 0) + 1,
        deletedAt: Date.now(),
    };
    appDatabase.deleteProjectWithTombstone(session.userId, id, nextTombstone);
    if (projects) delete projects[id];
    tombstones[id] = nextTombstone;
    return new Response(null, { status: 204 });
}

type UpstreamFetchInit = RequestInit & { timeout?: false };

async function upstreamFetch(url: string, init: UpstreamFetchInit, retryable: boolean, timeoutMs = REQUEST_TIMEOUT_MS, attemptLimit?: number) {
    const attempts = attemptLimit ?? (retryable || ["GET", "HEAD"].includes(init.method || "GET") ? 3 : 1);
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        const timeout = AbortSignal.timeout(timeoutMs);
        const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        try {
            const response = await fetchAllowedRedirects(url, { ...init, signal });
            if (![502, 503, 504, 524].includes(response.status) || attempt === attempts - 1) return response;
            await response.body?.cancel();
        } catch (error) {
            lastError = error;
            if (attempt === attempts - 1 || init.signal?.aborted) break;
        }
        await Bun.sleep(500 * 2 ** attempt + Math.floor(Math.random() * 200));
    }
    if (lastError instanceof HttpError) throw lastError;
    if (init.signal?.aborted) throw abortError(init.signal);
    if (lastError instanceof DOMException && lastError.name === "TimeoutError") throw new HttpError(504, "上游接口响应超时");
    throw new HttpError(502, "无法连接上游接口，请检查渠道地址、网络或接口状态");
}

async function fetchAllowedRedirects(url: string, init: UpstreamFetchInit) {
    let current = assertAllowedUpstreamUrl(url);
    const method = String(init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    const hasCredentials = headers.has("authorization") || headers.has("x-goog-api-key");
    for (let redirects = 0; redirects <= 4; redirects += 1) {
        current = await assertResolvedPublicUpstreamUrl(current);
        const response = await fetch(current, { ...init, redirect: "manual" });
        if (![301, 302, 303, 307, 308].includes(response.status)) return response;
        const location = response.headers.get("location");
        if (!location) return response;
        await response.body?.cancel();
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(502, "上游接口发生重定向，请在渠道配置中填写最终 HTTPS 地址");
        const next = resolveAllowedRedirect(current, location);
        if (hasCredentials && next.origin !== current.origin) throw new HttpError(502, "上游接口试图把鉴权信息重定向到其他域名，已拒绝请求");
        current = next;
    }
    throw new HttpError(502, "上游接口重定向次数过多");
}

async function parseUpstreamJson(response: Response, options: { maxBytes?: number; tooLargeMessage?: string; onProgress?: (bytes: number) => void } = {}): Promise<any> {
    const maxBytes = options.maxBytes || MAX_UPSTREAM_JSON_BYTES;
    const tooLargeMessage = options.tooLargeMessage || "上游 JSON 响应过大";
    const text = new TextDecoder().decode(await readResponseBytes(response, maxBytes, tooLargeMessage, options.onProgress));
    let payload: any = {};
    try {
        payload = text ? JSON.parse(text) : {};
    } catch {
        throw new Error(readUpstreamNonJsonError(response.status, text));
    }
    if (!response.ok || payload?.error || (typeof payload?.code === "number" && payload.code !== 0)) {
        throw new Error(readUpstreamErrorMessage(payload) || `上游服务返回 ${response.status}`);
    }
    return payload;
}

async function proxyPromptAsset(request: Request, url: URL, requestId: string) {
    const target = promptProxyTarget(url.pathname, url.search);
    if (!target) throw new HttpError(404, "不支持的提示词资源地址");
    const thumbnail = promptProxyLane(url.pathname) === "thumbnail" ? promptThumbnailOptions(url.searchParams) : null;
    const cacheKey = createHash("sha256").update(target).digest("hex");
    const cachePath = join(PROMPT_CACHE_ROOT, cacheKey);
    const load = (signal: AbortSignal) => {
        const semaphore = thumbnail ? promptThumbnailProxySemaphore : promptAssetProxySemaphore;
        return promptDownloads.run(cacheKey, signal, (signal) => semaphore.run(signal, async () => {
            if (isFreshPromptCache(cachePath)) return null;
            const response = await upstreamFetch(
                thumbnail?.source || target,
                {
                    headers: { "User-Agent": "InfiniteCanvas/1.0" },
                    signal,
                },
                false,
                PROMPT_PROXY_TIMEOUT_MS,
            );
            if (!response.ok) throw new HttpError(response.status, `提示词资源加载失败：${response.status}`);
            const original = await readResponseBytes(response, MAX_PROMPT_PROXY_BYTES, "提示词资源过大");
            const bytes = thumbnail ? await createPromptThumbnail(original, thumbnail.width, thumbnail.height) : original;
            const contentType = thumbnail ? "image/webp" : promptAssetContentType(response.headers.get("content-type"), bytes);
            assertDiskCapacity(bytes.byteLength);
            await Promise.all([Bun.write(cachePath, bytes), Bun.write(`${cachePath}.meta.json`, JSON.stringify({ contentType, cachedAt: Date.now() }))]);
            await promptCacheMaintenance.prune();
            return { bytes, contentType };
        }));
    };
    if (isFreshPromptCache(cachePath)) return promptCachedResponse(cachePath, requestId);
    if (thumbnail && existsSync(cachePath)) {
        // Show an existing cover immediately; coalesce its refresh independently of the viewer.
        void load(new AbortController().signal).catch(() => undefined);
        return promptCachedResponse(cachePath, requestId, true);
    }
    try {
        const result = await load(request.signal);
        return result ? new Response(result.bytes, { headers: promptCacheHeaders(result.contentType, requestId) }) : promptCachedResponse(cachePath, requestId);
    } catch (error) {
        if (existsSync(cachePath)) return promptCachedResponse(cachePath, requestId, true);
        throw error;
    }
}

function isFreshPromptCache(path: string) {
    return existsSync(path) && Date.now() - Bun.file(path).lastModified < 7 * 24 * 60 * 60 * 1000;
}

async function promptCachedResponse(path: string, requestId: string, stale = false) {
    const file = Bun.file(path);
    const contentType = await promptCacheContentType(path, file);
    void promptCacheMaintenance.touch(path);
    return new Response(file, {
        headers: promptCacheHeaders(contentType, requestId, stale),
    });
}

function promptCacheHeaders(contentType: string, requestId: string, stale = false) {
    return {
        "Content-Type": contentType,
        "Cache-Control": stale ? "public, max-age=60, stale-while-revalidate=86400" : "public, max-age=604800, stale-while-revalidate=86400",
        "x-request-id": requestId,
    };
}

async function promptCacheContentType(path: string, file: Blob) {
    try {
        const metadata = (await Bun.file(`${path}.meta.json`).json()) as {
            contentType?: unknown;
        };
        const contentType = String(metadata.contentType || "").toLowerCase();
        if (PROMPT_IMAGE_MIME_TYPES.has(contentType)) return contentType;
    } catch {
        // Older cache entries have no sidecar metadata. Fall back to the signature.
    }
    return promptAssetContentType("", new Uint8Array(await file.slice(0, 64).arrayBuffer()));
}

function promptAssetContentType(header: string | null, bytes: Uint8Array) {
    const detected = detectImageMimeFromBytes(bytes);
    if (detected) return detected;
    const declared = String(header || "")
        .split(";", 1)[0]
        .trim()
        .toLowerCase();
    return PROMPT_IMAGE_MIME_TYPES.has(declared) ? declared : "application/octet-stream";
}

function promptProxyTarget(pathname: string, search: string) {
    const raw = pathname.match(/^\/prompt-proxy\/raw\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
    if (raw) return `https://cdn.jsdelivr.net/gh/${raw[1]}/${raw[2]}@${raw[3]}/${raw[4]}${search}`;
    const targets: Array<[RegExp, string]> = [
        [/^\/prompt-proxy\/thumbnail\/(.*)$/, "https://images.weserv.nl/"],
        [/^\/prompt-proxy\/pbs\/(.*)$/, "https://pbs.twimg.com/"],
        [/^\/prompt-proxy\/shields\/(.*)$/, "https://img.shields.io/"],
        [/^\/prompt-proxy\/star-history\/(.*)$/, "https://api.star-history.com/"],
        [/^\/prompt-proxy\/awesome\/(.*)$/, "https://awesome.re/"],
        [/^\/prompt-proxy\/atomgit\/(.*)$/, "https://atomgit.com/"],
    ];
    for (const [pattern, base] of targets) {
        const match = pathname.match(pattern);
        if (match) return `${base}${match[1]}${search}`;
    }
    return "";
}

async function serveStatic(pathname: string, method: string) {
    if (!["GET", "HEAD"].includes(method)) return new Response(null, { status: 405 });
    let decoded: string;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        throw new HttpError(400, "页面地址格式无效");
    }
    const relative = normalize(decoded)
        .replace(/^(\.\.[/\\])+/, "")
        .replace(/^[/\\]+/, "");
    let path = resolve(WEB_ROOT, relative || "index.html");
    if (!(path === WEB_ROOT || path.startsWith(`${WEB_ROOT}${sep}`)) || !existsSync(path) || statSync(path).isDirectory() || Bun.file(path).size === 0) path = join(WEB_ROOT, "index.html");
    const file = Bun.file(path);
    return new Response(method === "HEAD" ? null : file, {
        headers: {
            "Content-Type": file.type || contentType(path),
            "Cache-Control": staticCacheControl(path),
        },
    });
}

function runtimeConfigResponse() {
    const config = {
        ANALYTICS_GA4_ID: sanitizeId(process.env.ANALYTICS_GA4_ID),
        ANALYTICS_BAIDU_ID: sanitizeId(process.env.ANALYTICS_BAIDU_ID),
        PUBLIC_MODE: true,
    };
    return new Response(`window.__RUNTIME_CONFIG__ = ${JSON.stringify(config)};`, {
        headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-store",
        },
    });
}

function withSecurityHeaders(response: Response, requestId: string, request: Request) {
    const headers = new Headers(response.headers);
    const pathname = new URL(request.url).pathname;
    headers.set("x-content-type-options", "nosniff");
    headers.set("x-frame-options", "DENY");
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
    headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    headers.set("cross-origin-opener-policy", "same-origin");
    // The sandbox has an opaque origin and can load only this public script from the app.
    const studioBundle = response.ok && /^\/assets\/director-studio-[a-f0-9]{16}\.js$/.test(pathname) && headers.get("content-type")?.includes("javascript");
    headers.set("cross-origin-resource-policy", studioBundle ? "cross-origin" : "same-origin");
    headers.set("x-request-id", requestId);
    if ((pathname.startsWith("/api/") || pathname === "/health" || pathname === "/config.js") && headers.get("content-type")?.includes("application/json")) {
        headers.set("cache-control", "no-store");
    }
    headers.set("content-security-policy", CONTENT_SECURITY_POLICY);
    if (secureCookies) headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}

function errorResponse(error: unknown, requestId: string) {
    const status =
        error instanceof HttpError || error instanceof PerformanceInputError || error instanceof CultivationError || error instanceof AnnouncementError || error instanceof ChatError || error instanceof ColorAlchemyError || error instanceof DouQiLifeError
            ? error.status
            : error instanceof AssetLibraryInputError || error instanceof GenerationHistoryInputError
              ? 400
              : error instanceof DOMException && error.name === "TimeoutError"
                ? 504
                : 500;
    const publicError =
        error instanceof HttpError ||
        error instanceof PerformanceInputError ||
        error instanceof CultivationError ||
        error instanceof AnnouncementError ||
        error instanceof ChatError ||
        error instanceof ColorAlchemyError ||
        error instanceof DouQiLifeError ||
        error instanceof AssetLibraryInputError ||
        error instanceof GenerationHistoryInputError ||
        (error instanceof DOMException && error.name === "TimeoutError");
    const message = publicError && error instanceof Error ? error.message : status === 500 ? "服务器内部错误" : "请求处理失败";
    console.error(
        JSON.stringify({
            event: "request_error",
            requestId,
            status,
            message,
            stack: error instanceof Error ? error.stack : undefined,
        }),
    );
    if (error instanceof ModelUnavailableError) {
        return json({ error: { message, code: "MODEL_NOT_AVAILABLE" }, requestId }, status, { "X-Canvas-Dispatch": "rejected" });
    }
    return json({ error: { message, ...(error instanceof CultivationError ? { code: error.code } : {}) }, requestId }, status);
}

function json(value: unknown, status = 200, headers?: HeadersInit) {
    return Response.json(value, { status, headers });
}

async function readJson<T>(request: Request, maxBytes = MAX_JSON_BYTES): Promise<T> {
    const text = new TextDecoder().decode(await readRequestBytes(request, maxBytes, "请求内容过大"));
    try {
        return (text ? JSON.parse(text) : {}) as T;
    } catch {
        throw new HttpError(400, "JSON 格式无效");
    }
}

function requiredIdempotencyKey(request: Request) {
    const value = request.headers.get("idempotency-key")?.trim() || "";
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(value)) throw new HttpError(400, "生成请求必须携带有效的幂等键");
    return value;
}

function upstreamIdempotencyKey(requestId: string, index = 0) {
    return createHash("sha256").update(`${requestId}:${index}`).digest("hex");
}

function enforceSameOrigin(request: Request) {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new HttpError(403, "跨站请求已拒绝");
    const origin = request.headers.get("origin");
    if (!origin) return;
    if (!isSameApplicationOrigin(request.url, origin, PUBLIC_BASE_URL)) throw new HttpError(403, "跨站请求已拒绝");
}

function enforceRateLimit(key: string, limit: number, writeLimit?: number) {
    const now = Date.now();
    if (now >= nextRateBucketSweepAt || rateBuckets.size >= RATE_BUCKET_LIMIT) {
        for (const [bucketKey, value] of rateBuckets) {
            if (value.resetAt <= now || rateBuckets.size >= RATE_BUCKET_LIMIT) rateBuckets.delete(bucketKey);
        }
        nextRateBucketSweepAt = now + 60_000;
    }
    // Reads and writes share a single total ceiling and reset time. Only a
    // mutation spends the additional write allowance in that same window.
    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, writes: 0, resetAt: now + 60_000 };
        rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    if (writeLimit !== undefined) bucket.writes += 1;
    if (bucket.count > limit || (writeLimit !== undefined && bucket.writes > writeLimit))
        throw new HttpError(429, "请求过于频繁，请稍后再试");
}

async function readRequestBytes(request: Request, maxBytes: number, message: string) {
    const length = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(length) && length > maxBytes) throw new HttpError(413, message);
    return readStreamBytes(request.body, maxBytes, message);
}

async function readResponseBytes(response: Response, maxBytes: number, message: string, onProgress?: (bytes: number) => void) {
    const length = Number(response.headers.get("content-length") || 0);
    if (Number.isFinite(length) && length > maxBytes) {
        await response.body?.cancel();
        throw new HttpError(413, message);
    }
    return readStreamBytes(response.body, maxBytes, message, onProgress);
}

async function readStreamBytes(stream: ReadableStream<Uint8Array> | null, maxBytes: number, message: string, onProgress?: (bytes: number) => void) {
    if (!stream) return new Uint8Array();
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            total += next.value.byteLength;
            onProgress?.(total);
            if (total > maxBytes) {
                await reader.cancel(message);
                throw new HttpError(413, message);
            }
            chunks.push(next.value);
        }
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
}

function clientIp(request: Request) {
    return requestClientIps.get(request) || "unknown";
}

function resolveClientIp(request: Request, remoteAddress: string) {
    if (!TRUST_PROXY) return remoteAddress;
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    return forwarded && isIP(forwarded) ? forwarded : remoteAddress;
}

async function withAuthMutation<T>(operation: () => Promise<T>) {
    const previous = authMutation;
    let release: () => void = () => undefined;
    authMutation = new Promise<void>((resolve) => {
        release = resolve;
    });
    await previous;
    try {
        return await operation();
    } finally {
        release();
    }
}

async function withAssetMutation<T>(operation: () => Promise<T>) {
    const previous = assetMutation;
    let release: () => void = () => undefined;
    assetMutation = new Promise<void>((resolve) => {
        release = resolve;
    });
    await previous;
    try {
        return await operation();
    } finally {
        release();
    }
}

function normalizeDisplayNameKey(value: string) {
    return value.normalize("NFKC").toLocaleLowerCase("zh-CN");
}

function sameDisplayName(left: string, right: string) {
    return normalizeDisplayNameKey(left) === normalizeDisplayNameKey(right);
}

function isUserDisabled(user: UserRecord) {
    return Boolean(user.disabled) || user.status === "DISABLED" || user.status === "BANNED";
}

function platformChannel(id: string) {
    const channel = resolvePlatformChannel(state, id);
    if (!channel) throw new HttpError(404, "渠道不存在或尚未保存 API Key");
    return channel;
}

function decryptChannelApiKey(channel: ChannelRecord) {
    try {
        return decryptSecret(channel.apiKey, encryptionSecret);
    } catch (currentError) {
        for (const previousSecret of previousEncryptionSecrets) {
            try {
                const plaintext = decryptSecret(channel.apiKey, previousSecret);
                channel.apiKey = encryptSecret(plaintext, encryptionSecret);
                queueStateWrite();
                return plaintext;
            } catch {
                // Continue through the configured previous keys.
            }
        }
        throw currentError;
    }
}

function ownedJob(userId: string, id: string) {
    const job = imageQueue.get(id);
    if (!job || job.input.userId !== userId) throw new HttpError(404, "任务不存在");
    return job;
}

function pruneTerminalJobs() {
    const now = Date.now();
    const jobsByUser = new Map<string, StoredImageJob[]>();
    for (const job of imageQueue.list()) {
        if (["queued", "running"].includes(job.status)) continue;
        const items = jobsByUser.get(job.input.userId) || [];
        items.push(job);
        jobsByUser.set(job.input.userId, items);
    }
    for (const jobs of jobsByUser.values()) {
        jobs.sort((left, right) => (right.finishedAt || right.createdAt) - (left.finishedAt || left.createdAt));
        for (const [index, job] of jobs.entries()) {
            const finishedAt = job.finishedAt || job.createdAt;
            if (index < MAX_TERMINAL_JOBS_PER_USER && now - finishedAt < JOB_RETENTION_MS) continue;
            if (!imageQueue.remove(job.id)) continue;
            clearJobImageRecovery(job.id);
            delete state.jobs[job.id];
            appDatabase.deleteJob(job.id);
            cleanupJobFiles(job);
        }
    }
}

function cleanupJobFiles(job: StoredImageJob) {
    cleanupJobFilesFor(job.input.userId, job.id);
}

function cleanupJobFilesFor(userId: string, jobId: string) {
    cleanupJobOutputFilesFor(userId, jobId);
    const safeUserId = safeSegment(userId);
    const safeJobId = safeSegment(jobId);
    removeJobDirectory(join(DATA_DIR, "job-references", safeUserId, safeJobId), jobId);
}

function cleanupJobOutputFilesFor(userId: string, jobId: string) {
    const trackedBytes = jobFileBytesByJob.get(jobId) || 0;
    if (trackedBytes) releaseJobOutputBytes(userId, jobId, trackedBytes);
    removeJobDirectory(join(JOB_FILE_ROOT, safeSegment(userId), safeSegment(jobId)), jobId);
}

function removeJobDirectory(path: string, jobId: string) {
    try {
        rmSync(path, {
            recursive: true,
            force: true,
            maxRetries: 2,
            retryDelay: 25,
        });
    } catch (error) {
        console.warn(
            JSON.stringify({
                event: "job_file_cleanup_failed",
                jobId,
                message: error instanceof Error ? error.message : "unknown error",
            }),
        );
    }
}

function reserveJobOutputBytes(userId: string, jobId: string, bytes: number) {
    const userBytes = jobFileBytesByUser.get(userId) || 0;
    if (userBytes + bytes > MAX_USER_JOB_FILE_BYTES) throw new HttpError(413, `个人任务文件总量不能超过 ${Math.floor(MAX_USER_JOB_FILE_BYTES / 1024 / 1024)} MB，请清理旧生成任务后重试`);
    jobFileBytesByUser.set(userId, userBytes + bytes);
    jobFileBytesByJob.set(jobId, (jobFileBytesByJob.get(jobId) || 0) + bytes);
}

function releaseJobOutputBytes(userId: string, jobId: string, bytes: number) {
    const released = Math.min(Math.max(0, bytes), jobFileBytesByJob.get(jobId) || 0);
    if (!released) return;
    const remainingJobBytes = Math.max(0, (jobFileBytesByJob.get(jobId) || 0) - released);
    if (remainingJobBytes) jobFileBytesByJob.set(jobId, remainingJobBytes);
    else jobFileBytesByJob.delete(jobId);
    const remainingUserBytes = Math.max(0, (jobFileBytesByUser.get(userId) || 0) - released);
    if (remainingUserBytes) jobFileBytesByUser.set(userId, remainingUserBytes);
    else jobFileBytesByUser.delete(userId);
}

function activeUserJobs(userId: string) {
    return (
        imageQueue.list().filter((job) => job.input.userId === userId && ["queued", "running"].includes(job.status)).length +
        (activeMediaProxyRequests.get(userId) || 0) +
        (mediaTasks?.countActiveForUser(userId) || 0)
    );
}

function ownedAsset(userId: string, key: string) {
    const asset = state.assets[assetKey(userId, key)];
    if (!asset) throw new HttpError(404, "素材不存在");
    return asset;
}

function assetKey(userId: string, key: string) {
    return `${userId}:${key}`;
}

function assetDirectory(userId: string) {
    return join(ASSET_ROOT, safeSegment(userId));
}

function assetPath(userId: string, key: string) {
    return join(assetDirectory(userId), assetStorageFilename(key));
}

function legacyAssetPath(userId: string, key: string) {
    return join(assetDirectory(userId), legacyAssetStorageFilename(key));
}

function existingAssetPath(userId: string, key: string) {
    const current = assetPath(userId, key);
    if (existsSync(current)) return current;
    const legacy = legacyAssetPath(userId, key);
    return existsSync(legacy) ? legacy : "";
}

function legacyAssetPathShared(userId: string, key: string) {
    const filename = legacyAssetStorageFilename(key);
    return Object.values(state.assets).some((asset) => asset.userId === userId && asset.key !== key && legacyAssetStorageFilename(asset.key) === filename);
}

function removeAssetFileBestEffort(path: string, asset: StoredAsset, event: string) {
    try {
        rmSync(path, { force: true });
    } catch (error) {
        console.warn(
            JSON.stringify({
                event,
                userId: asset.userId,
                key: asset.key,
                message: error instanceof Error ? error.message : "unknown error",
            }),
        );
    }
}

function requestBody(bytes: Uint8Array) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

type StoredAssetKind = "image" | "video" | "audio" | "file";

function assetKindForPrefix(prefix: string): StoredAssetKind {
    if (prefix.startsWith("image")) return "image";
    if (prefix.startsWith("video")) return "video";
    if (prefix.startsWith("audio")) return "audio";
    return "file";
}

function assetByteLimit(kind: StoredAssetKind) {
    if (kind === "video") return MAX_VIDEO_ASSET_BYTES;
    if (kind === "audio") return MAX_AUDIO_ASSET_BYTES;
    return MAX_IMAGE_ASSET_BYTES;
}

function assetKindLabel(kind: StoredAssetKind) {
    if (kind === "image") return "图片";
    if (kind === "video") return "视频";
    if (kind === "audio") return "音频";
    return "文件";
}

function availableDiskBytes() {
    const stats = statfsSync(DATA_DIR);
    return Number(stats.bavail) * Number(stats.bsize);
}

function assertDiskCapacity(incomingBytes = 0) {
    try {
        if (availableDiskBytes() - Math.max(0, incomingBytes) < MIN_FREE_DISK_BYTES) throw new HttpError(507, `服务器磁盘可用空间不足，至少需要保留 ${Math.ceil(MIN_FREE_DISK_BYTES / 1024 / 1024)} MB`);
    } catch (error) {
        if (error instanceof HttpError) throw error;
        console.warn(
            JSON.stringify({
                event: "disk_capacity_check_failed",
                message: error instanceof Error ? error.message : "unknown error",
            }),
        );
    }
}

function queueStateWrite() {
    if (stateWriteQueued) return;
    stateWriteQueued = true;
    setTimeout(() => {
        stateWriteQueued = false;
        writeState();
    }, 100);
}

function writeState() {
    appDatabase.saveState(state);
}

function summarizeJobs() {
    return imageQueue.list().reduce<Record<string, number>>((summary, job) => ({ ...summary, [job.status]: (summary[job.status] || 0) + 1 }), {});
}

function logRequest(request: Request, response: Response, requestId: string, durationMs: number) {
    const url = new URL(request.url);
    console.info(
        JSON.stringify({
            event: "http_request",
            requestId,
            method: request.method,
            path: url.pathname,
            status: response.status,
            durationMs,
        }),
    );
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

function healthResponse() {
    let databaseOk = false;
    let diskAvailableBytes = 0;
    try {
        databaseOk = Boolean(appDatabase.raw?.query("SELECT 1 AS ok").get());
    } catch {
        databaseOk = false;
    }
    try {
        diskAvailableBytes = availableDiskBytes();
    } catch {
        diskAvailableBytes = 0;
    }
    const diskOk = diskAvailableBytes >= MIN_FREE_DISK_BYTES;
    let frontendCommit = APP_COMMIT;
    if (WEB_RELEASE_ROOT) {
        try {
            const selected = readlinkSync(join(WEB_RELEASE_ROOT, "current"));
            frontendCommit = /^pair-[a-z0-9_]+\/([0-9a-f]{40})$/.exec(selected)?.[1] || "";
            if (!statSync(join(WEB_ROOT, "index.html")).size) frontendCommit = "";
        } catch {
            frontendCommit = "";
        }
    }
    const healthy = !shuttingDown && databaseOk && diskOk && !!frontendCommit;
    return json(
        {
            status: healthy ? "ok" : "unhealthy",
            version: APP_VERSION,
            commit: APP_COMMIT,
            frontendCommit,
            checks: {
                database: databaseOk ? "ok" : "failed",
                disk: diskOk ? "ok" : "low",
                diskAvailableBytes,
                minimumFreeDiskBytes: MIN_FREE_DISK_BYTES,
                shuttingDown,
            },
        },
        healthy ? 200 : 503,
    );
}

function shutdown(signal: string) {
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    if (assetGcTimer) clearTimeout(assetGcTimer);
    assetGcTimer = undefined;
    imageQueue.pause();
    backupManager?.stop();
    const gracefulServerStop = Promise.resolve(server.stop(false)).catch(() => undefined);
    shutdownPromise = (async () => {
        const deadline = Date.now() + SHUTDOWN_GRACE_MS;
        while ((imageQueue.activeCount() > 0 || activeMediaProxyUsageIds.size > 0) && Date.now() < deadline) await Bun.sleep(200);
        const unfinishedMediaUsageIds = [...activeMediaProxyUsageIds];
        for (const usageId of unfinishedMediaUsageIds) cultivation?.consumeGeneration(usageId, SHUTDOWN_GRACE_MS);
        if (imageQueue.activeCount() > 0 || unfinishedMediaUsageIds.length > 0) {
            await Promise.resolve(server.stop(true)).catch(() => undefined);
        } else {
            await Promise.race([gracefulServerStop, Bun.sleep(1_000)]);
        }
        try {
            writeState();
        } catch (error) {
            console.error(
                JSON.stringify({
                    event: "shutdown_state_flush_failed",
                    message: error instanceof Error ? error.message : "unknown error",
                }),
            );
        }
        const unfinishedJobs = imageQueue.activeCount();
        if (!unfinishedJobs) appDatabase.close();
        console.info(
            JSON.stringify({
                event: "server_stopped",
                signal,
                unfinishedJobs,
                unfinishedMediaRequests: unfinishedMediaUsageIds.length,
            }),
        );
        process.exit(0);
    })();
    return shutdownPromise;
}

function readAppVersion() {
    try {
        return readFileSync(join(import.meta.dir, "..", "VERSION"), "utf8").trim() || "unknown";
    } catch {
        return "unknown";
    }
}

function normalizeDisplayName(value: unknown) {
    const displayName = String(value || "")
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 32);
    if (displayName.length < 2) throw new HttpError(400, "昵称至少 2 个字符");
    if (/\p{C}/u.test(displayName)) throw new HttpError(400, "昵称不能包含控制字符");
    return displayName;
}

function normalizePersonalCode(value: unknown, minimumLength = 6) {
    const personalCode = String(value || "").trim();
    if (personalCode.length < minimumLength || personalCode.length > 128) throw new HttpError(400, `个人密码需为 ${minimumLength} 到 128 位`);
    return personalCode;
}

function normalizeNewPersonalCode(value: unknown, minimumLength = 8) {
    const personalCode = String(value || "").trim();
    const issue = personalPasswordIssue(personalCode, minimumLength);
    if (issue) throw new HttpError(400, issue);
    return personalCode;
}

function optionalString(value: unknown) {
    const text = typeof value === "string" ? value.trim() : "";
    return text || undefined;
}

function normalizeShortText(value: unknown, maxLength: number, label: string) {
    const text = String(value || "")
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, maxLength);
    if (!text || /\p{C}/u.test(text)) throw new HttpError(400, `${label}无效`);
    return text;
}

function normalizeChannelSortOrder(value: unknown, fallback: number) {
    const sortOrder = Number(value);
    return Number.isInteger(sortOrder) && sortOrder >= 0 && sortOrder <= 100_000 ? sortOrder : fallback;
}

function decodeRouteSegment(value: string, label: string) {
    try {
        const decoded = decodeURIComponent(value).trim();
        if (!decoded || decoded.length > 512 || /[\/\\]|\p{C}/u.test(decoded)) throw new Error("invalid");
        return decoded;
    } catch {
        throw new HttpError(400, `${label}无效`);
    }
}

function normalizeImageQuality(value: unknown) {
    const quality = optionalString(value)?.toLowerCase();
    if (!quality || quality === "auto") return undefined;
    if (["low", "medium", "high", "standard", "hd"].includes(quality)) return quality;
    throw new HttpError(400, "生成质量参数无效");
}

function normalizeImageOutputFormat(value: unknown) {
    const format = optionalString(value)?.toLowerCase();
    if (!format || format === "auto") return undefined;
    if (!["png", "jpeg", "webp"].includes(format)) throw new HttpError(400, "输出格式参数无效");
    return format;
}

function imageOutputFormatMimeType(format?: string) {
    return ({ jpeg: "image/jpeg", webp: "image/webp", png: "image/png" } as Record<string, string>)[String(format || "").toLowerCase()] || "image/png";
}

function normalizeJobSource(value: unknown): ImageJobInput["source"] {
    if (value == null) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "任务来源信息无效");
    const input = value as Record<string, unknown>;
    const route = optionalString(input.route);
    const projectId = optionalString(input.projectId);
    const nodeId = optionalString(input.nodeId);
    const label = optionalString(input.label);
    const fields = [route, projectId, nodeId, label];
    if (fields.some((item) => item && item.length > 180)) throw new HttpError(400, "任务来源信息过长");
    return {
        ...(route ? { route } : {}),
        ...(projectId ? { projectId } : {}),
        ...(nodeId ? { nodeId } : {}),
        ...(label ? { label } : {}),
    };
}

function normalizeAssetPrefix(value: FormDataEntryValue | null) {
    const prefix = String(value || "file")
        .trim()
        .toLowerCase();
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(prefix)) throw new HttpError(400, "素材类型无效");
    return prefix;
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function assertSafeDataImage(value: string) {
    try {
        return decodeImageDataUrl(value).bytes.byteLength;
    } catch (error) {
        const message = error instanceof Error ? error.message : "参考图格式无效";
        throw new HttpError(message.includes("超过") ? 413 : 400, message);
    }
}

function parseDataUrl(value: string) {
    try {
        const parsed = decodeImageDataUrl(value, MAX_UPSTREAM_IMAGE_BYTES);
        return { mimeType: parsed.mimeType, base64: parsed.base64 };
    } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "图片数据格式无效");
    }
}

function dataUrlBlob(value: string) {
    const parsed = parseDataUrl(value);
    return new Blob([Buffer.from(parsed.base64, "base64")], {
        type: parsed.mimeType,
    });
}

function normalizeAspectRatio(value: string) {
    if (value.trim().toLowerCase() === "auto") return "1:1";
    const dimensions = value.match(/^(\d+)x(\d+)$/);
    if (!dimensions) return value;
    return `${dimensions[1]}:${dimensions[2]}`;
}

function imageExtension(mimeType: string) {
    return (
        (
            {
                "image/jpeg": ".jpg",
                "image/webp": ".webp",
                "image/avif": ".avif",
                "image/gif": ".gif",
            } as Record<string, string>
        )[mimeType] || ".png"
    );
}

function safeSegment(value: string) {
    return value.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 180);
}

function sanitizeId(value: string | undefined) {
    return String(value || "").replace(/[^A-Za-z0-9-]/g, "");
}

function contentType(path: string) {
    return (
        (
            {
                ".html": "text/html; charset=utf-8",
                ".js": "application/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
                ".json": "application/json; charset=utf-8",
                ".svg": "image/svg+xml",
            } as Record<string, string>
        )[extname(path)] || "application/octet-stream"
    );
}

function positiveInt(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function parseChatDailyLimit(value: string | undefined, fallback: number | null) {
    if (value === undefined || value.trim() === "") return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return fallback;
    return parsed === 0 ? null : Math.floor(parsed);
}

class HttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

// Raised only by platform allow-list validation, before forwarding or reserving quota.
class ModelUnavailableError extends HttpError {}
