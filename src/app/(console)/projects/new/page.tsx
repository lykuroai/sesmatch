import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { listSalesMemberOptions } from "@/server/services/sales-member";
import { ProjectForm } from "@/components/ProjectForm";

export default async function NewProjectPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const members = await listSalesMemberOptions(auth);
  return (
    <div className="max-w-2xl">
      <h1 className="mb-6 text-2xl font-bold">案件を登録</h1>
      <ProjectForm members={members} defaultMemberId={auth.memberId} />
    </div>
  );
}
