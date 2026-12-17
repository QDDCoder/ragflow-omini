import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ragflow-omini",
  description: "业务层：机构数据查询、权限与脱敏、MCP 接入",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
