import { useState, useMemo, useCallback } from 'react';
import {
  groupByProject,
  summarizeProject,
  flattenProjectRows,
} from '../helpers/projects.js';

/**
 * Deriva los proyectos de la lista de contenedores y gestiona los plegados.
 *
 * No consulta a Docker: deriva de lo que `useContainers` ya trae.
 *
 * @param {Array<Object>} containers
 * @param {Map<string, import('../helpers/health.js').HealthVerdict>} health
 * @returns {{
 *   projects: Array<Object>,
 *   loose: Array<Object>,
 *   summaries: Map<string, Object>,
 *   rows: Array<Object>,
 *   collapsed: Set<string>,
 *   toggle: (projectName: string) => void
 * }}
 */
export function useProjects(containers, health) {
  const { projects, loose } = useMemo(
    () => groupByProject(containers),
    [containers]
  );

  const [collapsed, setCollapsed] = useState(() => new Set());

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

  return { projects, loose, summaries, rows, collapsed, toggle };
}
