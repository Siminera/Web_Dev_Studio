import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { EditorShell } from "@/components/editor/EditorShell";
import { getProject } from "@/engine/storage";
import type { Project } from "@/engine/types";

export const Route = createFileRoute("/editor/$projectId")({
  head: () => ({
    meta: [
      { title: "Scene Editor — Forge" },
      {
        name: "description",
        content:
          "Paint terrain, place and transform objects, import 3D models and play-test your scene in the Forge editor.",
      },
      { property: "og:title", content: "Scene Editor — Forge" },
      {
        property: "og:description",
        content: "Terrain painting, object placement, model import and play mode in one editor.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EditorPage,
});

function EditorPage() {
  const { projectId } = Route.useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setProject(getProject(projectId));
    setReady(true);
  }, [projectId]);

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">
        Loading engine…
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted-foreground">That scene doesn't exist on this device.</p>
        <Link to="/" className="rounded-sm bg-primary px-3 py-1.5 text-sm text-primary-foreground">
          Back to scenes
        </Link>
      </div>
    );
  }

  return <EditorShell project={project} />;
}
