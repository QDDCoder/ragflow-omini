export default function Home() {
  return (
    <main style={{ padding: 32, fontFamily: "system-ui, sans-serif" }}>
      <h1>ragflow-omini</h1>
      <p>业务层服务已启动。健康检查：<a href="/api/health">/api/health</a></p>
    </main>
  );
}
