import { Progress } from "./Progress";
import logo from "./pi.svg";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  GitPullRequest,
  Gitlab,
  Layers3,
  Package,
  Server,
  Plus,
  ArrowRight,
  Settings2,
  History,
  Boxes,
  FileText,
  Upload,
  Check,
  FolderGit2,
  ShieldCheck,
  ChevronRight,
  Zap,
  BookOpen,
  LayoutDashboard,
} from "lucide-react";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarInset,
  SidebarTrigger,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import "./theme.css";
const nav = [
  ["项目", FolderGit2],
  ["审查策略", Layers3],
  ["审查记录", History],
  ["Skill 包", Package],
  ["模型配置", Server],
  ["GitLab 实例", Gitlab],
  ["合并请求", GitPullRequest],
  ["首页", LayoutDashboard],
];
const titles = [
  "接入项目",
  "新建策略",
  "审查详情",
  "导入 Skill 包",
  "添加 Provider",
  "连接实例",
  "发起 MR 审查",
  "查看概览",
];
const desc = [
  "按项目选择审查策略和触发方式，跟踪最近一次合并请求。",
  "组合模型与 Skill 包，快速和深度审查均以简体中文输出问题、影响和修复建议。",
  "查看同一 MR 在多次提交后的问题变化。",
  "管理包含 SKILL.md 和参考文件的版本化规则包。",
  "在 Pi Coding Agent 中统一配置模型来源和可用模型。",
  "每个实例只需授权一次，可批量接入多个仓库。",
  "按项目查看未合并与已合并的 MR，可直接查看审查结果、发起审查或重跑。",
  "展示审查成果、AI 发现的问题统计和最近合并的 MR。",
];
const muted = "text-muted-foreground text-xs";
const line = "flex items-center gap-2";
const grid = "grid gap-4 sm:grid-cols-2 xl:grid-cols-3";
function Choice({ value, items, change, label }) {
  return (
    <Select value={String(value)} onValueChange={change}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue placeholder="请选择" />
      </SelectTrigger>
      <SelectContent>
        {items.map((t, i) => (
          <SelectItem key={i} value={String(i)}>
            {t}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Field({ name, children }) {
  return (
    <div className="grid gap-2 min-w-0">
      <Label>{name}</Label>
      {children}
    </div>
  );
}

async function request(path, body, token) {
  const res = await fetch("/api/studio/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "X-Pi-Studio": "1",
      ...(token ? { "X-Admin-Token": token } : {}),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && path !== "login") {
    window.dispatchEvent(new Event("session-ended"));
  }
  const out = await res.json();
  if (!res.ok) throw Error(out.error || "请求失败");
  return out;
}
function App() {
  const [token, setToken] = useState(""),
    [session, login] = useState(null),
    [error, fail] = useState("");
  const [loading, load] = useState(true);
  React.useEffect(() => {
    let live = true;
    const reset = () => {
      live = false;
      login(null);
      setToken("");
      load(false);
    };
    const channel = new BroadcastChannel("pi-cr-" + location.host);
    channel.onmessage = reset;
    window.addEventListener("session-ended", reset);
    request("bootstrap")
      .then((v) => {
        if (live) login(v);
      })
      .catch((e) => {
        if (live) fail(e.message);
      })
      .finally(() => load(false));
    return () => {
      live = false;
      channel.close();
      window.removeEventListener("session-ended", reset);
    };
  }, []);
  if (loading)
    return (
      <main className="grid min-h-screen place-items-center">
        <img alt="Pi" className="size-10" src={logo} />
      </main>
    );
  if (session)
    return (
      <Studio
        initial={session}
        logout={async () => {
          await request("logout", {});
          login(null);
          setToken("");
          const channel = new BroadcastChannel("pi-cr-" + location.host);
          channel.postMessage("logout");
          channel.close();
        }}
      />
    );
  return (
    <main className="grid min-h-screen place-items-center bg-muted/40">
      <form
        className="w-full max-w-sm p-4"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await request("login", {}, token);
            setToken("");
            login(await request("bootstrap"));
            fail("");
          } catch (e) {
            fail(e.message);
          }
        }}
      >
        <Card>
          <CardHeader>
            <CardTitle className={line}>
              <img alt="Pi" className="size-9" src={logo} />
              pi agent CR
            </CardTitle>
            <CardDescription>超级管理员登录</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Input
              required
              type="password"
              placeholder="管理员令牌"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            {error && <p role="alert">{error}</p>}
            <Button>登录</Button>
          </CardContent>
        </Card>
      </form>
    </main>
  );
}
function ModelPicker({ draft, update, api }) {
  const d = draft.data;
  const [found, list] = useState([]),
    [msg, hint] = useState(""),
    [manual, type] = useState(""),
    [filter, search] = useState(""),
    [loading, wait] = useState(false);
  const serial = React.useRef(0);
  const [choice, choose] = useState(""),
    [testing, setTesting] = useState(false),
    [result, show] = useState(null);
  const model = d.models.includes(choice) ? choice : d.models[0] || "";
  const testSerial = React.useRef(0);
  React.useEffect(() => {
    testSerial.current++;
    setTesting(false);
    show(null);
  }, [d.url, d.api, d.apiKey, d.name, model]);
  async function testConnection() {
    const seq = ++testSerial.current;
    setTesting(true);
    show(null);
    try {
      const v = await api("test", {
        kind: 4,
        index: draft.index,
        name: d.name,
        url: d.url,
        api: d.api,
        apiKey: d.apiKey,
        model,
      });
      if (seq !== testSerial.current) return;
      if (v.models) {
        list(v.models);
        hint("发现 " + v.models.length + " 个模型");
      }
      show({
        text:
          (model ? "模型调用成功 · " + model : "模型列表可访问，未调用模型") +
          " · " +
          v.ms +
          " ms",
      });
    } catch (e) {
      if (seq === testSerial.current) show({ failed: true, text: e.message });
    } finally {
      if (seq === testSerial.current) setTesting(false);
    }
  }
  const options = [...new Set([...d.models, ...found])];
  const visible = options.filter((id) =>
    id.toLowerCase().includes(filter.toLowerCase()),
  );
  async function discover() {
    const seq = ++serial.current;
    wait(true);
    hint("");
    try {
      const { models } = await api("models/discover", {
        index: draft.index,
        name: d.name,
        api: d.api,
        url: d.url,
        apiKey: d.apiKey,
      });
      if (serial.current !== seq) return;
      list(models);
      hint("发现 " + models.length + " 个模型");
      if (!d.models.length && models.length === 1) update("models", models);
    } catch (e) {
      if (serial.current === seq) hint(e.message);
    } finally {
      if (serial.current === seq) wait(false);
    }
  }
  React.useEffect(() => {
    serial.current++;
    wait(false);
    list([]);
    hint("");
    if (
      (draft.index < 0 || d.apiKey?.trim()) &&
      /^https?:\/\/[^/]+/.test(d.url)
    ) {
      const timer = setTimeout(discover, 800);
      return () => {
        clearTimeout(timer);
        serial.current++;
      };
    }
    return () => {
      serial.current++;
    };
  }, [d.url, d.api, d.apiKey]);
  function add() {
    const v = manual.trim();
    if (v) {
      update("models", [...new Set([...d.models, v])]);
      type("");
      search("");
    }
  }
  return (
    <div className="grid gap-3">
      <div className="flex gap-2 items-center">
        <div className="min-w-0 flex-1">
          {d.models.length > 1 ? (
            <Choice
              label="测试模型"
              value={d.models.indexOf(model)}
              items={d.models}
              change={(v) => choose(d.models[+v])}
            />
          ) : (
            <p className="text-xs break-all">
              {model ? "测试模型 · " + model : "未选模型时仅测试列表接口"}
            </p>
          )}
        </div>
        <Button
          disabled={!d.url || testing}
          variant="outline"
          onClick={testConnection}
        >
          {testing ? "测试中…" : "测试连接"}
        </Button>
      </div>
      {result && (
        <p
          role="status"
          className={
            result.failed ? "text-xs text-red-700" : "text-xs text-emerald-700"
          }
        >
          {result.text}
        </p>
      )}
      <div className="flex items-center justify-between">
        <Label>可用模型 · 已选 {d.models.length}</Label>
        <Button
          variant="outline"
          size="sm"
          onClick={discover}
          disabled={!d.url || loading}
        >
          {loading ? "正在发现…" : found.length ? "刷新模型" : "自动发现"}
        </Button>
      </div>
      <p className={muted} role="status">
        {msg ||
          (!d.url
            ? "填写 Base URL 后自动获取模型。"
            : "勾选要在审查策略中使用的模型。")}
      </p>
      {options.length > 0 && (
        <Card size="sm">
          <CardContent className="grid gap-2">
            {options.length > 6 && (
              <Input
                value={filter}
                placeholder="搜索模型"
                onChange={(e) => search(e.target.value)}
              />
            )}
            <div className="max-h-52 overflow-y-auto">
              {visible.map((id) => (
                <Label key={id} className="py-2 break-all">
                  <Checkbox
                    checked={d.models.includes(id)}
                    onCheckedChange={(v) =>
                      update(
                        "models",
                        v
                          ? [...d.models, id]
                          : d.models.filter((x) => x !== id),
                      )
                    }
                  />
                  {id}
                  {found.length > 0 && !found.includes(id) && (
                    <Badge variant="outline">未返回</Badge>
                  )}
                </Label>
              ))}
            </div>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  update("models", [...new Set([...d.models, ...visible])])
                }
              >
                全选当前
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  list(options);
                  update("models", []);
                }}
              >
                清空选择
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      <div className={line}>
        <Input
          value={manual}
          onChange={(e) => type(e.target.value)}
          placeholder="手动补充模型 ID"
          onKeyDown={(e) => {
            if (e.key === "Enter") add();
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!manual.trim()}
          onClick={add}
        >
          添加
        </Button>
      </div>
    </div>
  );
}
function Studio({ initial, logout }) {
  const [config, write] = useState(initial),
    [reviews, setReviews] = useState(initial.reviews),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [repos, repoList] = useState([]),
    [repoQuery, findRepo] = useState("");
  const db = config.data;
  const [ps, rules, , packs, providers, hosts] = db;
  const [watch, monitor] = useState(null),
    [mrProject, setMrProject] = useState(-1),
    [mrState, setMrState] = useState("opened"),
    [mrSearch, setMrSearch] = useState(""),
    [mrRows, setMrRows] = useState([]),
    [dashMerged, setDashMerged] = useState([]),
    [dashLoading, setDashLoading] = useState(false),
    [mrLoading, setMrLoading] = useState(false);
  const [testMsg, testResult] = useState("");
  const [page, go] = useState(7);
  const api = (path, body) => request(path, body);
  const [draft, edit] = useState(null),
    [selected, pick] = useState(0),
    [q, search] = useState(""),
    [filter, limit] = useState("0"),
    [message, notice] = useState("");
  const d = draft?.data,
    kind = draft?.kind;
  function navigate(i) {
    go(i);
    search("");
    limit("0");
    notice("");
    window.scrollTo(0, 0);
  }
  function open(k, index = -1, extra = {}) {
    fail("");
    findRepo("");
    testResult("");
    if (k === 1 && !providers.length) {
      navigate(4);
      notice("请先添加 Provider");
      return;
    }
    if (k === 0 && !hosts.length) {
      navigate(5);
      notice("请先连接 GitLab 实例");
      return;
    }
    if (k === 0 && !rules.length) {
      navigate(1);
      notice("请先新建策略");
      return;
    }
    if (k === 6) {
      const pi = extra.project ?? (mrProject >= 0 && mrProject < ps.length ? mrProject : 0);
      edit({
        kind: 6,
        index: -1,
        data: {
          project: pi,
          policy: ps[pi]?.policy ?? 0,
          iid: "",
          mergedTest: false,
          ...extra,
        },
      });
      notice("");
      return;
    }
    const empty = [
      {
        instance: selected,
        repos: [],
        policy: 0,
        trigger: "Webhook",
        on: true,
      },
      {
        mode: "快速",
        provider: providers[0]?.name,
        model: providers[0]?.models[0],
        skills: [0],
        gate: "仅报告",
        follow: true,
        name: "",
      },
      {},
      { name: "", version: "1.0.0", info: "" },
      { name: "", api: "OpenAI Completions", models: [], url: "" },
      { name: "", url: "", repos: [] },
    ];
    edit({
      kind: k,
      index,
      data: {
        ...(index < 0 ? empty[k] : k === 2 ? ps[index] : db[k][index]),
        ...extra,
      },
    });
    notice("");
  }
  const update = (key, val) =>
    edit(
      (prev) =>
        prev && {
          ...prev,
          data: {
            ...prev.data,
            ...(key === "url"
              ? prev.kind === 4
                ? { apiKey: "" }
                : { token: "" }
              : {}),
            [key]: val,
          },
        },
    );

  React.useEffect(() => {
    let live = true,
      stamp = initial.stamp,
      timer;
    async function poll() {
      try {
        if (!document.hidden) {
          const v = await api("reviews?since=" + stamp);
          if (live && v.reviews) {
            stamp = v.stamp;
            setReviews(v.reviews);
          }
        }
      } catch (e) {
        if (live) fail(e.message);
      }
      if (live) timer = setTimeout(poll, 4000);
    }
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  React.useEffect(() => {
    if (kind !== 0 || draft.index !== -1) return;
    let live = true;
    repoList([]);
    fail("");
    api("repos?instance=" + d.instance)
      .then((v) => {
        if (live) repoList(v.rows);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [kind, d?.instance, draft?.index]);
  React.useEffect(() => {
    if (page !== 6 || !ps.length) return;
    let live = true;
    setMrLoading(true);
    fail("");
    const projectArg =
      mrProject >= 0 && mrProject < ps.length ? String(mrProject) : "all";
    const t = setTimeout(
      () =>
        api(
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
            if (live) fail(e.message);
          })
          .finally(() => {
            if (live) setMrLoading(false);
          }),
      250,
    );
    return () => {
      clearTimeout(t);
      live = false;
    };
  }, [page, mrProject, mrState, mrSearch]);
  React.useEffect(() => {
    if (page !== 7) return;
    let live = true;
    setDashLoading(true);
    api("mrs?project=all&state=merged")
      .then((v) => {
        if (live) setDashMerged(v.rows || []);
      })
      .catch((e) => {
        if (live) fail(e.message);
      })
      .finally(() => {
        if (live) setDashLoading(false);
      });
    return () => {
      live = false;
    };
  }, [page]);
  React.useEffect(() => testResult(""), [d?.url, d?.token]);
  let position = 0;
  const jobs = reviews
    .filter((r) => ["queued", "running"].includes(r.status))
    .reverse()
    .map((r) => ({
      project: ps.findIndex(
        (p) => p.instance === r.instance && p.id === r.projectId,
      ),
      id: r.id,
      test: r.mergedTest,
      mr: r.mrIid,
      title: r.mrTitle,
      source: r.mergedTest ? "已合并 MR" : r.triggerReason,
      stage:
        r.status === "queued"
          ? "排队第 " + ++position + " 位"
          : r.stage || "准备中",
      rule: { name: r.policyName, model: r.model },
    }));
  const hostProjects = ps.filter((p) => p.instance === selected);
  const visible = ps.filter(
    (p) => (!+filter || p.instance === +filter - 1) && p.name.includes(q),
  );
  const iid = kind === 6 ? Number(d.iid.trim().replace(/^!/, "")) : 0;
  const duplicate =
    kind === 6 &&
    jobs.some(
      (j) =>
        j.project === d.project &&
        j.mr === iid &&
        !!j.test === !!d.mergedTest &&
        j.rule.name === rules[d.policy].name,
    );
  function running(rows) {
    const active = jobs.filter((j) => rows.includes(ps[j.project]));
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle className={line}>
            <GitPullRequest className="size-4 text-emerald-700" />
            MR 审查队列 <Badge variant="secondary">{active.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!active.length ? (
            <p className={muted}>当前没有运行或排队的审查任务</p>
          ) : (
            active.map((j) => {
              const project = ps[j.project];
              return (
                <div
                  key={jobs.indexOf(j)}
                  className="flex gap-3 items-center flex-wrap border-t py-2.5 last:pb-0"
                >
                  <div className="flex-1 min-w-44">
                    <div className="font-medium">
                      {project.name}{" "}
                      <code className="text-emerald-800">!{j.mr}</code>{" "}
                      {j.title}
                    </div>
                    <p className={muted}>
                      {j.source} · {j.rule.name} · {j.rule.model}
                    </p>
                  </div>
                  <Badge
                    variant="secondary"
                    className="text-emerald-800 bg-emerald-50"
                  >
                    {j.stage}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      monitor({
                        ...j,
                        name: project.name,
                        rule: j.rule.name,
                        model: j.rule.model,
                      })
                    }
                  >
                    查看进度
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      open(6, -1, {
                        project: j.project,
                        iid: String(j.mr),
                        mergedTest: !!j.test,
                        policy: project.policy,
                      })
                    }
                  >
                    换策略审查
                  </Button>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    );
  }

  async function removeProvider(index, name) {
    wait(true);
    fail("");
    notice("");
    try {
      write(
        await api("models/delete", { index, name, revision: config.revision }),
      );
      notice("已删除 " + name);
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  async function persist(kind, index, data) {
    wait(true);
    fail("");
    try {
      const v = await api("save", {
        kind,
        index,
        data,
        revision: config.revision,
      });
      write(v);
      edit(null);
      notice("更改已保存");
      if (kind === 5 && index < 0) pick(v.data[5].length - 1);
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (kind === 6) {
      wait(true);
      fail("");
      try {
        const task = await api("run", {
          project: d.project,
          mr: iid,
          policy: d.policy,
          mergedTest: !!d.mergedTest,
        });
        monitor({
          id: task.id,
          name: ps[d.project].name,
          mr: iid,
          test: d.mergedTest,
          rule: rules[d.policy].name,
          model: rules[d.policy].model,
        });
        setReviews((await api("reviews")).reviews);
        edit(null);
        notice((d.mergedTest ? "已提交已合并 MR 审查 !" : "已提交审查 !") + iid);
      } catch (e) {
        fail(e.message);
      } finally {
        wait(false);
      }
    } else
      await persist(
        kind,
        draft.index,
        kind === 0 && draft.index < 0
          ? { ...d, selected: repos.filter((r) => d.repos.includes(r.name)) }
          : d,
      );
  }
  const states = {
    running: "审查中",
    queued: "排队中",
    failed: "失败",
    superseded: "已有新提交",
    skipped: "已跳过",
    success: "完成",
  };
  function detail(r) {
    return (
      <Button
        size="sm"
        variant="ghost"
        onClick={() =>
          ["queued", "running"].includes(r.status)
            ? monitor({
                id: r.id,
                name: r.projectName,
                mr: r.mrIid,
                test: r.mergedTest,
                rule: r.policyName,
                model: r.model,
              })
            : edit({ kind: 2, index: -1, data: r })
        }
      >
        {r.mergedTest && <Badge variant="outline">已合并</Badge>}
        <code>!{r.mrIid}</code>
        <Badge variant="secondary">
          {r.status === "success" ? r.conclusion : states[r.status] || r.status}
        </Badge>
      </Button>
    );
  }
  function status(p) {
    const r = reviews.find(
      (r) => r.projectId === p.id && (r.instance ?? 0) === p.instance,
    );
    return r ? detail(r) : "暂无记录";
  }
  function list(rows, compact = false) {
    return (
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              {(compact
                ? ["项目", "策略", ""]
                : [
                    "项目 / GitLab 实例",
                    "审查策略",
                    "触发方式",
                    "最近审查",
                    "启用",
                    "",
                  ]
              ).map((x) => (
                <TableHead className="px-4 bg-muted/45" key={x}>
                  {x}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => (
              <TableRow key={p.instance + p.name}>
                <TableCell className="px-4 py-4">
                  <div className="font-medium">{p.name}</div>
                  {!compact && (
                    <div className={muted}>{hosts[p.instance].name}</div>
                  )}
                </TableCell>
                <TableCell className="px-4">
                  <Button
                    size="sm"
                    variant="link"
                    className="px-0"
                    onClick={() => open(1, p.policy)}
                  >
                    {rules[p.policy].name}
                  </Button>
                </TableCell>
                {!compact && (
                  <>
                    <TableCell className="px-4">
                      <div>{p.trigger}</div>
                      {p.trigger !== "GitLab CI" && (
                        <code className="block text-[10px] text-muted-foreground">
                          /webhook?instance={p.instance}
                          {p.hasSecret ? " · 项目密钥" : " · 实例密钥"}
                        </code>
                      )}
                    </TableCell>
                    <TableCell>{status(p)}</TableCell>
                    <TableCell className="px-4">
                      <Switch
                        aria-label={p.name}
                        checked={p.on}
                        disabled={busy}
                        onCheckedChange={(on) =>
                          persist(0, ps.indexOf(p), { ...p, on })
                        }
                      />
                    </TableCell>
                  </>
                )}
                <TableCell className="pr-4 text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => open(0, ps.indexOf(p))}
                  >
                    配置
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-10">
                  暂无匹配项目
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    );
  }
  function overview() {
    if (page === 7) {
      const successReviews = reviews.filter((r) => r.status === "success");
      const latestMap = new Map();
      for (const r of successReviews) {
        const key = `${r.instance ?? 0}:${r.projectId}:${r.mrIid}`;
        if (!latestMap.has(key)) latestMap.set(key, r);
      }
      const latest = [...latestMap.values()];
      const issueIds = new Set();
      const openIds = new Set();
      for (const r of reviews) {
        for (const f of r.findings || []) if (f.id) issueIds.add(f.id);
        for (const f of r.resolved || []) if (f.id) issueIds.add(f.id);
      }
      for (const r of latest) {
        for (const f of r.findings || []) if (f.id) openIds.add(f.id);
      }
      const totalFound = issueIds.size;
      const openIssues = openIds.size;
      const resolved = Math.max(0, totalFound - openIssues);
      const mergedList = [...dashMerged]
        .sort((a, b) =>
          String(b.mergedAt || "").localeCompare(String(a.mergedAt || "")),
        )
        .slice(0, 6);
      const recent = reviews.slice(0, 5);
      const stat = (label, value, sub) => (
        <Card size="sm" key={label}>
          <CardHeader className="pb-2">
            <CardDescription>{label}</CardDescription>
            <CardTitle className="text-3xl tabular-nums">{value}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className={muted}>{sub}</p>
          </CardContent>
        </Card>
      );
      const latestFor = (m) =>
        latest.find(
          (r) =>
            (r.instance ?? 0) === (m.instance ?? 0) &&
            r.projectId === m.projectId &&
            r.mrIid === m.iid,
        );
      return (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {stat(
              "已审查 MR",
              latest.length,
              `完成 ${successReviews.length} 次审查`,
            )}
            {stat("累计发现问题", totalFound, "包含待处理与已解决问题")}
            {stat("待处理问题", openIssues, "最新一次审查仍未解决")}
            {stat("已解决问题", resolved, "复审确认已解决")}
          </div>
          {jobs.length > 0 && running(ps)}
          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <Card className="py-0">
              <CardHeader className="border-b px-4 py-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <GitPullRequest className="size-4 text-emerald-700" />
                  最近合并的 MR
                </CardTitle>
              </CardHeader>
              <CardContent>
                {dashLoading ? (
                  <p className={`${muted} py-6 text-center`}>
                    正在获取已合并 MR…
                  </p>
                ) : mergedList.length ? (
                  mergedList.map((m) => {
                    const r = latestFor(m);
                    return (
                      <div
                        key={`${m.projectId}:${m.iid}`}
                        className="flex items-center gap-3 justify-between border-b py-3 last:border-b-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium">
                              {m.projectName}
                            </span>
                            <code className="text-emerald-800">
                              !{m.iid}
                            </code>
                          </div>
                          <div
                            className="mt-0.5 truncate text-sm"
                            title={m.title}
                          >
                            {m.title}
                          </div>
                          <div className={muted}>
                            {m.author ? m.author + " · " : ""}
                            {m.mergedAt
                              ? new Date(m.mergedAt).toLocaleString("zh-CN") +
                                " 合并"
                              : ""}
                          </div>
                        </div>
                        {r ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-auto px-0"
                            onClick={() =>
                              edit({ kind: 2, index: -1, data: r })
                            }
                          >
                            <Badge variant="secondary">
                              {r.conclusion || "已完成"}
                            </Badge>
                          </Button>
                        ) : (
                          <Badge variant="outline">未审查</Badge>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className={`${muted} py-6 text-center`}>
                    暂无已合并 MR
                  </p>
                )}
              </CardContent>
            </Card>
            <Card className="py-0">
              <CardHeader className="border-b px-4 py-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <History className="size-4 text-emerald-700" />
                  最近审查
                </CardTitle>
              </CardHeader>
              <CardContent>
                {recent.length ? (
                  recent.map((r) => (
                    <Button
                      key={r.id}
                      variant="ghost"
                      className="w-full h-auto justify-between gap-3 border-b rounded-none py-3 last:border-b-0 text-left"
                      onClick={() =>
                        ["queued", "running"].includes(r.status)
                          ? monitor({
                              id: r.id,
                              name: r.projectName,
                              mr: r.mrIid,
                              test: r.mergedTest,
                              rule: r.policyName,
                              model: r.model,
                            })
                          : edit({ kind: 2, index: -1, data: r })
                      }
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">
                          {r.projectName} !{r.mrIid}
                        </span>
                        <span className={`block ${muted} mt-0.5`}>
                          {r.policyName} ·{" "}
                          {new Date(r.createdAt).toLocaleString("zh-CN")}
                        </span>
                      </span>
                      <Badge variant="secondary">
                        {r.status === "success"
                          ? r.conclusion
                          : states[r.status] || r.status}
                      </Badge>
                    </Button>
                  ))
                ) : (
                  <p className={`${muted} py-6 text-center`}>暂无审查记录</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      );
    }
    if (page === 0)
      return (
        <>
          <div className="flex flex-wrap gap-3">
            <Input
              className="max-w-sm"
              placeholder="搜索项目路径"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
            <div className="w-48">
              <Choice
                label="实例筛选"
                items={["全部 GitLab 实例", ...hosts.map((h) => h.name)]}
                value={filter}
                change={limit}
              />
            </div>
          </div>
          {running(visible)}
          {list(visible)}
        </>
      );
    if (page === 6) {
      if (!ps.length)
        return <p>接入项目后即可在这里查看未合并和已合并的 MR。</p>;
      const currentProject =
        mrProject >= 0 && mrProject < ps.length ? mrProject : -1;
      return (
        <>
          {running(ps)}
          <div className="flex flex-wrap gap-3 items-end">
            <div className="min-w-56 flex-1 max-w-md">
              <Field name="搜索 MR 标题">
                <Input
                  value={mrSearch}
                  onChange={(e) => setMrSearch(e.target.value)}
                  placeholder="按标题搜索"
                />
              </Field>
            </div>
            <div className="w-64">
              <Field name="项目">
                <Choice
                  label="项目"
                  value={currentProject + 1}
                  items={[
                    "全部已接入项目",
                    ...ps.map(
                      (p) => hosts[p.instance].name + " / " + p.name,
                    ),
                  ]}
                  change={(v) => setMrProject(+v - 1)}
                />
              </Field>
            </div>
            <Tabs value={mrState} onValueChange={setMrState}>
              <TabsList>
                <TabsTrigger value="opened">未合并</TabsTrigger>
                <TabsTrigger value="merged">已合并</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  {["项目 / MR", "最近审查", ""].map((x) => (
                    <TableHead className="px-4 bg-muted/45" key={x}>
                      {x}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {mrLoading ? (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center py-10">
                      正在获取 MR…
                    </TableCell>
                  </TableRow>
                ) : mrRows.length ? (
                  mrRows.map((x) => {
                    const project = ps[x.project];
                    const latest = reviews.find(
                      (r) =>
                        (r.instance ?? 0) === project.instance &&
                        r.projectId === x.projectId &&
                        r.mrIid === x.iid,
                    );
                    const active =
                      latest && ["queued", "running"].includes(latest.status);
                    return (
                      <TableRow key={x.projectId + ":" + x.iid}>
                        <TableCell className="px-4 py-3">
                          <div className="font-medium flex items-center gap-2 flex-wrap">
                            <span>{x.projectName}</span>
                            <code className="text-emerald-800">!{x.iid}</code>
                            {x.draft && (
                              <Badge variant="outline">草稿</Badge>
                            )}
                            <Badge variant="secondary">
                              {x.state === "merged" ? "已合并" : "未合并"}
                            </Badge>
                          </div>
                          <div className="mt-1">{x.title}</div>
                          <div className={muted}>
                            {x.author && x.author + " · "}
                            {x.sourceBranch}
                            {x.targetBranch ? " → " + x.targetBranch : ""}
                            {x.state === "merged" && x.mergedAt
                              ? " · " +
                                new Date(x.mergedAt).toLocaleString("zh-CN") +
                                " 合并"
                              : x.updatedAt
                                ? " · 更新 " +
                                  new Date(x.updatedAt).toLocaleString("zh-CN")
                                : ""}
                          </div>
                        </TableCell>
                        <TableCell className="px-4">
                          {latest ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="px-0 h-auto"
                              onClick={() =>
                                active
                                  ? monitor({
                                      id: latest.id,
                                      name: latest.projectName,
                                      mr: latest.mrIid,
                                      test: latest.mergedTest,
                                      rule: latest.policyName,
                                      model: latest.model,
                                    })
                                  : edit({ kind: 2, index: -1, data: latest })
                              }
                            >
                              <Badge variant="secondary">
                                {latest.status === "success"
                                  ? latest.conclusion
                                  : states[latest.status] || latest.status}
                              </Badge>
                            </Button>
                          ) : (
                            <span className={muted}>暂无审查</span>
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right whitespace-nowrap">
                          {active ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                monitor({
                                  id: latest.id,
                                  name: latest.projectName,
                                  mr: latest.mrIid,
                                  test: latest.mergedTest,
                                  rule: latest.policyName,
                                  model: latest.model,
                                })
                              }
                            >
                              查看进度
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                open(6, -1, {
                                  project: x.project,
                                  iid: String(x.iid),
                                  mergedTest: x.state === "merged",
                                  policy:
                                    latest?.policy ?? project.policy,
                                  mrTitle: x.title,
                                  mrState: x.state,
                                })
                              }
                            >
                              {latest ? "重跑" : "审查"}
                            </Button>
                          )}
                          {x.url && /^https?:/.test(x.url) && (
                            <Button size="sm" variant="ghost" asChild>
                              <a
                                href={x.url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                GitLab
                              </a>
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center py-10">
                      没有匹配的{mrState === "merged" ? "已合并" : "未合并"} MR
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Card>
        </>
      );
    }
    if (page === 5 && !hosts.length)
      return <p>连接 GitLab 后即可选择多个项目。</p>;
    if (page === 5)
      return (
        <div className="grid gap-5 lg:grid-cols-[235px_1fr]">
          <Card className="h-fit">
            <CardHeader>
              <CardTitle>已连接 · {hosts.length}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              {hosts.map((h, i) => (
                <Button
                  key={i}
                  className="justify-start"
                  variant={selected === i ? "secondary" : "ghost"}
                  onClick={() => pick(i)}
                >
                  <Gitlab className="text-orange-600" />
                  {h.name}
                  <Badge variant="outline" className="ml-auto">
                    {ps.filter((p) => p.instance === i).length}
                  </Badge>
                </Button>
              ))}
            </CardContent>
          </Card>
          <div className="grid gap-4 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="mr-auto">
                <h2 className="font-semibold">{hosts[selected].name}</h2>
                <div className={muted}>{hosts[selected].url}</div>
              </div>
              <Button variant="outline" onClick={() => open(5, selected)}>
                连接设置
              </Button>
              <Button onClick={() => open(0)}>
                <Plus />
                接入项目
              </Button>
            </div>
            {running(hostProjects)}
            {list(hostProjects, true)}
          </div>
        </div>
      );
    if (page === 2)
      return (
        <>
          {running(ps)}
          <Card>
            <CardContent>
              {!reviews.length && "暂无审查记录"}
              {reviews.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 py-3 border-b"
                >
                  <div>
                    {r.projectName} · {r.mrTitle}
                    <p className={muted}>
                      {r.policyName} · {r.commitSha?.slice(0, 8)} ·{" "}
                      {new Date(r.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {detail(r)}
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      );
    return (
      <div className={grid}>
        {db[page].map((item, i) => {
          const Icon = nav[page][1],
            used =
              page === 1
                ? ps.filter((p) => p.policy === i)
                : rules.filter((r) =>
                    page === 3
                      ? r.skills.includes(i)
                      : r.provider === item.name,
                  );
          return (
            <Card key={i}>
              <CardHeader>
                <CardDescription className={line}>
                  <Icon className="size-4" />
                  {page === 1
                    ? item.mode + "审查"
                    : page === 3
                      ? "v" + item.version
                      : item.api}
                </CardDescription>
                <CardTitle className="text-lg">
                  {item.title || item.name}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 flex-1">
                {page === 1 ? (
                  <>
                    <p className={muted}>{item.provider}</p>
                    <code>{item.model}</code>
                    <Separator />
                    <div className="flex gap-1 flex-wrap">
                      {item.skills.map((id) => (
                        <Badge key={id} variant="secondary">
                          {packs[id].title || packs[id].name}
                        </Badge>
                      ))}
                    </div>
                  </>
                ) : page === 3 ? (
                  <>
                    <code>{item.name}</code>
                    <p className={muted}>{item.info}</p>
                  </>
                ) : (
                  <>
                    {item.models.slice(0, 6).map((x) => (
                      <Badge
                        key={x}
                        variant="secondary"
                        className="mr-1 mb-1 font-mono"
                      >
                        {x}
                      </Badge>
                    ))}
                    {item.models.length > 6 && (
                      <Badge variant="outline">+{item.models.length - 6}</Badge>
                    )}
                  </>
                )}
              </CardContent>
              <CardFooter className="gap-2 flex-wrap">
                <span className={muted + " mr-auto"}>
                  {used.length} 个{page === 1 ? "项目" : "策略"}使用
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => open(page, i)}
                >
                  {page === 3 ? "查看包" : "配置"}
                  <ChevronRight />
                </Button>
                {page === 4 && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        className="text-destructive"
                        size="sm"
                        disabled={busy}
                      >
                        删除
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          {used.length
                            ? "该 Provider 仍在使用"
                            : "删除 " + item.name + "？"}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {used.length
                            ? "请先为以下策略更换 Provider：" +
                              used.map((x) => x.name).join("、")
                            : "将移除此 Provider 和已选模型。历史审查记录会保留。"}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>取消</AlertDialogCancel>
                        {!used.length && (
                          <AlertDialogAction
                            variant="destructive"
                            onClick={() => removeProvider(i, item.name)}
                          >
                            确认删除
                          </AlertDialogAction>
                        )}
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    );
  }
  function editor() {
    const input = (key, name, placeholder = "") => (
      <Field name={name}>
        <Input
          placeholder={placeholder}
          value={d[key] || ""}
          onChange={(e) => update(key, e.target.value)}
        />
      </Field>
    );
    const select = (key, name, items, numeric = false) => (
      <Field name={name}>
        <Choice
          label={name}
          items={items}
          value={numeric ? d[key] : items.indexOf(d[key])}
          change={(i) => update(key, numeric ? +i : items[i])}
        />
      </Field>
    );
    const check = (key, value, label) => (
      <Label key={value} className="py-2">
        <Checkbox
          checked={d[key].includes(value)}
          onCheckedChange={(on) =>
            update(
              key,
              on ? [...d[key], value] : d[key].filter((x) => x !== value),
            )
          }
        />
        {label}
      </Label>
    );
    if (kind === 6) {
      const project = ps[d.project],
        rule = rules[d.policy];
      return (
        <>
          <Field name="项目">
            <Choice
              label="选择项目"
              value={d.project}
              items={ps.map((p) => hosts[p.instance].name + " / " + p.name)}
              change={(v) =>
                edit({
                  ...draft,
                  data: {
                    project: +v,
                    iid: "",
                    policy: ps[v].policy,
                    mergedTest: false,
                    mrTitle: "",
                    mrState: "",
                  },
                })
              }
            />
          </Field>
          {d.mrTitle && (
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="secondary">
                  {d.mergedTest ? "已合并" : "未合并"}
                </Badge>
                <code>!{d.iid}</code>
              </div>
              <p className="mt-1">{d.mrTitle}</p>
            </div>
          )}
          {input("iid", "MR 编号", "例如 !145 或 145")}
          {d.iid && !/^!?[1-9][0-9]*$/.test(d.iid.trim()) && (
            <p className="text-destructive text-xs">
              请输入正整数，可带 ! 前缀
            </p>
          )}
          {select(
            "policy",
            "本次审查策略",
            rules.map((r) => r.name),
            true,
          )}
          <p className={muted}>项目默认策略 · {rules[project.policy].name}</p>
          <Card size="sm">
            <CardHeader>
              <CardTitle>{rule.mode}审查</CardTitle>
              <CardDescription>
                {rule.provider} / {rule.model}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex gap-1 flex-wrap">
              {rule.skills.map((i) => (
                <Badge key={i} variant="secondary">
                  {packs[i].name} @{packs[i].version}
                </Badge>
              ))}
            </CardContent>
          </Card>
          {duplicate && (
            <p className="text-sm text-amber-700">
              该 MR 正在使用此策略审查，请选择其他策略。
            </p>
          )}
          <p className={muted}>
            {d.mergedTest
              ? "已合并 MR 仅保存 Studio 审查记录，不回写 GitLab 评论或复审基线。"
              : "审查当前 MR 最新提交，并按策略更新 GitLab 汇总评论。"}
          </p>
        </>
      );
    }
    const isNew = draft.index < 0;
    if (kind === 0) {
      const host = hosts[d.instance],
        available = repos
          .map((r) => r.name)
          .filter((x) => x.toLowerCase().includes(repoQuery.toLowerCase()))
          .filter(
            (x) => !ps.some((p) => p.instance === d.instance && p.name === x),
          ),
        rule = rules[d.policy];
      return (
        <>
          {isNew ? (
            <>
              <Field name="GitLab 实例">
                <Choice
                  label="GitLab 实例"
                  value={d.instance}
                  items={hosts.map((h) => h.name)}
                  change={(i) =>
                    edit({ ...draft, data: { ...d, instance: +i, repos: [] } })
                  }
                />
              </Field>
              <Input
                placeholder="搜索仓库"
                value={repoQuery}
                onChange={(e) => findRepo(e.target.value)}
              />
              <Field name={"可接入项目 · 已选 " + d.repos.length}>
                <Card size="sm">
                  <CardContent>
                    {available.map((x) => check("repos", x, x))}
                    {!available.length && (
                      <p className={muted}>暂无匹配的可接入仓库</p>
                    )}
                  </CardContent>
                </Card>
              </Field>
            </>
          ) : (
            <p>
              {host.name} / {d.name}
            </p>
          )}
          {select(
            "policy",
            "审查策略",
            rules.map((r) => r.name),
            true,
          )}
          <Card size="sm" className="bg-muted/40">
            <CardContent className="space-y-2">
              <div>
                {rule.mode}审查 · {rule.gate}
              </div>
              <code>
                {rule.provider} / {rule.model}
              </code>
              <div className="flex flex-wrap gap-1">
                {rule.skills.map((i) => (
                  <Badge variant="outline" key={i}>
                    {packs[i].name} @{packs[i].version}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>
          {select("trigger", "触发方式", ["Webhook", "GitLab CI", "兼容"])}
          <p className={muted}>
            {d.trigger === "Webhook"
              ? "在 MR 创建和推送时接收事件，更新同一条汇总评论。"
              : d.trigger === "兼容"
                ? "同时接收 GitLab Webhook 和 CI 流水线触发。"
                : "由 MR 流水线调用，等待审查结果后执行门禁。"}
          </p>
          {d.trigger !== "GitLab CI" && (
            <Card size="sm" className="bg-muted/40">
              <CardContent className="space-y-3">
                <div>
                  <div className="text-sm font-medium">
                    GitLab 项目 Webhook
                  </div>
                  <p className={muted}>
                    在 GitLab 项目的 Settings → Webhooks 中添加以下地址，勾选 Merge request events。
                  </p>
                </div>
                <code className="block break-all">
                  {location.origin}/webhook?instance={d.instance}
                </code>
                <Field name="Webhook Secret Token">
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={d.secret || ""}
                    placeholder={
                      d.hasSecret ? "已设置，留空保留" : "填写 GitLab 项目 Webhook Secret Token"
                    }
                    onChange={(e) => update("secret", e.target.value)}
                  />
                </Field>
                <p className={muted}>
                  {d.hasSecret
                    ? "当前项目已设置独立 Webhook 密钥；留空保存将保留原密钥。"
                    : "请在 GitLab 项目 Settings → Webhooks 中设置相同的 Secret Token。"}
                </p>
              </CardContent>
            </Card>
          )}
          <Label>
            <Switch checked={d.on} onCheckedChange={(v) => update("on", v)} />
            启用自动审查
          </Label>
        </>
      );
    }
    if (kind === 1) {
      const provider = providers.find((x) => x.name === d.provider);
      return (
        <>
          {input("name", "策略名称")}
          <Field name="审查模式">
            <Tabs value={d.mode} onValueChange={(v) => update("mode", v)}>
              <TabsList>
                <TabsTrigger value="快速">
                  <Zap />
                  快速
                </TabsTrigger>
                <TabsTrigger value="深度">
                  <BookOpen />
                  深度
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <p className={muted}>
              {d.mode === "深度"
                ? "拉取提交快照，允许 Pi 只读搜索代码、追踪调用链并核对需求。"
                : "只传入差异和规则，禁用工具，单轮推理。"}
            </p>
          </Field>
          <Field name="Provider">
            <Choice
              label="Provider"
              value={providers.indexOf(provider)}
              items={providers.map((p) => p.name)}
              change={(i) =>
                edit({
                  ...draft,
                  data: {
                    ...d,
                    provider: providers[i].name,
                    model: providers[i].models[0],
                  },
                })
              }
            />
          </Field>
          {select("model", "模型", provider.models)}
          <Field name="启用的 Skill 包">
            {packs.map((p, i) =>
              check("skills", i, (p.title || p.name) + " · v" + p.version),
            )}
          </Field>
          <Separator />
          <Label>
            <Switch
              checked={d.follow}
              onCheckedChange={(v) => update("follow", v)}
            />
            新提交自动复核历史问题
          </Label>
          {select("gate", "CI 门禁", ["仅报告", "阻断 P0", "阻断 P0 和 P1"])}
          <p className={muted}>
            保存将影响 {ps.filter((x) => x.policy === draft.index).length}{" "}
            个关联项目。Webhook 仅发布评论。
          </p>
        </>
      );
    }
    if (kind === 2)
      return (
        <>
          <h2>
            {d.mergedTest && <Badge variant="outline">已合并</Badge>}
            {d.projectName} !{d.mrIid} · {d.mrTitle}
          </h2>
          <p>
            {d.policyName} · {d.model} · {states[d.status]}
          </p>
          <code>{d.commitSha}</code>
          <p>{d.error || d.conclusion || d.stage}</p>
          {d.specSkipped && <p>无需求依据，已跳过 Spec</p>}
          {d.findings?.map((f) => (
            <Card key={f.id}>
              <CardHeader>
                <CardTitle>
                  {f.priority} · {f.axis === "spec" ? "需求一致性" : "代码规范"}{" "}
                  · {f.location}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {f.problem}
                <p className={muted}>{f.fix}</p>
              </CardContent>
            </Card>
          ))}
          {d.resolved?.map((f) => (
            <p key={f.id}>✓ 已解决 · {f.problem}</p>
          ))}
          {d.url && /^https?:/.test(d.url) && (
            <Button variant="outline" asChild>
              <a href={d.url} target="_blank" rel="noreferrer">
                打开 GitLab MR
              </a>
            </Button>
          )}
        </>
      );
    if (kind === 3)
      return isNew ? (
        <>
          <Field name="Skill 压缩包">
            <Input
              type="file"
              accept=".zip"
              onChange={(e) => {
                const f = e.target.files[0];
                if (!f) return;
                if (f.size > 2000000) {
                  fail("ZIP 不得超过 2 MB");
                  return;
                }
                const reader = new FileReader();
                reader.onload = () =>
                  edit({
                    ...draft,
                    data: {
                      ...d,
                      name: f.name.slice(0, -4),
                      zip: reader.result.split(",")[1],
                    },
                  });
                reader.readAsDataURL(f);
              }}
            />
          </Field>
          {input("name", "包名", "例如 api-review")}
          {input("version", "版本")}
          {input("info", "用途")}
          <p className={muted}>
            以 SKILL.md 为入口，保留 references 和 scripts
            目录。只注入入口与文本参考资料，不执行脚本。
          </p>
        </>
      ) : (
        <>
          <Badge variant="outline">
            {d.name} · v{d.version}
          </Badge>
          {d.source && (
            <Button asChild variant="link">
              <a target="_blank" href={d.source} rel="noreferrer">
                查看原始仓库
              </a>
            </Button>
          )}
          <p>{Object.keys(d.files).join(" · ")}</p>
          <pre className="whitespace-pre-wrap text-xs break-words">
            {d.files["SKILL.md"]}
          </pre>{" "}
          <Field name="引用策略">
            {rules
              .filter((x) => x.skills.includes(draft.index))
              .map((x) => (
                <p key={x.name}>{x.name}</p>
              ))}
          </Field>
        </>
      );
    return (
      <>
        {kind === 4 && !isNew ? (
          <Field name="Provider ID">
            <Input readOnly value={d.name} />
          </Field>
        ) : (
          input("name", kind === 4 ? "Provider ID" : "实例名称")
        )}
        {kind === 4 &&
          select("api", "API 协议", [
            "OpenAI Completions",
            "OpenAI Responses",
            "Anthropic Messages",
          ])}
        {input("url", kind === 4 ? "Base URL" : "GitLab URL", "https://")}
        {kind === 4 ? (
          <Field name="API Key">
            <Input
              aria-label="API Key"
              type="password"
              autoComplete="new-password"
              value={d.apiKey || ""}
              placeholder={
                d.hasKey && providers[draft.index]?.url === d.url
                  ? "已配置，留空保留原密钥"
                  : "请输入 API Key"
              }
              onChange={(e) => update("apiKey", e.target.value)}
            />
          </Field>
        ) : (
          <Field name="GitLab Token">
            <Input
              aria-label="GitLab Token"
              type="password"
              autoComplete="new-password"
              value={d.token || ""}
              placeholder={
                d.hasToken && hosts[draft.index]?.url === d.url
                  ? "已设置，留空保留"
                  : "请输入访问令牌"
              }
              onChange={(e) => update("token", e.target.value)}
            />
          </Field>
        )}
        {kind === 4 ? (
          <ModelPicker draft={draft} api={api} update={update} />
        ) : (
          <p className={muted}>
            Webhook 地址和 Secret Token 请在对应项目的配置中查看和设置。
          </p>
        )}
      </>
    );
  }
  const readonly = kind === 2 || (kind === 3 && draft.index >= 0);
  const blocked =
    kind === 6
      ? duplicate ||
        !/^!?[1-9][0-9]*$/.test(d.iid.trim()) ||
        !Number.isSafeInteger(iid)
      : d &&
        (kind === 0
          ? draft.index < 0 && !d.repos.length
          : !d.name?.trim() ||
            (kind === 1 && !d.skills.length) ||
            (kind === 4 &&
              (!d.models.length ||
                d.models.some((x) => !x.trim()) ||
                providers.some(
                  (x, i) => i !== draft.index && x.name === d.name,
                ) ||
                rules.some(
                  (r) => r.provider === d.name && !d.models.includes(r.model),
                ))) ||
            (kind >= 4 && !d.url));
  return (
    <SidebarProvider style={{ "--sidebar-width": "14rem" }}>
      <Sidebar>
        <SidebarHeader className="px-5 py-6">
          <div className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <img alt="Pi" className="size-10 shrink-0" src={logo} />
            <span className="text-sm whitespace-nowrap">pi agent CR</span>
          </div>
        </SidebarHeader>
        <SidebarContent>
          {[
            ["工作台", [7, 0, 6, 1, 2]],
            ["资源", [3, 5]],
            ["AI 配置", [4]],
          ].map(([title, ids]) => (
            <SidebarGroup key={title}>
              <SidebarGroupLabel>{title}</SidebarGroupLabel>
              <SidebarMenu>
                {ids.map((i) => {
                  const [name, Icon] = nav[i];
                  return (
                    <SidebarMenuItem key={i}>
                      <SidebarMenuButton
                        isActive={page === i}
                        onClick={() => navigate(i)}
                        className="data-[active=true]:bg-emerald-50 data-[active=true]:text-emerald-900 h-9"
                      >
                        <Icon />
                        {name}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter className="p-5">
          <div className={line}>
            <ShieldCheck className="size-4" />
            超级管理员{" "}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => logout().catch((e) => fail(e.message))}
            >
              退出
            </Button>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <div className="flex items-center gap-3 border-b px-5 h-14">
          <SidebarTrigger className="text-foreground border border-border/60 bg-background shadow-xs shrink-0" />
          <Separator orientation="vertical" className="max-h-4" />
          <span className={muted}>Pi Coding Agent</span>
          <ChevronRight className="size-3" />
          {nav[page][0]}
        </div>
        <div className="w-full max-w-7xl mx-auto px-5 md:px-9 pt-9 pb-28 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {nav[page][0]}
              </h1>
              <p className="text-sm text-muted-foreground mt-2">{desc[page]}</p>
            </div>
            {![2, 6, 7].includes(page) && (
              <Button onClick={() => open(page)}>
                {page === 3 ? <Upload /> : <Plus />}
                {titles[page]}
              </Button>
            )}
          </div>
          {message && (
            <Badge variant="secondary">
              <Check />
              {message}
            </Badge>
          )}
          {!draft && error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          {overview()}
        </div>
      </SidebarInset>
      <Sheet open={!!draft} onOpenChange={(v) => !v && edit(null)}>
        <SheetContent className="w-full sm:max-w-lg gap-0">
          <SheetHeader className="p-6 border-b">
            <SheetTitle>
              {draft &&
                (kind === 6
                  ? d.mergedTest
                    ? "审查已合并 MR"
                    : "发起 MR 审查"
                  : draft.index < 0 || kind === 2
                    ? titles[kind]
                    : nav[kind][0] + " · " + d.name)}
            </SheetTitle>
            <SheetDescription>
              {kind === 6
                ? "审查结果使用简体中文。本次选择不会修改项目默认策略。"
                : desc[kind]}
            </SheetDescription>
          </SheetHeader>
          <div className="p-6 space-y-5 overflow-y-auto flex-1">
            {draft && editor()}
            {draft && kind === 5 && (
              <div className="space-y-2">
                <Button
                  variant="outline"
                  disabled={busy || !d.url || (!d.token && !d.hasToken)}
                  onClick={async () => {
                    wait(true);
                    fail("");
                    testResult("");
                    try {
                      const v = await api("test", {
                        kind,
                        index: draft.index,
                        url: d.url,
                        token: d.token,
                      });
                      testResult("连接成功 · " + v.ms + " ms");
                    } catch (e) {
                      fail(e.message);
                    } finally {
                      wait(false);
                    }
                  }}
                >
                  测试连接
                </Button>
                <p>{testMsg}</p>
              </div>
            )}
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
          </div>
          <SheetFooter className="border-t flex-row justify-end p-5">
            <Button variant="outline" onClick={() => edit(null)}>
              {readonly ? "关闭" : "取消"}
            </Button>
            {!readonly && (
              <Button disabled={!!blocked || busy} onClick={save}>
                {kind === 6 ? (d.mergedTest ? "开始审查" : "发起审查") : "保存"}
              </Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>
      {watch && (
        <Progress
          key={watch.id}
          task={watch}
          close={() => monitor(null)}
          inspect={(r) => {
            monitor(null);
            edit({ kind: 2, index: -1, data: r });
          }}
        />
      )}
    </SidebarProvider>
  );
}
createRoot(document.getElementById("root")).render(<App />);
