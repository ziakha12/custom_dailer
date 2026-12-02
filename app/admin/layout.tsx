import Nav from "@/components/Nav";
import { requireRole } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("admin");
  return (
    <>
      <Nav name={user.name} links={[
        ["/admin/stats", "Stats"], ["/admin/recordings", "Recordings"], ["/admin/logs", "Call Logs"],
        ["/admin/messages", "Messages"], ["/admin/agents", "Agents"], ["/admin/numbers", "Numbers"], ["/admin/activity", "Activity"],
      ]} />
      <main className="mx-auto max-w-7xl p-4">{children}</main>
    </>
  );
}
