import { createFileRoute } from "@tanstack/react-router";
import { MapCanvas } from "@/components/map/MapCanvas";
import { useHydratedSessions } from "@/lib/use-hydrated-sessions";

export const Route = createFileRoute("/map/$id")({
  head: () => ({
    meta: [
      { title: "Your map — AllMind" },
      {
        name: "description",
        content: "Grow your understanding branch by branch with a Socratic tutor.",
      },
      { property: "og:title", content: "Your map — AllMind" },
      {
        property: "og:description",
        content: "Grow your understanding branch by branch with a Socratic tutor.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MapPage,
});

function MapPage() {
  const { id } = Route.useParams();
  const ready = useHydratedSessions();
  if (!ready) return <div className="paper h-screen" />;
  return <MapCanvas key={id} sessionId={id} />;
}
