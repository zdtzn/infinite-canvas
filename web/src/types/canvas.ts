import type { ColorSettings } from "@/features/color-alchemy/types";
import type { VideoGenerationTask } from "@/services/api/video";
import type { ServerJobProgress } from "@/services/server-api";

export type Position = {
    x: number;
    y: number;
};

export const MIN_CANVAS_SCALE = 0.05;

export type ViewportTransform = {
    x: number;
    y: number;
    k: number;
};

export enum CanvasNodeType {
    Image = "image",
    Text = "text",
    Config = "config",
    Video = "video",
    Audio = "audio",
    Group = "group",
}

// 节点类型放开为字符串,内置类型用 CanvasNodeType,插件类型为 "<pluginId>:<name>"
export type CanvasNodeTypeId = CanvasNodeType | (string & {});

export type CanvasNodeStatus = "idle" | "success" | "loading" | "error";
export type CanvasGenerationMode = "text" | "image" | "video" | "audio";
export type CanvasImageGenerationType = "generation" | "edit";

export type CanvasCameraSettings = {
    enabled: boolean;
    cameraId?: string;
    lensId?: string;
    focalLength?: number;
    aperture?: number;
};

export type CanvasNodeMetadata = {
    camera?: CanvasCameraSettings;
    content?: string;
    composerContent?: string;
    prompt?: string;
    status?: CanvasNodeStatus;
    generationStartedAt?: number;
    generationProgress?: ServerJobProgress;
    uploading?: boolean;
    errorDetails?: string;
    jobId?: string;
    imageSubmissionParent?: string;
    videoTask?: VideoGenerationTask;
    videoTaskBinding?: { channelId: string; baseUrl: string; apiFormat: string; channelMode: string };
    fontSize?: number;
    generationMode?: CanvasGenerationMode;
    generationType?: CanvasImageGenerationType;
    model?: string;
    reasoningEffort?: "auto" | "low" | "medium" | "high" | "xhigh";
    size?: string;
    quality?: string;
    imageQuality?: string;
    imageOutputFormat?: string;
    background?: string;
    count?: number;
    textCount?: number;
    seconds?: string;
    vquality?: string;
    generateAudio?: string;
    watermark?: string;
    audioVoice?: string;
    audioFormat?: string;
    audioSpeed?: string;
    audioInstructions?: string;
    references?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    freeResize?: boolean;
    isBatchRoot?: boolean;
    batchRootId?: string;
    batchChildIds?: string[];
    batchUsesReferenceImages?: boolean;
    primaryImageId?: string;
    imageBatchExpanded?: boolean;
    derivedFromNodeId?: string;
    danqingOrigin?: { transferId: string; version: string; hasMask: boolean; names: string[] };
    variantGroupId?: string;
    versionLabel?: string;
    isPrimaryVersion?: boolean;
    storageKey?: string;
    thumbnailKey?: string;
    thumbnailUrl?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    colorSettings?: ColorSettings;
    colorAlchemySourceKey?: string;
    directorScene?: import("@/features/director-desk/lib/desk-messages").Scene;
    attachments?: { slot: string; storageKey: string }[];
    groupId?: string;
    interactive?: boolean; // 插件节点「交互 ⇄ 移动」开关状态(见 CanvasNodeDefinition.interactionToggle)
    locked?: boolean;
    hidden?: boolean;
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    position: Position;
    width: number;
    height: number;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
};

export type CanvasAssistantReference = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    dataUrl?: string;
    storageKey?: string;
    text?: string;
};

export type CanvasAssistantImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
};

export type CanvasAssistantMessage = {
    id: string;
    role: "user" | "assistant" | "system" | "tool" | "error";
    title?: string;
    text: string;
    meta?: string;
    detail?: unknown;
    references?: CanvasAssistantReference[];
};

export type CanvasAssistantSession = {
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    createdAt: string;
    updatedAt: string;
};

export type ConnectionHandle = {
    nodeId: string;
    handleType: "source" | "target";
};

export type SelectionBox = {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    additive: boolean;
    initialSelectedNodeIds: string[];
};

export type ContextMenuState =
    | {
          type: "node";
          x: number;
          y: number;
          nodeId: string;
      }
    | {
          type: "connection";
          x: number;
          y: number;
          connectionId: string;
      };
