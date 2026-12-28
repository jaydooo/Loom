import { StoryPlayer } from "@/components/StoryPlayer";

export default async function PlayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <StoryPlayer storyId={id} />;
}
