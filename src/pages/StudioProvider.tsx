import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { errorText, request, type ApiFn } from "@/lib/api";
import { emptyDraft, setDraftField } from "@/lib/draft";
import {
  KIND_DASHBOARD,
  KIND_DETAIL,
  KIND_HOST,
  KIND_POLICY,
  KIND_PROJECT,
  KIND_PROVIDER,
  KIND_RUN,
  STATUS_LABELS,
} from "@/lib/constants";
import type {
  Draft,
  DraftData,
  GitlabHost,
  MemoryStats,
  MonitorTask,
  MrRow,
  Policy,
  Project,
  Provider,
  QueueJob,
  RepoOption,
  ReviewRecord,
  SkillPack,
  StudioConfig,
  StudioSettings,
} from "@/types";

export interface StudioContextValue {
  config: StudioConfig;
  projects: Project[];
  rules: Policy[];
  packs: SkillPack[];
  providers: Provider[];
  hosts: GitlabHost[];
  reviews: ReviewRecord[];
  memoryStats: MemoryStats;
  setMemoryStats: Dispatch<SetStateAction<MemoryStats>>;

  busy: boolean;
  error: string;
  message: string;
  testMsg: string;
  fail: (message: string) => void;
  notice: (message: string) => void;
  wait: (busy: boolean) => void;
  testResult: (message: string) => void;

  page: number;
  dashRange: string;
  setDashRange: Dispatch<SetStateAction<string>>;
  dashMerged: MrRow[];
  dashLoading: boolean;

  draft: Draft | null;
  selected: number;
  pick: Dispatch<SetStateAction<number>>;
  query: string;
  search: Dispatch<SetStateAction<string>>;
  instanceFilter: string;
  limit: Dispatch<SetStateAction<string>>;
  repos: RepoOption[];
  repoQuery: string;
  findRepo: Dispatch<SetStateAction<string>>;

  watch: MonitorTask | null;
  monitor: Dispatch<SetStateAction<MonitorTask | null>>;

  mrProject: number;
  setMrProject: Dispatch<SetStateAction<number>>;
  mrState: string;
  setMrState: Dispatch<SetStateAction<string>>;
  mrSearch: string;
  setMrSearch: Dispatch<SetStateAction<string>>;
  mrRows: MrRow[];
  mrLoading: boolean;

  jobs: QueueJob[];
  hostProjects: Project[];
  visibleProjects: Project[];
  iid: number;
  duplicate: boolean;
  states: Record<string, string>;

  api: ApiFn;
  navigate: (page: number) => void;
  openDraft: (kind: number, index?: number, extra?: Partial<DraftData>) => void;
  closeDraft: () => void;
  editDraft: Dispatch<SetStateAction<Draft | null>>;
  updateField: (key: string, value: unknown) => void;
  persist: (kind: number, index: number, data: DraftData) => Promise<void>;
  maxConcurrentJobs: number;
  saveSettings: (settings: StudioSettings) => Promise<void>;
  saveDraft: () => Promise<void>;
  stopTask: (id: string) => Promise<void>;
  removeProvider: (index: number, name: string) => Promise<void>;
  logout: () => Promise<void>;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  const value = useContext(StudioContext);
  if (!value) throw new Error("useStudio must be used within StudioProvider");
  return value;
}

/**
 * Owns all studio state and server talks. Pages/components below the provider
 * read what they need via `useStudio()` instead of prop drilling callbacks.
 */
export function StudioProvider({
  initial,
  logout,
  children,
}: {
  initial: StudioConfig;
  logout: () => Promise<void>;
  children: ReactNode;
}) {
  const [config, write] = useState(initial);
  const [reviews, setReviews] = useState<ReviewRecord[]>(initial.reviews ?? []);
  const [memoryStats, setMemoryStats] = useState<MemoryStats>(
    initial.memoryStats ?? {
      total: 0,
      active: 0,
      pending: 0,
      archived: 0,
      totalHits: 0,
      ignoreCount: 0,
      archRuleCount: 0,
    },
  );
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [message, notice] = useState("");
  const [testMsg, testResult] = useState("");
  const [repos, setRepos] = useState<RepoOption[]>([]);
  const [repoQuery, findRepo] = useState("");

  const [page, go] = useState(KIND_DASHBOARD);
  const [dashRange, setDashRange] = useState("30");
  const [dashMerged, setDashMerged] = useState<MrRow[]>([]);
  const [dashLoading, setDashLoading] = useState(false);

  const [draft, edit] = useState<Draft | null>(null);
  const [selected, pick] = useState(0);
  const [query, search] = useState("");
  const [instanceFilter, limit] = useState("0");

  const [watch, monitor] = useState<MonitorTask | null>(null);
  const [mrProject, setMrProject] = useState(-1);
  const [mrState, setMrState] = useState("opened");
  const [mrSearch, setMrSearch] = useState("");
  const [mrRows, setMrRows] = useState<MrRow[]>([]);
  const [mrLoading, setMrLoading] = useState(false);

  const [projects, rules, , packs, providers, hosts] = config.data;
  const maxConcurrentJobs = config.settings?.maxConcurrentJobs ?? 1;
  const api = useCallback<ApiFn>((path, body) => request(path, body), []);

  const kind = draft?.kind ?? -1;
  const data = draft?.data;
  const instance = data?.instance;

  function navigate(i: number) {
    go(i);
    search("");
    limit("0");
    notice("");
    window.scrollTo(0, 0);
  }

  function openDraft(next: number, index = -1, extra: Partial<DraftData> = {}) {
    fail("");
    setRepos([]);
    findRepo("");
    testResult("");
    if (next === KIND_POLICY && !providers.length) {
      navigate(KIND_PROVIDER);
      notice("请先添加 Provider");
      return;
    }
    if (next === KIND_PROJECT && !hosts.length) {
      navigate(KIND_HOST);
      notice("请先连接 GitLab 实例");
      return;
    }
    if (next === KIND_PROJECT && !rules.length) {
      navigate(KIND_POLICY);
      notice("请先新建策略");
      return;
    }
    if (next === KIND_RUN) {
      const project =
        extra.project ??
        (mrProject >= 0 && mrProject < projects.length ? mrProject : 0);
      edit({
        kind: KIND_RUN,
        index: -1,
        data: {
          project,
          policy: projects[project]?.policy ?? 0,
          iid: "",
          mergedTest: false,
          ...extra,
        },
      });
      notice("");
      return;
    }
    const base =
      index < 0
        ? emptyDraft(next, providers, selected)
        : next === KIND_DETAIL
          ? (projects[index] as unknown as DraftData)
          : (config.data[next][index] as unknown as DraftData);
    edit({ kind: next, index, data: { ...base, ...extra } });
    notice("");
  }

  function updateField(key: string, value: unknown) {
    edit((prev) => setDraftField(prev, key, value));
  }

  // Poll review history; the list drives queue state, so it stays fresh.
  useEffect(() => {
    let live = true;
    let stamp = initial.stamp;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        if (!document.hidden) {
          const v = await api<{
            reviews: ReviewRecord[];
            stamp: number;
            memoryStats?: MemoryStats;
          }>("reviews?since=" + stamp);
          if (live && v.reviews) {
            stamp = v.stamp;
            setReviews(v.reviews);
            if (v.memoryStats) setMemoryStats(v.memoryStats);
          }
        }
      } catch (e) {
        if (live) fail(errorText(e));
      }
      if (live) timer = setTimeout(poll, 4000);
    }
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, initial.stamp]);

  // Repository picker for a brand new project.
  useEffect(() => {
    if (kind !== KIND_PROJECT || draft?.index !== -1) return;
    let live = true;
    setRepos([]);
    fail("");
    api<{ rows: RepoOption[] }>("repos?instance=" + instance)
      .then((v) => {
        if (live) setRepos(v.rows);
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [api, kind, instance, draft?.index]);

  // Merge request list, debounced against typing.
  useEffect(() => {
    if (page !== KIND_RUN || !projects.length) return;
    let live = true;
    setMrLoading(true);
    fail("");
    const projectArg =
      mrProject >= 0 && mrProject < projects.length ? String(mrProject) : "all";
    const timer = setTimeout(
      () =>
        api<{ rows: MrRow[] }>(
          "mrs?project=" +
            projectArg +
            "&state=" +
            mrState +
            "&search=" +
            encodeURIComponent(mrSearch),
        )
          .then((v) => {
            if (live) setMrRows(v.rows);
          })
          .catch((e) => {
            if (live) fail(errorText(e));
          })
          .finally(() => {
            if (live) setMrLoading(false);
          }),
      250,
    );
    return () => {
      clearTimeout(timer);
      live = false;
    };
  }, [api, page, projects.length, mrProject, mrState, mrSearch]);

  // Recently merged MRs for the dashboard.
  useEffect(() => {
    if (page !== KIND_DASHBOARD) return;
    let live = true;
    setDashLoading(true);
    api<{ rows: MrRow[] }>("mrs?project=all&state=merged")
      .then((v) => {
        if (live) setDashMerged(v.rows || []);
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      })
      .finally(() => {
        if (live) setDashLoading(false);
      });
    return () => {
      live = false;
    };
  }, [api, page]);

  // Switching the connection target invalidates any previous test result.
  useEffect(() => testResult(""), [data?.url, data?.token]);

  const jobs = useMemo<QueueJob[]>(() => {
    let position = 0;
    return reviews
      .filter((r) => ["queued", "running"].includes(r.status))
      .reverse()
      .map((r) => ({
        id: r.id,
        project: projects.findIndex(
          (p) => p.instance === r.instance && p.id === r.projectId,
        ),
        mr: r.mrIid ?? 0,
        test: r.mergedTest,
        title: r.mrTitle,
        source: r.mergedTest ? "已合并 MR" : r.triggerReason,
        stage:
          r.status === "queued"
            ? "排队第 " + ++position + " 位"
            : r.stage || "准备中",
        rule: { name: r.policyName ?? "", model: r.model ?? "" },
      }));
  }, [projects, reviews]);

  const hostProjects = useMemo(
    () => projects.filter((p) => p.instance === selected),
    [projects, selected],
  );

  const visibleProjects = useMemo(
    () =>
      projects.filter(
        (p) =>
          (!Number(instanceFilter) ||
            p.instance === Number(instanceFilter) - 1) &&
          p.name.includes(query),
      ),
    [instanceFilter, projects, query],
  );

  const iid = useMemo(() => {
    if (kind !== KIND_RUN) return 0;
    const raw = (data?.iid ?? "").trim().replace(/^!/, "");
    return /^[1-9][0-9]*$/.test(raw) ? Number(raw) : 0;
  }, [kind, data?.iid]);

  const duplicate = useMemo(() => {
    if (kind !== KIND_RUN || !data) return false;
    const policyName = rules[data.policy ?? 0]?.name;
    return jobs.some(
      (j) =>
        j.project === data.project &&
        j.mr === iid &&
        Boolean(j.test) === Boolean(data.mergedTest) &&
        j.rule.name === policyName,
    );
  }, [data, iid, jobs, kind, rules]);

  async function persist(nextKind: number, index: number, payload: DraftData) {
    wait(true);
    fail("");
    try {
      const v = await api<StudioConfig>("save", {
        kind: nextKind,
        index,
        data: payload,
        revision: config.revision,
      });
      write(v);
      edit(null);
      notice("更改已保存");
      if (nextKind === KIND_HOST && index < 0) pick(v.data[5].length - 1);

    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }

  async function saveSettings(settings: StudioSettings) {
    wait(true);
    fail("");
    try {
      const v = await api<StudioConfig>("settings", {
        ...settings,
        revision: config.revision,
      });
      write(v);
      notice(
        settings.maxConcurrentJobs === 1
          ? "已切换为全局单线程排队"
          : `全局并发数已更新为 ${settings.maxConcurrentJobs}`,
      );
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    const data = draft.data;
    if (draft.kind === KIND_RUN) {
      wait(true);
      fail("");
      try {
        const task = await api<{ id: string }>("run", {
          project: data.project,
          mr: iid,
          policy: data.policy,
          mergedTest: Boolean(data.mergedTest),
        });
        monitor({
          id: task.id,
          name: projects[data.project ?? 0]?.name ?? "",
          mr: iid,
          test: data.mergedTest,
          rule: rules[data.policy ?? 0]?.name ?? "",
          model: rules[data.policy ?? 0]?.model ?? "",
        });
        setReviews((await api<{ reviews: ReviewRecord[] }>("reviews")).reviews);
        edit(null);
        notice(
          (data.mergedTest ? "已提交已合并 MR 审查 !" : "已提交审查 !") + iid,
        );
      } catch (e) {
        fail(errorText(e));
      } finally {
        wait(false);
      }
      return;
    }
    const payload =
      draft.kind === KIND_PROJECT && draft.index < 0
        ? {
            ...data,
            selected: repos.filter((r) => (data.repos ?? []).includes(r.name)),
          }
        : data;
    await persist(draft.kind, draft.index, payload);
  }

  async function stopTask(id: string) {
    fail("");
    try {
      await api("stop", { id });
      setReviews((await api<{ reviews: ReviewRecord[] }>("reviews")).reviews);
    } catch (e) {
      fail(errorText(e));
    }
  }

  async function removeProvider(index: number, name: string) {
    wait(true);
    fail("");
    notice("");
    try {
      write(
        await api<StudioConfig>("models/delete", {
          index,
          name,
          revision: config.revision,
        }),
      );
      notice("已删除 " + name);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }

  const value: StudioContextValue = {
    config,
    projects,
    rules,
    packs,
    providers,
    hosts,
    reviews,
    memoryStats,
    setMemoryStats,
    busy,
    error,
    message,
    testMsg,
    fail,
    notice,
    wait,
    testResult,
    page,
    dashRange,
    setDashRange,
    dashMerged,
    dashLoading,
    draft,
    selected,
    pick,
    query,
    search,
    instanceFilter,
    limit,
    repos,
    repoQuery,
    findRepo,
    watch,
    monitor,
    mrProject,
    setMrProject,
    mrState,
    setMrState,
    mrSearch,
    setMrSearch,
    mrRows,
    mrLoading,
    jobs,
    hostProjects,
    visibleProjects,
    iid,
    duplicate,
    states: STATUS_LABELS,
    api,
    navigate,
    openDraft,
    closeDraft: () => edit(null),
    editDraft: edit,
    updateField,
    persist,
    maxConcurrentJobs,
    saveSettings,
    saveDraft,
    stopTask,
    removeProvider,
    logout,
  };

  return (
    <StudioContext.Provider value={value}>{children}</StudioContext.Provider>
  );
}
