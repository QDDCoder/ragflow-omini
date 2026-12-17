// RAGFlow HTTP API 适配器。仅在服务端使用；API Key 不下发到浏览器，也不写入日志或错误信息。
// 接口参考：RAGFlow HTTP API（/api/v1/datasets、/documents、/chunks）。

export type RagflowConfig = { baseUrl: string; apiKey: string };
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class RagflowError extends Error {}

const TIMEOUT_MS = 30_000;

export type RagflowClient = {
  createDataset(name: string): Promise<string>;
  uploadTextDocument(datasetId: string, fileName: string, content: string): Promise<string>;
  parseDocuments(datasetId: string, documentIds: string[]): Promise<void>;
  deleteDocuments(datasetId: string, documentIds: string[]): Promise<void>;
};

export function createRagflowClient(config: RagflowConfig, fetchImpl: FetchLike = fetch): RagflowClient {
  const base = config.baseUrl.replace(/\/+$/, "");
  const auth = { Authorization: `Bearer ${config.apiKey}` };

  // 统一解析 {code, message, data}。code 非 0 视为失败。
  async function request<T>(path: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new RagflowError("无法连接 RAGFlow 或请求超时");
    }
    let body: { code?: number; message?: string; data?: T };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new RagflowError(`RAGFlow 返回了非 JSON 响应（HTTP ${res.status}）`);
    }
    if (!res.ok || body.code !== 0) {
      throw new RagflowError(`RAGFlow 请求失败：${body.message ?? `HTTP ${res.status}`}`);
    }
    return body.data as T;
  }

  const json = (data: unknown): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

  return {
    async createDataset(name) {
      // parse_type 1 + parser_id general：使用内置切片方式
      const data = await request<{ id: string }>("/api/v1/datasets", json({ name, parse_type: 1, parser_id: "general" }));
      if (!data?.id) throw new RagflowError("RAGFlow 未返回数据集 ID");
      return data.id;
    },

    async uploadTextDocument(datasetId, fileName, content) {
      const form = new FormData();
      form.append("file", new Blob([content], { type: "text/markdown" }), fileName);
      const data = await request<Array<{ id: string }>>(
        `/api/v1/datasets/${encodeURIComponent(datasetId)}/documents`,
        { method: "POST", body: form },
      );
      const id = data?.[0]?.id;
      if (!id) throw new RagflowError("RAGFlow 未返回文档 ID");
      return id;
    },

    async parseDocuments(datasetId, documentIds) {
      await request(`/api/v1/datasets/${encodeURIComponent(datasetId)}/chunks`, json({ document_ids: documentIds }));
    },

    async deleteDocuments(datasetId, documentIds) {
      await request(
        `/api/v1/datasets/${encodeURIComponent(datasetId)}/documents`,
        { ...json({ ids: documentIds }), method: "DELETE" },
      );
    },
  };
}

// 从环境变量读取配置。未配置时抛出明确错误，由调用方记录为同步失败。
export function ragflowFromEnv(): RagflowClient {
  const baseUrl = process.env.RAGFLOW_BASE_URL;
  const apiKey = process.env.RAGFLOW_API_KEY;
  if (!baseUrl || !apiKey) throw new RagflowError("未配置 RAGFLOW_BASE_URL 或 RAGFLOW_API_KEY");
  return createRagflowClient({ baseUrl, apiKey });
}
