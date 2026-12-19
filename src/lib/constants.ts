/**
 * Studio-level constants shared by pages.
 */

export const STATUS_LABELS: Record<string, string> = {
  running: "审查中",
  queued: "排队中",
  failed: "失败",
  cancelled: "已停止",
  superseded: "已有新提交",
  skipped: "已跳过",
  success: "完成",
};

/** `bootstrap.data` index order: projects, rules, ?, packs, providers, hosts. */
export const KIND_PROJECT = 0;
export const KIND_POLICY = 1;
export const KIND_DETAIL = 2;
export const KIND_SKILL = 3;
export const KIND_PROVIDER = 4;
export const KIND_HOST = 5;
export const KIND_RUN = 6;
export const KIND_DASHBOARD = 7;
export const KIND_MEMORY = 8;

export const PAGE_TITLES = [
  "接入项目",
  "新建策略",
  "审查详情",
  "导入 Skill 包",
  "添加 Provider",
  "连接实例",
  "发起 MR 审查",
  "查看概览",
  "审查记忆",
] as const;

export const PAGE_DESCRIPTIONS = [
  "按项目选择审查策略和触发方式，跟踪最近一次合并请求。",
  "组合模型、探索轮数与 Skill 包，统一在只读 Git 工作区中完成审查并以简体中文输出问题、影响与修复建议。",
  "查看同一 MR 在多次提交后的问题变化。",
  "管理包含 SKILL.md 和参考文件的版本化规则包。",
  "在 AgentReview Studio 中统一配置模型来源和可用模型。",
  "每个实例只需授权一次，可批量接入多个仓库。",
  "按项目查看未合并与已合并的 MR，可直接查看审查结果、发起审查或重跑。",
  "展示审查成果、AI 发现的问题统计、Token 成本与团队审查记忆命中情况。",
  "管理来自手动录入或 MR 评论（/ignore、/remember）沉淀的误报例外与架构红线，并可一键导出至 AGENTS.md。",
] as const;
