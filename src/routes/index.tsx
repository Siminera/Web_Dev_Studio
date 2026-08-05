import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Box, Layers, Plus, Trash2 } from "lucide-react";
import {
  createProject,
  currentVersion,
  deleteProject,
  loadProjects,
  upsertProject,
} from "@/engine/storage";
import type { Project } from "@/engine/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Forge — Browser Game Engine & 3D Scene Editor" },
      {
        name: "description",
        content:
          "Forge is a browser-based game engine: paint terrain grids, place props, import GLB/FBX/OBJ models and play-test your scene instantly.",
      },
      { property: "og:title", content: "Forge — Browser Game Engine" },
      {
        property: "og:description",
        content:
          "Paint terrain, place objects, import 3D models and play-test scenes right in your browser.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ProjectBrowser,
});

function ProjectBrowser() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [creator, setCreator] = useState("");

  useEffect(() => {
    setProjects(loadProjects());
  }, []);

  const create = () => {
    const project = createProject(name.trim(), creator.trim() || "anon");
    upsertProject(project);
    void navigate({ to: "/editor/$projectId", params: { projectId: project.id } });
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="chrome-surface flex h-9 items-center border-b px-3">
        <span className="font-mono text-[11px] font-bold tracking-widest text-primary">FORGE</span>
        <span className="ml-2 text-[11px] text-muted-foreground">browser game engine</span>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-14">
        <h1 className="text-3xl font-semibold tracking-tight">Build worlds in the browser</h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          A grid terrain painter, a free-form object layer, GLB/FBX/OBJ import with automatic PBR
          material conversion, and a play mode to walk your scene.
        </p>

        <div className="mt-6 flex flex-wrap gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Scene name"
            maxLength={40}
            className="w-56 rounded-sm bg-input px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
          />
          <input
            value={creator}
            onChange={(event) => setCreator(event.target.value)}
            placeholder="Your name"
            maxLength={24}
            className="w-40 rounded-sm bg-input px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
          />
          <button
            type="button"
            onClick={create}
            className="flex items-center gap-1.5 rounded-sm bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:brightness-110"
          >
            <Plus className="h-4 w-4" /> New scene
          </button>
        </div>

        <h2 className="tool-label mt-12 block">Your scenes</h2>
        {projects.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No scenes yet — create one to open the editor.
          </p>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => {
              const version = currentVersion(project);
              const tiles = version.data.floors.reduce(
                (sum, floor) => sum + Object.keys(floor.cells).length,
                0,
              );
              return (
                <li key={project.id} className="panel-surface group rounded-md border p-3">
                  <button
                    type="button"
                    onClick={() =>
                      navigate({ to: "/editor/$projectId", params: { projectId: project.id } })
                    }
                    className="w-full text-left"
                  >
                    <span className="block truncate text-sm font-medium">{project.name}</span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {project.creator} · {project.versions.length} version
                      {project.versions.length > 1 ? "s" : ""}
                    </span>
                    <span className="mt-3 flex items-center gap-3 font-mono text-[10px] text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Layers className="h-3 w-3 text-terrain" /> {tiles}
                      </span>
                      <span className="flex items-center gap-1">
                        <Box className="h-3 w-3 text-object" /> {version.data.props.length}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      deleteProject(project.id);
                      setProjects(loadProjects());
                    }}
                    className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" /> Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
