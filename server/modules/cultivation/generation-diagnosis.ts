import type { Database } from "bun:sqlite";
import type { GenerationDiagnosis, GenerationOutcome } from "../../../shared/image-diagnostics";
import { summarizeDispatch } from "../../lib/image-dispatch";
import type { StoredImageJob } from "../../types";

export function generationOutcome(job: StoredImageJob, unconfirmed: boolean): GenerationOutcome {
  const { source, dispatch, retryOf } = job.input;
  const route = source?.route;
  return {
    state: job.status,
    route: route === "/image" ? "image" : route?.startsWith("/canvas") ? "canvas" : route ? "other" : undefined,
    dispatch: summarizeDispatch(dispatch),
    retryOf: retryOf && /^[a-f0-9-]{16,64}$/i.test(retryOf) ? retryOf : undefined,
    unconfirmed: unconfirmed || undefined,
  };
}

// Resolve an entire support number using the job primary key. Never pick the first ambiguous prefix.
export function findSupportJobs(database: Database, support: string) {
  const prefix = support.slice(3).toLowerCase();
  return database.query("SELECT job_id FROM generation_usage WHERE job_id BETWEEN ? AND ? AND length(job_id) = 64 LIMIT 2")
    .all(prefix.padEnd(64, "0"), prefix.padEnd(64, "f")) as { job_id: string }[];
}

export function readDiagnosis(database: Database, jobId: string): GenerationDiagnosis | undefined {
  const row = database.query(`
    SELECT g.job_id AS jobId, g.user_id AS userId, u.display_name AS displayName, g.model, g.channel_id AS channelId,
      g.status, g.created_at AS created, g.settled_at AS settled, g.requested_count AS requested,
      g.free_count AS free, g.paid_count AS paid, g.success_count AS success, g.fail_count AS failed,
      COALESCE(r.delta, 0) AS refunded, COALESCE(c.delta, 0) AS compensation, d.summary_json
    FROM generation_usage g
    LEFT JOIN users u ON u.user_id = g.user_id
    LEFT JOIN generation_diagnostics d ON d.job_id = g.job_id
    LEFT JOIN wallet_ledger r ON r.user_id = g.user_id AND r.kind = 'refund' AND r.source_id = g.job_id
    LEFT JOIN wallet_ledger c ON c.user_id = g.user_id AND c.kind = 'admin_grant' AND c.source_id = d.adjustment_id
    WHERE g.job_id = ?
  `).get(jobId) as (GenerationDiagnosis & { summary_json: string | null }) | null;
  if (!row) return;
  const { summary_json, ...usage } = row;
  return { ...usage, outcome: summary_json ? JSON.parse(summary_json) : undefined };
}
