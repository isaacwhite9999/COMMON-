// Fixed read-only tool. Model output never selects or invokes tools.
export const EXPERIMENT_TOOL = "saved_backtest_evidence_v1";
export const EXPERIMENT_FIELDS = "id,strategy,source_sha256,dataset_rows,sample_start,sample_end,metrics,method_version,verified_external";

type MetricSet = {
 total_return: number;
 max_drawdown: number;
 annual_volatility: number;
 sharpe: number | null;
};
type Evidence = {
 strategy: "buy_hold" | "sma_crossover";
 source_sha256: string;
 dataset_rows: number;
 sample_start: string;
 sample_end: string;
 train_through: string;
 test_from: string;
 method_version: string;
 holdout: MetricSet;
 benchmark: MetricSet;
 verification: "metadata_only";
};
export type ToolReceipt = {
 tool: typeof EXPERIMENT_TOOL;
 experiment_id: string;
 status: "verified_metadata" | "unavailable" | "invalid_metadata";
 evidence?: Evidence;
 receipt_sha256?: string;
};

const isoDate = (value: unknown): value is string => {
 if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
 const date = new Date(value);
 return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
function record(value: unknown): Record<string, unknown> {
 return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function numeric(value: unknown, min: number, max: number): value is number {
 return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
function metrics(value: unknown): MetricSet | null {
 const { totalReturn, maxDrawdown, annualVolatility, sharpe } = record(value);
 if (!numeric(totalReturn, -1, Number.MAX_VALUE) || !numeric(maxDrawdown, -1, 0) ||
     !numeric(annualVolatility, 0, Number.MAX_VALUE) || (sharpe !== null && !numeric(sharpe, -Number.MAX_VALUE, Number.MAX_VALUE))) return null;
 return { total_return: totalReturn, max_drawdown: maxDrawdown, annual_volatility: annualVolatility, sharpe };
}

export async function verifyExperiment(id: string, data: unknown): Promise<ToolReceipt> {
 const { strategy, source_sha256, dataset_rows, sample_start, sample_end, method_version,
  metrics: inputMetrics, verified_external } = record(data);
 const { trainThrough, testFrom, holdout, benchmark } = record(inputMetrics);
 const tested = metrics(holdout);
 const compare = metrics(benchmark);
 const base = { tool: EXPERIMENT_TOOL, experiment_id: id } as const;
 if ((strategy !== "buy_hold" && strategy !== "sma_crossover") || typeof source_sha256 !== "string" ||
     !/^[a-f0-9]{64}$/.test(source_sha256) || !numeric(dataset_rows, 30, 100000) || !Number.isInteger(dataset_rows) ||
     !isoDate(sample_start) || !isoDate(sample_end) || !isoDate(trainThrough) || !isoDate(testFrom) ||
     !(sample_start <= trainThrough && trainThrough < testFrom && testFrom <= sample_end) ||
     typeof method_version !== "string" || !/^[a-zA-Z0-9._-]{1,50}$/.test(method_version) ||
     verified_external !== false || !tested || !compare) return { ...base, status: "invalid_metadata" };
 const evidence: Evidence = {
  strategy, source_sha256, dataset_rows, sample_start, sample_end,
  train_through: trainThrough, test_from: testFrom, method_version,
  holdout: tested, benchmark: compare, verification: "metadata_only",
 };
 const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(evidence)));
 const receipt_sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
 return { ...base, status: "verified_metadata", evidence, receipt_sha256 };
}

export async function readExperiment(
 fetcher: typeof fetch, url: string, key: string, authorization: string,
 id: string, workspace: string, owner: string,
): Promise<ToolReceipt> {
 const unavailable = { tool: EXPERIMENT_TOOL, experiment_id: id, status: "unavailable" } as const;
 const endpoint = new URL(url.replace(/\/$/, "") + "/rest/v1/research_experiments");
 endpoint.search = new URLSearchParams({ select: EXPERIMENT_FIELDS, id: "eq." + id,
  workspace_id: "eq." + workspace, owner_id: "eq." + owner, limit: "1" }).toString();
 try {
  const response = await fetcher(endpoint, { headers: { apikey: key, Authorization: authorization },
   redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) return unavailable;
  const rows = await response.json();
  const row = Array.isArray(rows) ? rows.find(row => row?.id === id) : null;
  return row ? await verifyExperiment(id, row) : unavailable;
 } catch {
  return unavailable;
 }
}
