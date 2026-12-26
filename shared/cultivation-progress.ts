export type PromotionPolicy = "auto" | "manual" | "boundary_manual";
export type ProgressStage = {
  id: string;
  realmId: string;
  order: number;
  requiredXp: number;
  promotionPolicy: PromotionPolicy;
};
export type ProgressState = {
  stageId: string;
  currentXp: number;
  pendingStageId: string | null;
};
export type ProgressTransition = {
  from: string;
  to: string;
  status: "automatic" | "pending";
};

export function advanceProgress(
  progress: ProgressState,
  stages: ProgressStage[],
) {
  const ordered = [...stages].sort((a, b) => a.order - b.order);
  let stageId = progress.stageId;
  let currentXp = Math.max(0, progress.currentXp);
  let pendingStageId = progress.pendingStageId;
  const transitions: ProgressTransition[] = [];
  if (pendingStageId)
    return { stageId, currentXp, pendingStageId, transitions };

  for (;;) {
    const index = ordered.findIndex((stage) => stage.id === stageId);
    const stage = ordered[index];
    const next = ordered[index + 1];
    if (!stage || !next || currentXp < stage.requiredXp) break;
    const crossesRealm = stage.realmId !== next.realmId;
    const automatic =
      stage.promotionPolicy === "auto" ||
      (stage.promotionPolicy === "boundary_manual" && !crossesRealm);
    if (!automatic) {
      pendingStageId = next.id;
      transitions.push({ from: stage.id, to: next.id, status: "pending" });
      break;
    }
    currentXp -= stage.requiredXp;
    stageId = next.id;
    transitions.push({ from: stage.id, to: next.id, status: "automatic" });
  }
  return { stageId, currentXp, pendingStageId, transitions };
}
