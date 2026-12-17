export default function Forbidden() {
  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="text-2xl font-semibold">无权访问</h1>
      <p className="mt-2 text-gray-600">当前账户没有访问该页面的权限。</p>
    </main>
  );
}
