import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  groupByProject,
  summarizeProject,
  flattenProjectRows,
  mergeProjectLists,
  discoverDiskProjects,
} from '../helpers/projects.js';

/**
 * Whether two disk project lists are the same reference or both empty.
 *
 * @param {Array<Object>} previous
 * @param {Array<Object>} next
 * @returns {boolean}
 */
function sameDiskList(previous, next) {
  if (previous === next) return true;
  if (!Array.isArray(previous) || !Array.isArray(next)) return false;
  if (previous.length !== next.length) return false;
  if (previous.length === 0) return true;
  return previous.every((entry, index) => entry === next[index]);
}

/**
 * Deriva los proyectos de la lista de contenedores y gestiona los plegados.
 * Al entrar en la vista descubre además los proyectos presentes en el
 * directorio actual y en los working_dir conocidos (no en cada ciclo).
 *
 * No consulta a Docker: deriva de lo que `useContainers` ya trae.
 *
 * @param {Array<Object>} containers
 * @param {Map<string, import('../helpers/health.js').HealthVerdict>} health
 * @param {Object} [options]
 * @param {boolean} [options.active=true] - Whether the Projects view is active
 * @param {string} [options.cwd=process.cwd()] - Directory to scan for Compose files
 * @returns {{
 *   projects: Array<Object>,
 *   loose: Array<Object>,
 *   summaries: Map<string, Object>,
 *   rows: Array<Object>,
 *   collapsed: Set<string>,
 *   toggle: (projectName: string) => void,
 *   diskProjects: Array<Object>,
 *   discovering: boolean,
 *   refreshDiskProjects: () => Promise<void>
 * }}
 */
export function useProjects(containers, health, options = {}) {
  const active = options?.active !== false;
  const cwd =
    options && typeof options.cwd === 'string' && options.cwd.length > 0
      ? options.cwd
      : process.cwd();

  const { projects: labelProjects, loose } = useMemo(
    () => groupByProject(containers),
    [containers]
  );

  const [collapsed, setCollapsed] = useState(() => new Set());
  const [diskProjects, setDiskProjects] = useState(() => []);
  const [discovering, setDiscovering] = useState(false);

  const labelProjectsRef = useRef(labelProjects);
  labelProjectsRef.current = labelProjects;

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const toggle = useCallback((projectName) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(projectName)) {
        next.delete(projectName);
      } else {
        next.add(projectName);
      }
      return next;
    });
  }, []);

  const refreshDiskProjects = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    if (mountedRef.current) setDiscovering(true);

    let next = null;
    try {
      const result = await discoverDiskProjects(labelProjectsRef.current, cwd);
      const merged = Array.isArray(result?.merged) ? result.merged : [];
      next = merged.filter(
        (project) =>
          project !== null &&
          typeof project === 'object' &&
          project.source === 'disk'
      );
    } catch {
      next = null;
    }

    if (!mountedRef.current) return;
    if (requestId !== requestIdRef.current) return;
    if (next !== null) {
      setDiskProjects((previous) =>
        sameDiskList(previous, next) ? previous : next
      );
    }
    setDiscovering(false);
  }, [cwd]);

  useEffect(() => {
    if (!active) return;
    refreshDiskProjects();
  }, [active, refreshDiskProjects]);

  const projects = useMemo(
    () => mergeProjectLists(labelProjects, diskProjects),
    [labelProjects, diskProjects]
  );

  const summaries = useMemo(() => {
    const map = new Map();
    for (const project of projects) {
      map.set(project.name, summarizeProject(project, health));
    }
    return map;
  }, [projects, health]);

  const rows = useMemo(
    () => flattenProjectRows(projects, loose, collapsed),
    [projects, loose, collapsed]
  );

  return {
    projects,
    loose,
    summaries,
    rows,
    collapsed,
    toggle,
    diskProjects,
    discovering,
    refreshDiskProjects,
  };
}
