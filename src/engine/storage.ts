import { emptyScene } from "./defaults";
import type { Project, ProjectVersion, SceneData } from "./types";

const KEY = "forge_projects_v2";

function uid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function loadProjects(): Project[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Project[]) : [];
  } catch {
    return [];
  }
}

export function saveProjects(list: Project[]) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function createProject(name: string, creator: string): Project {
  const now = Date.now();
  const version: ProjectVersion = {
    id: uid(),
    parentId: null,
    name: "v1",
    creator,
    createdAt: now,
    data: emptyScene(),
  };
  return {
    id: uid(),
    name: name || "Untitled Scene",
    creator: creator || "anon",
    createdAt: now,
    updatedAt: now,
    versions: [version],
    currentVersionId: version.id,
  };
}

export function getProject(id: string): Project | null {
  return loadProjects().find((p) => p.id === id) ?? null;
}

export function upsertProject(project: Project) {
  const list = loadProjects();
  const idx = list.findIndex((p) => p.id === project.id);
  if (idx >= 0) list[idx] = project;
  else list.unshift(project);
  saveProjects(list);
}

export function deleteProject(id: string) {
  saveProjects(loadProjects().filter((p) => p.id !== id));
}

export function currentVersion(project: Project): ProjectVersion {
  const found = project.versions.find((v) => v.id === project.currentVersionId);
  return (found ?? project.versions[0]) as ProjectVersion;
}

/** Persist scene data into the active version. */
export function commitScene(projectId: string, data: SceneData) {
  const project = getProject(projectId);
  if (!project) return;
  const version = currentVersion(project);
  version.data = data;
  project.updatedAt = Date.now();
  upsertProject(project);
}

export function forkVersion(
  projectId: string,
  name: string,
  creator: string,
  data: SceneData,
): Project | null {
  const project = getProject(projectId);
  if (!project) return null;
  const version: ProjectVersion = {
    id: uid(),
    parentId: project.currentVersionId,
    name: name || `v${project.versions.length + 1}`,
    creator: creator || project.creator,
    createdAt: Date.now(),
    data: JSON.parse(JSON.stringify(data)) as SceneData,
  };
  project.versions.push(version);
  project.currentVersionId = version.id;
  project.updatedAt = Date.now();
  upsertProject(project);
  return project;
}

export function switchVersion(projectId: string, versionId: string): Project | null {
  const project = getProject(projectId);
  if (!project) return null;
  project.currentVersionId = versionId;
  upsertProject(project);
  return project;
}

export { uid };
