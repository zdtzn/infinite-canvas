function readBalance(value: unknown) {
  if (typeof value !== "string") return undefined;
  try {
    const amount = JSON.parse(value)?.imageBalance;
    if (Number.isSafeInteger(amount) && amount >= 0) return Number(amount);
  } catch { /* An older audit row can be incomplete. */ }
}

// Keep the original evidence in the database. The admin API only needs this projection.
export function auditSummary(row: unknown) {
  const record = row as Record<string, unknown>;
  const { id, admin_user_id, admin_name, target_user_id, target_name, action, reason, created_at } = record;
  const summary = { id, admin_user_id, admin_name, target_user_id, target_name, action, reason, created_at };
  if (action !== "cultivation.user.image_balance") return summary;
  const before = readBalance(record.before_json);
  const after = readBalance(record.after_json);
  if (before === undefined || after === undefined) return summary;
  let sourceId: string | undefined;
  try {
    const id = JSON.parse(String(record.after_json))?.sourceJobId;
    if (typeof id === "string" && /^[0-9a-f]{64}$/.test(id)) sourceId = id;
  } catch { /* Keep other audit details private. */ }
  return { ...summary, before_balance: before, after_balance: after, balance_delta: after - before, ...(sourceId ? { source_job_id: sourceId } : {}) };
}
