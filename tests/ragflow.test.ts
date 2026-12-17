// RAGFlow 适配器与同步逻辑测试（模拟 fetch，不访问真实 RAGFlow）。
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import type * as RagflowModule from "../src/server/adapters/ragflow";

let ragflow: typeof RagflowModule;
before(async () => {
  ragflow = await import("../src/server/adapters/ragflow");
});

const KEY = "ragflow-secret-key-123";
type Call = { url: string; init: RequestInit };
function mockFetch(respond: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fn = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const r = respond(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  };
  return { fn, calls };
}

describe("RAGFlow 适配器", () => {
  test("请求带 Bearer 鉴权，并拼接正确的路径", async () => {
    const { fn, calls } = mockFetch(() => ({ body: { code: 0, data: { id: "ds-1" } } }));
    const client = ragflow.createRagflowClient({ baseUrl: "http://r.local/", apiKey: KEY }, fn);
    const id = await client.createDataset("测试");
    assert.equal(id, "ds-1");
    assert.equal(calls[0].url, "http://r.local/api/v1/datasets");
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${KEY}`);
  });

  test("上传使用 multipart，返回文档 ID", async () => {
    const { fn, calls } = mockFetch(() => ({ body: { code: 0, data: [{ id: "doc-9" }] } }));
    const client = ragflow.createRagflowClient({ baseUrl: "http://r.local", apiKey: KEY }, fn);
    const id = await client.uploadTextDocument("ds 1", "a.md", "内容");
    assert.equal(id, "doc-9");
    assert.equal(calls[0].url, "http://r.local/api/v1/datasets/ds%201/documents");
    assert.ok(calls[0].init.body instanceof FormData);
  });

  test("删除与解析使用正确的方法与请求体", async () => {
    const { fn, calls } = mockFetch(() => ({ body: { code: 0 } }));
    const client = ragflow.createRagflowClient({ baseUrl: "http://r.local", apiKey: KEY }, fn);
    await client.deleteDocuments("ds", ["d1"]);
    await client.parseDocuments("ds", ["d1"]);
    assert.equal(calls[0].init.method, "DELETE");
    assert.equal(calls[0].init.body, JSON.stringify({ ids: ["d1"] }));
    assert.equal(calls[1].url, "http://r.local/api/v1/datasets/ds/chunks");
    assert.equal(calls[1].init.body, JSON.stringify({ document_ids: ["d1"] }));
  });

  test("业务错误码转为 RagflowError，且错误信息不包含 API Key", async () => {
    const { fn } = mockFetch(() => ({ body: { code: 102, message: "You do not own the dataset" } }));
    const client = ragflow.createRagflowClient({ baseUrl: "http://r.local", apiKey: KEY }, fn);
    await assert.rejects(client.deleteDocuments("ds", ["d"]), (e: Error) => {
      assert.ok(e instanceof ragflow.RagflowError);
      assert.ok(!e.message.includes(KEY));
      return true;
    });
  });

  test("网络失败转为 RagflowError", async () => {
    const client = ragflow.createRagflowClient(
      { baseUrl: "http://r.local", apiKey: KEY },
      async () => { throw new Error("ECONNREFUSED"); },
    );
    await assert.rejects(client.createDataset("x"), ragflow.RagflowError);
  });

  test("未配置环境变量时给出明确错误", () => {
    const saved = { ...process.env };
    delete process.env.RAGFLOW_BASE_URL;
    delete process.env.RAGFLOW_API_KEY;
    try {
      assert.throws(() => ragflow.ragflowFromEnv(), /未配置 RAGFLOW_BASE_URL/);
    } finally {
      process.env = saved;
    }
  });
});
