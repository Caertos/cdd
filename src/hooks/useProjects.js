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
 * Key for one remembered project identity: the raw name plus its working dir
 * and config files, so distinct -p projects sharing one file stay independent.
 *
 * @param {string} name
 * @param {string|null} workingDir
 * @param {string[]} configFiles
 * @returns {string}
 */
function identityStoreKey(name, workingDir, configFiles) {
  return [name, workingDir ?? '', ...configFiles].join('\u0000');
}

/**
 * Record the raw identity of every label project seen during the session.
 * Identities are kept in memory only, never deleted when labels disappear,
 * and updated with the latest non-empty values.
 *
 * @param {Map<string, Object>} store
 * @param {Array<Object>} labelProjects
 * @returns {Array<Object>}
 */
function rememberLabelIdentities(store, labelProjects) {
  for (const project of labelProjects) {
    if (project === null || typeof project !== 'object') continue;
    const rawName = project.name;
    if (typeof rawName !== 'string' || rawName.length === 0) continue;

    const rawWorkingDir =
      typeof project.workingDir === 'string' && project.workingDir.length > 0
        ? project.workingDir
        : null;
    const rawConfigFiles = Array.isArray(project.configFiles)
      ? project.configFiles.filter(
          (entry) => typeof entry === 'string' && entry.length > 0
        )
      : [];
    const rawEnvFiles = Array.isArray(project.environmentFiles)
      ? project.environmentFiles.filter(
          (entry) => typeof entry === 'string' && entry.length > 0
        )
      : [];

    const complete = rawWorkingDir !== null && rawConfigFiles.length > 0;
    let existing = null;
    let key = null;

    if (complete) {
      key = identityStoreKey(rawName, rawWorkingDir, rawConfigFiles);
      existing = store.get(key) ?? null;
    } else {
      // Preserve remembered values when a label temporarily omits paths.
      const entries = Array.from(store.entries());
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (entries[i][1].name === rawName) {
          key = entries[i][0];
          existing = entries[i][1];
          break;
        }
      }
      if (key === null) {
        key = identityStoreKey(rawName, rawWorkingDir, rawConfigFiles);
        existing = store.get(key) ?? null;
      }
    }

    const next = existing
      ? {
          ...existing,
          configFiles: existing.configFiles.slice(),
          environmentFiles: existing.environmentFiles.slice(),
        }
      : {
          name: rawName,
          workingDir: null,
          configFiles: [],
          environmentFiles: [],
        };
    next.name = rawName;

    if (rawWorkingDir !== null) next.workingDir = rawWorkingDir;
    if (rawConfigFiles.length > 0) next.configFiles = rawConfigFiles.slice();
    if (rawEnvFiles.length > 0) next.environmentFiles = rawEnvFiles.slice();

    // Re-insert so the most recently seen identity comes last.
    store.delete(key);
    store.set(key, next);
  }
  return Array.from(store.values());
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

  const rememberedRef = useRef(null);
  if (rememberedRef.current === null) rememberedRef.current = new Map();
  const rememberedProjects = useMemo(
    () => rememberLabelIdentities(rememberedRef.current, labelProjects),
    [labelProjects]
  );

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
      const remembered = rememberedRef.current
        ? Array.from(rememberedRef.current.values())
        : [];
      const result = await discoverDiskProjects(
        labelProjectsRef.current,
        cwd,
        remembered
      );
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
    () => mergeProjectLists(labelProjects, diskProjects, rememberedProjects),
    [labelProjects, diskProjects, rememberedProjects]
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
