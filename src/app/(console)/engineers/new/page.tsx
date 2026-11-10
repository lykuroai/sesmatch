import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { listSalesMemberOptions } from "@/server/services/sales-member";
import { EngineerForm } from "@/components/EngineerForm";

export default async function NewEngineerPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const members = await listSalesMemberOptions(auth);
  return (
    <div className="max-w-2xl">
      <h1 className="mb-6 text-2xl font-bold">人材を登録</h1>
      <EngineerForm members={members} defaultMemberId={auth.memberId} />
    </div>
  );
}
