import { MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useIsWide } from "../../lib/engine";
import { EmptyState } from "../../ui/layout";
import { StoryList } from "./StoryList";
import { StoryView } from "./StoryView";

/** The story list and the open story: side by side on wide windows, one at a time on phones. */
export function StoriesScreen({ storyId }: { storyId: string | undefined }) {
  const isWide = useIsWide();
  const [isListOpen, setListOpen] = useState(true);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setListOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const view = storyId && (
    <StoryView
      key={storyId}
      chatId={storyId}
      isListOpen={isListOpen}
      onToggleList={() => setListOpen((open) => !open)}
    />
  );
  if (!isWide) return storyId ? view : <StoryList />;
  return (
    <div className="flex h-full min-h-0">
      {(isListOpen || !storyId) && (
        <aside
          aria-label="Your stories"
          className="h-full w-75 shrink-0 border-r border-line bg-bg"
        >
          <StoryList activeId={storyId} />
        </aside>
      )}
      <section className="min-w-0 flex-1" aria-label="Story">
        {view || (
          <EmptyState
            icon={<MessageCircle />}
            title="Pick a story"
            text="Choose one from the list, or start a new one."
          />
        )}
      </section>
    </div>
  );
}
