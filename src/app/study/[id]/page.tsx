import { StudyView } from "@/components/StudyView";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StudyView id={id} />;
}
