// 健康检查：用于部署后确认服务是否正常运行
export async function GET() {
  return Response.json({ status: "ok", service: "ragflow-omini" });
}
